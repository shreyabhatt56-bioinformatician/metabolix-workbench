from __future__ import annotations

import io

import libsbml
import pytest
from fastapi.testclient import TestClient

from app.config import MODELS_DIR
from app.main import app
from app.physiology import compute_derived_physiology
from app.schemas import DosingRegimen, PhysiologyProfile, SimulationRequest
from app.simulator import list_curated_models, run_curated_simulation


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_physiology_equations_and_age_scaling():
    young = compute_derived_physiology(
        PhysiologyProfile(age=25, sex="male", weight_kg=70, height_cm=175, activity_level="moderate", fasting_state="fasted")
    )
    older = compute_derived_physiology(
        PhysiologyProfile(age=70, sex="male", weight_kg=70, height_cm=175, activity_level="sedentary", fasting_state="fasted")
    )
    assert young.clearance_factor > older.clearance_factor
    assert young.insulin_sensitivity_factor > older.insulin_sensitivity_factor
    assert young.bmr_kcal_day > older.bmr_kcal_day
    assert 20.0 < young.bmi < 26.0
    assert young.lean_body_mass_kg > 45.0
    assert 2.0 <= young.plasma_volume_L <= 5.5


def test_all_curated_sbml_models_are_valid():
    models = list_curated_models()
    assert len(models) == 3
    for meta in models:
        xml_path = MODELS_DIR / meta.id / "model.xml"
        assert xml_path.exists(), f"Missing SBML for {meta.id}"
        doc = libsbml.readSBMLFromFile(str(xml_path))
        doc.setConsistencyChecks(libsbml.LIBSBML_CAT_UNITS_CONSISTENCY, False)
        doc.checkConsistency()
        errors = [
            doc.getError(i).getMessage()
            for i in range(doc.getNumErrors())
            if doc.getError(i).getSeverity() >= libsbml.LIBSBML_SEV_ERROR
        ]
        assert errors == [], f"SBML errors in {meta.id}: {errors}"


@pytest.mark.parametrize(
    "model_id",
    [
        "001_whey_protein_amino_acid",
        "002_glucose_insulin_caloric",
        "003_caffeine_cyp1a2_pkpd",
    ],
)
def test_benchmark_calibration_r2_and_zero_dose_stability(model_id: str, client: TestClient):
    preview = client.get(f"/api/models/{model_id}/preview")
    assert preview.status_code == 200
    data = preview.json()
    assert data["metrics"]["validation_r2"] is not None
    assert data["metrics"]["validation_r2"] >= 0.85, (
        f"{model_id} benchmark R2 too low: {data['metrics']['validation_r2']}"
    )

    # Cohort bands ordering: p05 <= p50 <= p95
    primary = data["metrics"]["primary_species"]
    band = data["cohort_bands"][primary]
    for p05, p50, p95 in zip(band["p05"], band["p50"], band["p95"]):
        assert p05 <= p50 + 1e-6 <= p95 + 2e-6

    # Zero-dose steady state check
    req = SimulationRequest(
        model_id=model_id,
        dosing=DosingRegimen(dose_amount=0.0001, dosage_form="liquid_drink", horizon_min=180.0, num_points=40),
        run_cohort=False,
    )
    res = run_curated_simulation(model_id, req, include_benchmark_always=False)
    series = res.species_series[primary]
    assert abs(max(series) - series[0]) < 1.0


def test_simulate_compare_export_and_repeated_dosing(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    # Repeated caffeine dosing should raise final value relative to single dose
    single_payload = {
        "model_id": "003_caffeine_cyp1a2_pkpd",
        "physiology": {"age": 30, "sex": "male", "weight_kg": 70, "height_cm": 175, "activity_level": "moderate", "fasting_state": "fasted"},
        "dosing": {"dose_amount": 150, "dosage_form": "liquid_drink", "regimen_type": "single", "dose_count": 1, "dose_interval_min": 240, "horizon_min": 720, "num_points": 120},
        "run_cohort": False,
    }
    rep_payload = {
        **single_payload,
        "dosing": {**single_payload["dosing"], "regimen_type": "repeated", "dose_count": 3, "dose_interval_min": 240},
    }
    r_single = client.post("/api/simulate", json=single_payload)
    r_rep = client.post("/api/simulate", json=rep_payload)
    assert r_single.status_code == 200 and r_rep.status_code == 200
    assert r_rep.json()["metrics"]["auc"] > r_single.json()["metrics"]["auc"] * 1.8

    # Compare liquid vs solid whey
    cmp_res = client.post(
        "/api/simulate/compare",
        json={
            "model_id": "001_whey_protein_amino_acid",
            "scenario_a_label": "Liquid",
            "scenario_b_label": "Solid",
            "scenario_a": {
                "model_id": "001_whey_protein_amino_acid",
                "dosing": {"dose_amount": 30, "dosage_form": "liquid_drink", "horizon_min": 360, "num_points": 100},
                "run_cohort": False,
            },
            "scenario_b": {
                "model_id": "001_whey_protein_amino_acid",
                "dosing": {"dose_amount": 30, "dosage_form": "solid_meal", "horizon_min": 360, "num_points": 100},
                "run_cohort": False,
            },
        },
    )
    assert cmp_res.status_code == 200
    cj = cmp_res.json()
    assert cj["scenario_a"]["metrics"]["cmax"] > cj["scenario_b"]["metrics"]["cmax"]

    # Export reproducible python script
    script_res = client.post("/api/export/script", json={"request": single_payload})
    assert script_res.status_code == 200
    assert "import basico" in script_res.text

    # Workspace history populated
    runs_res = client.get("/api/runs")
    assert runs_res.status_code == 200
    assert len(runs_res.json()["runs"]) >= 2


def test_custom_sbml_upload_simulate_and_delete(client: TestClient):
    xml_bytes = (MODELS_DIR / "003_caffeine_cyp1a2_pkpd" / "model.xml").read_bytes()
    upload = client.post(
        "/api/upload",
        files={"file": ("test_caffeine.sbml.xml", io.BytesIO(xml_bytes), "application/xml")},
    )
    assert upload.status_code == 200
    info = upload.json()
    assert info["is_valid"] is True
    assert info["species_count"] >= 4
    model_id = info["id"]

    sim = client.post(
        f"/api/custom-models/{model_id}/simulate",
        json={
            "horizon_min": 240,
            "num_points": 60,
            "dosing_species": "Gut_Caffeine",
            "dose_delta": 100.0,
            "run_sensitivity": True,
            "primary_species": "Plasma_Caffeine",
        },
    )
    assert sim.status_code == 200
    sj = sim.json()
    assert max(sj["species_series"]["Plasma_Caffeine"]) > 0.5

    deleted = client.delete(f"/api/custom-models/{model_id}")
    assert deleted.status_code == 200
