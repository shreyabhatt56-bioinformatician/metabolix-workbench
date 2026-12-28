from __future__ import annotations

import json

from app.config import MODELS_DIR
from app.sbml_builder import build_all_models
from app.schemas import DosingRegimen, PhysiologyProfile, SimulationRequest
from app.simulator import run_curated_simulation


def precompute_all() -> None:
    print("Building curated SBML L3V1 models...")
    all_meta = build_all_models()

    for meta in all_meta:
        model_id = meta["id"]
        print(f"Simulating & validating precomputed preview for {model_id}...")
        req = SimulationRequest(
            model_id=model_id,
            physiology=PhysiologyProfile(),
            dosing=DosingRegimen(
                dose_amount=float(meta["default_dose"]),
                dosage_form=meta["default_dosage_form"],
                regimen_type="single",
                dose_count=1,
                dose_interval_min=240.0,
                horizon_min=float(meta["default_horizon_min"]),
                num_points=180,
            ),
            run_cohort=True,
            cohort_size=35,
            seed=42,
        )
        res = run_curated_simulation(model_id, req, include_benchmark_always=True)

        # Save validation metrics back into metadata.json
        meta_path = MODELS_DIR / model_id / "metadata.json"
        meta["validation_r2"] = res.metrics.validation_r2
        meta["validation_rmse"] = res.metrics.validation_rmse
        meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

        preview_path = MODELS_DIR / model_id / "precomputed_preview.json"
        preview_path.write_text(res.model_dump_json(indent=2), encoding="utf-8")

        print(
            f"  -> {model_id}: Cmax={res.metrics.cmax} {res.metrics.primary_unit} "
            f"@ {res.metrics.tmax_min} min | R2={res.metrics.validation_r2} | "
            f"RMSE={res.metrics.validation_rmse} | Top bottleneck="
            f"{res.sensitivity[0].parameter_id if res.sensitivity else 'N/A'}"
        )


if __name__ == "__main__":
    precompute_all()
