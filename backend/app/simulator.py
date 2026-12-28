from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

import basico
import numpy as np

from app.config import MODELS_DIR
from app.physiology import compute_derived_physiology, get_dosage_form_modifiers
from app.schemas import (
    CohortBand,
    CustomSimulationRequest,
    CustomSimulationResponse,
    DosingRegimen,
    ModelMetadata,
    PhysiologyProfile,
    SensitivityItem,
    SimulationRequest,
    SimulationResponse,
    SummaryMetrics,
)

# COPASI's underlying C++ data model store is not thread-safe
COPASI_LOCK = threading.Lock()


def load_model_metadata(model_id: str) -> ModelMetadata:
    meta_path = MODELS_DIR / model_id / "metadata.json"
    if not meta_path.exists():
        raise FileNotFoundError(f"Curated model '{model_id}' not found.")
    data = json.loads(meta_path.read_text(encoding="utf-8"))
    return ModelMetadata(**data)


def list_curated_models() -> list[ModelMetadata]:
    models: list[ModelMetadata] = []
    if not MODELS_DIR.exists():
        return models
    for child in sorted(MODELS_DIR.iterdir()):
        meta_path = child / "metadata.json"
        if meta_path.is_file():
            models.append(ModelMetadata(**json.loads(meta_path.read_text(encoding="utf-8"))))
    return models


def _clean_float_list(arr: np.ndarray) -> list[float]:
    return [round(float(x), 5) if np.isfinite(x) else 0.0 for x in arr]


def _get_col_series(df: Any, candidates: list[str]) -> np.ndarray | None:
    for name in candidates:
        if name in df.columns:
            return df[name].to_numpy(dtype=float)
    return None


def _run_piecewise_time_course(
    dm: Any,
    species_ids: list[str],
    reaction_ids: list[str],
    dosing_species: str | None,
    dose_amount: float,
    regimen_type: str,
    dose_count: int,
    dose_interval_min: float,
    horizon_min: float,
    num_points: int,
) -> tuple[np.ndarray, dict[str, np.ndarray], dict[str, np.ndarray], list[float]]:
    """Run single or repeated dosing via piecewise COPASI time-course intervals."""
    if regimen_type == "repeated" and dosing_species and dose_count > 1:
        dose_times = [round(i * dose_interval_min, 2) for i in range(dose_count) if i * dose_interval_min < horizon_min]
    else:
        dose_times = [0.0]

    # Build segment boundaries
    boundaries = sorted(set(dose_times + [horizon_min]))
    if boundaries[0] > 0:
        boundaries = [0.0] + boundaries

    # Save baseline initial concentrations
    sp_df = basico.get_species(model=dm)
    # Build mapping from sbml_id -> species name (index) for basico calls
    sbml_to_name: dict[str, str] = {}
    if sp_df is not None and not sp_df.empty:
        for sp_name, row in sp_df.iterrows():
            sbml_id = str(row.get("sbml_id", "") or sp_name)
            sbml_to_name[sbml_id] = str(sp_name)
            sbml_to_name[str(sp_name)] = str(sp_name)

    state: dict[str, float] = {}
    for sid in species_ids:
        bname = sbml_to_name.get(sid, sid)
        if sp_df is not None and bname in sp_df.index:
            state[sid] = float(sp_df.loc[bname, "initial_concentration"])
        else:
            state[sid] = 0.0

    # Requested output columns (both species and reaction fluxes)
    tc_cols = []
    for sid in species_ids:
        bname = sbml_to_name.get(sid, sid)
        tc_cols.append(f"[{bname}]")

    rxn_df = basico.get_reactions(model=dm)
    rxn_sbml_to_name: dict[str, str] = {}
    if rxn_df is not None and not rxn_df.empty:
        for r_name, row in rxn_df.iterrows():
            rsbml = str(row.get("sbml_id", "") or r_name)
            rxn_sbml_to_name[rsbml] = str(r_name)
            rxn_sbml_to_name[str(r_name)] = str(r_name)

    for rid in reaction_ids:
        rname = rxn_sbml_to_name.get(rid, rid)
        tc_cols.append(f"({rname}).Flux")

    # Deduplicate while preserving order
    all_t: list[np.ndarray] = []
    all_sp: dict[str, list[np.ndarray]] = {sid: [] for sid in species_ids}
    all_flx: dict[str, list[np.ndarray]] = {rid: [] for rid in reaction_ids}

    dose_set = set(round(t, 2) for t in dose_times)

    for idx in range(len(boundaries) - 1):
        t_start = boundaries[idx]
        t_end = boundaries[idx + 1]
        duration = t_end - t_start
        if duration <= 1e-9:
            continue

        # Apply dose bolus if this segment starts at a dose time
        if dosing_species and dosing_species in state and round(t_start, 2) in dose_set:
            state[dosing_species] = state[dosing_species] + dose_amount

        for sid, val in state.items():
            bname = sbml_to_name.get(sid, sid)
            basico.set_species(bname, initial_concentration=max(0.0, float(val)), model=dm)

        # Allocate points proportionally to segment duration
        seg_pts = max(8, int(round(num_points * (duration / max(horizon_min, 1e-6)))))

        res = basico.run_time_course_with_output(
            ["Time"] + tc_cols,
            0.0,
            duration,
            seg_pts,
            model=dm,
            use_sbml_id=True,
        )

        # Fall back without explicit reaction flux columns if a custom model has unusual display names
        if res is None or res.empty:
            res = basico.run_time_course(
                start_time=0.0,
                duration=duration,
                intervals=seg_pts,
                model=dm,
                use_sbml_id=True,
            )

        t_col = _get_col_series(res, ["Time"])
        t_seg = (t_col if t_col is not None else res.index.to_numpy(dtype=float)) + t_start
        slice_start = 0 if idx == 0 else 1
        all_t.append(t_seg[slice_start:])

        for sid in species_ids:
            bname = sbml_to_name.get(sid, sid)
            arr = _get_col_series(res, [sid, f"[{sid}]", bname, f"[{bname}]"])
            if arr is None:
                arr = np.zeros_like(t_seg)
            all_sp[sid].append(arr[slice_start:])
            # Carry forward exact end state for next segment
            state[sid] = float(arr[-1])

        for rid in reaction_ids:
            rname = rxn_sbml_to_name.get(rid, rid)
            arr = _get_col_series(res, [f"({rid}).Flux", f"({rname}).Flux", rid, rname])
            if arr is None:
                arr = np.zeros_like(t_seg)
            all_flx[rid].append(arr[slice_start:])

    time_arr = np.concatenate(all_t) if all_t else np.array([0.0, horizon_min])
    sp_out = {sid: np.concatenate(parts) if parts else np.zeros_like(time_arr) for sid, parts in all_sp.items()}
    flx_out = {rid: np.concatenate(parts) if parts else np.zeros_like(time_arr) for rid, parts in all_flx.items()}
    return time_arr, sp_out, flx_out, dose_times


def _compute_metrics(
    time_arr: np.ndarray,
    sp_out: dict[str, np.ndarray],
    flx_out: dict[str, np.ndarray],
    meta: ModelMetadata,
    benchmark_values: tuple[np.ndarray, np.ndarray] | None = None,
) -> tuple[SummaryMetrics, dict[str, Any] | None]:
    primary_id = meta.primary_species
    primary_arr = sp_out[primary_id]
    primary_meta = next((s for s in meta.species if s.id == primary_id), None)
    primary_unit = primary_meta.unit if primary_meta else "unit"
    baseline = float(primary_arr[0])

    idx_max = int(np.argmax(primary_arr))
    cmax = float(primary_arr[idx_max])
    tmax = float(time_arr[idx_max])
    peak_delta = cmax - baseline

    # Incremental AUC (above baseline) for basal-nonzero species, else total AUC
    delta_curve = np.maximum(0.0, primary_arr - baseline) if baseline > 0 else np.maximum(0.0, primary_arr)
    auc = float(np.trapezoid(delta_curve, time_arr))

    # Peak reaction flux across non-trivial reactions
    peak_rxn = "N/A"
    peak_flux_val = 0.0
    for rid, arr in flx_out.items():
        mval = float(np.max(np.abs(arr)))
        if mval > peak_flux_val:
            peak_flux_val = mval
            peak_rxn = rid

    # Estimate terminal half-life from log-linear slope after peak
    half_life_est: float | None = None
    if peak_delta > 1e-6 and idx_max < len(time_arr) - 5:
        t_tail = time_arr[idx_max:]
        y_tail = primary_arr[idx_max:] - baseline
        mask = (y_tail > 0.15 * peak_delta) & (y_tail < 0.92 * peak_delta)
        if np.sum(mask) >= 4:
            coeffs = np.polyfit(t_tail[mask], np.log(y_tail[mask]), 1)
            slope = float(coeffs[0])
            if slope < -1e-5:
                half_life_est = round(float(-np.log(2.0) / slope), 1)

    val_r2: float | None = None
    val_rmse: float | None = None
    benchmark_comp: dict[str, Any] | None = None

    if benchmark_values is not None:
        b_time, b_vals = benchmark_values
        # Interpolate simulated curve onto benchmark time points
        interp_pred = np.interp(b_time, time_arr, primary_arr)
        ss_res = float(np.sum((b_vals - interp_pred) ** 2))
        ss_tot = float(np.sum((b_vals - np.mean(b_vals)) ** 2))
        val_r2 = round(1.0 - ss_res / ss_tot, 4) if ss_tot > 1e-9 else 1.0
        val_rmse = round(float(np.sqrt(np.mean((b_vals - interp_pred) ** 2))), 3)
        benchmark_comp = {
            "label": meta.benchmark.label,
            "citation": meta.benchmark.citation,
            "species_id": meta.benchmark.species_id,
            "unit": meta.benchmark.unit,
            "time_min": [float(x) for x in b_time],
            "observed": [float(x) for x in b_vals],
            "predicted": [round(float(x), 3) for x in interp_pred],
            "r2": val_r2,
            "rmse": val_rmse,
        }

    metrics = SummaryMetrics(
        primary_species=primary_id,
        primary_unit=primary_unit,
        baseline=round(baseline, 3),
        cmax=round(cmax, 3),
        tmax_min=round(tmax, 1),
        auc=round(auc, 2),
        auc_unit=f"{primary_unit}·min",
        final_value=round(float(primary_arr[-1]), 3),
        peak_delta=round(peak_delta, 3),
        peak_flux_reaction=peak_rxn,
        peak_flux_value=round(peak_flux_val, 4),
        half_life_est_min=half_life_est,
        validation_r2=val_r2,
        validation_rmse=val_rmse,
    )
    return metrics, benchmark_comp


def _apply_model_parameters(
    dm: Any,
    param_values: dict[str, float],
) -> None:
    p_df = basico.get_parameters(model=dm)
    if p_df is None or p_df.empty:
        return
    sbml_to_name = {
        str(row.get("sbml_id", "") or name): str(name)
        for name, row in p_df.iterrows()
    }
    for pid, val in param_values.items():
        pname = sbml_to_name.get(pid, pid)
        if pname in p_df.index:
            basico.set_parameters(pname, initial_value=float(val), model=dm)


def run_curated_simulation(
    model_id: str,
    request: SimulationRequest,
    include_benchmark_always: bool = True,
) -> SimulationResponse:
    meta = load_model_metadata(model_id)
    xml_path = MODELS_DIR / model_id / "model.xml"
    if not xml_path.exists():
        raise FileNotFoundError(f"SBML file missing for '{model_id}'.")

    derived = compute_derived_physiology(request.physiology)
    form_mods = get_dosage_form_modifiers(request.dosing.dosage_form)

    species_ids = [s.id for s in meta.species]
    reaction_ids = [r.id for r in meta.reactions]

    # Build base parameter map from physiological scaling + dosage form + user overrides
    base_params: dict[str, float] = {
        "ka_mult": float(form_mods["ka_multiplier"]),
        "bioavail": float(form_mods["bioavailability"]),
        "plasma_vol_ratio": derived.plasma_volume_ratio,
        "clearance_factor": derived.clearance_factor,
    }
    if model_id == "001_whey_protein_amino_acid":
        base_params["anabolic_factor"] = derived.anabolic_factor
    elif model_id == "002_glucose_insulin_caloric":
        base_params["insulin_sens_factor"] = derived.insulin_sensitivity_factor
        base_params["bmr_ratio"] = derived.bmr_ratio

    for adj in meta.adjustable_parameters:
        pid = adj["id"]
        if pid in request.parameter_overrides:
            base_params[pid] = float(request.parameter_overrides[pid])
        else:
            base_params[pid] = float(adj["default"])

    rng = np.random.default_rng(request.seed)

    with COPASI_LOCK:
        dm = basico.load_model(str(xml_path))
        try:
            # 1. Deterministic baseline simulation
            _apply_model_parameters(dm, base_params)
            time_arr, sp_out, flx_out, dose_times = _run_piecewise_time_course(
                dm=dm,
                species_ids=species_ids,
                reaction_ids=reaction_ids,
                dosing_species=meta.dosing_species,
                dose_amount=request.dosing.dose_amount,
                regimen_type=request.dosing.regimen_type,
                dose_count=request.dosing.dose_count,
                dose_interval_min=request.dosing.dose_interval_min,
                horizon_min=request.dosing.horizon_min,
                num_points=request.dosing.num_points,
            )

            # 2. Virtual Population Monte Carlo cohort
            cohort_bands: dict[str, CohortBand] = {}
            target_band_species = [meta.primary_species]
            if meta.secondary_species and meta.secondary_species in sp_out:
                target_band_species.append(meta.secondary_species)

            if request.run_cohort:
                cohort_samples: dict[str, list[np.ndarray]] = {sid: [] for sid in target_band_species}
                for _ in range(request.cohort_size):
                    perturbed = dict(base_params)
                    for adj in meta.adjustable_parameters:
                        pid = adj["id"]
                        cv = float(adj.get("cv", request.cohort_cv))
                        scale_factor = float(np.clip(rng.normal(1.0, cv), 0.45, 1.85))
                        perturbed[pid] = max(1e-6, base_params[pid] * scale_factor)
                    # Mild physiological variability in absorption and clearance
                    perturbed["ka_mult"] = max(0.1, base_params["ka_mult"] * float(np.clip(rng.normal(1.0, 0.12), 0.55, 1.6)))
                    perturbed["clearance_factor"] = max(0.3, base_params["clearance_factor"] * float(np.clip(rng.normal(1.0, 0.10), 0.6, 1.5)))

                    _apply_model_parameters(dm, perturbed)
                    t_c, sp_c, _, _ = _run_piecewise_time_course(
                        dm=dm,
                        species_ids=target_band_species,
                        reaction_ids=[],
                        dosing_species=meta.dosing_species,
                        dose_amount=request.dosing.dose_amount,
                        regimen_type=request.dosing.regimen_type,
                        dose_count=request.dosing.dose_count,
                        dose_interval_min=request.dosing.dose_interval_min,
                        horizon_min=request.dosing.horizon_min,
                        num_points=request.dosing.num_points,
                    )
                    for sid in target_band_species:
                        # Align onto deterministic time grid
                        cohort_samples[sid].append(np.interp(time_arr, t_c, sp_c[sid]))

                for sid in target_band_species:
                    mat = np.vstack(cohort_samples[sid])
                    cohort_bands[sid] = CohortBand(
                        species_id=sid,
                        p05=_clean_float_list(np.percentile(mat, 5, axis=0)),
                        p25=_clean_float_list(np.percentile(mat, 25, axis=0)),
                        p50=_clean_float_list(np.percentile(mat, 50, axis=0)),
                        p75=_clean_float_list(np.percentile(mat, 75, axis=0)),
                        p95=_clean_float_list(np.percentile(mat, 95, axis=0)),
                    )

            # 3. Normalized local sensitivity (±5% finite difference on primary species iAUC)
            primary_id = meta.primary_species
            baseline_val = float(sp_out[primary_id][0])
            base_auc = float(
                np.trapezoid(
                    np.maximum(0.0, sp_out[primary_id] - baseline_val) if baseline_val > 0 else np.maximum(0.0, sp_out[primary_id]),
                    time_arr,
                )
            )
            sensitivity_items: list[SensitivityItem] = []
            for adj in meta.adjustable_parameters:
                pid = adj["id"]
                p0 = base_params[pid]
                if p0 <= 1e-12 or base_auc <= 1e-12:
                    continue
                delta = 0.05
                aucs = []
                for mult in (1.0 - delta, 1.0 + delta):
                    pert = dict(base_params)
                    pert[pid] = p0 * mult
                    _apply_model_parameters(dm, pert)
                    t_s, sp_s, _, _ = _run_piecewise_time_course(
                        dm=dm,
                        species_ids=[primary_id],
                        reaction_ids=[],
                        dosing_species=meta.dosing_species,
                        dose_amount=request.dosing.dose_amount,
                        regimen_type=request.dosing.regimen_type,
                        dose_count=request.dosing.dose_count,
                        dose_interval_min=request.dosing.dose_interval_min,
                        horizon_min=request.dosing.horizon_min,
                        num_points=min(80, request.dosing.num_points),
                    )
                    curve = sp_s[primary_id]
                    b0 = float(curve[0])
                    auc_val = float(
                        np.trapezoid(np.maximum(0.0, curve - b0) if b0 > 0 else np.maximum(0.0, curve), t_s)
                    )
                    aucs.append(auc_val)
                norm_sens = ((aucs[1] - aucs[0]) / base_auc) / (2.0 * delta)
                direction = "increases" if norm_sens > 0.02 else ("decreases" if norm_sens < -0.02 else "neutral")
                sensitivity_items.append(
                    SensitivityItem(
                        parameter_id=pid,
                        label=adj["label"],
                        normalized_sensitivity=round(float(norm_sens), 4),
                        direction=direction,
                    )
                )
            sensitivity_items.sort(key=lambda item: abs(item.normalized_sensitivity), reverse=True)
        finally:
            basico.remove_datamodel(dm)

    bench_tuple: tuple[np.ndarray, np.ndarray] | None = None
    if include_benchmark_always:
        bench_tuple = (
            np.array(meta.benchmark.time_min, dtype=float),
            np.array(meta.benchmark.values, dtype=float),
        )

    metrics, bench_comp = _compute_metrics(time_arr, sp_out, flx_out, meta, bench_tuple)

    # Clear validation R2/RMSE if dose/form differs markedly from benchmark condition? Keep R2 in bench_comp
    # and always reflect match relative to published curve.
    return SimulationResponse(
        model_id=model_id,
        model_name=meta.name,
        derived_physiology=derived,
        dosage_form_modifiers=form_mods,
        dose_times_min=dose_times,
        time_min=[round(float(x), 2) for x in time_arr],
        species_series={k: _clean_float_list(v) for k, v in sp_out.items()},
        flux_series={k: _clean_float_list(v) for k, v in flx_out.items()},
        cohort_bands=cohort_bands,
        sensitivity=sensitivity_items,
        metrics=metrics,
        benchmark_comparison=bench_comp,
    )


def run_custom_model_simulation(
    file_path: Path,
    model_name: str,
    model_id: str,
    request: CustomSimulationRequest,
) -> CustomSimulationResponse:
    with COPASI_LOCK:
        dm = basico.load_model(str(file_path))
        try:
            sp_df = basico.get_species(model=dm)
            rxn_df = basico.get_reactions(model=dm)
            species_ids: list[str] = []
            if sp_df is not None and not sp_df.empty:
                for sp_name, row in sp_df.iterrows():
                    species_ids.append(str(row.get("sbml_id", "") or sp_name))
            reaction_ids: list[str] = []
            if rxn_df is not None and not rxn_df.empty:
                for r_name, row in rxn_df.iterrows():
                    reaction_ids.append(str(row.get("sbml_id", "") or r_name))

            if request.parameter_overrides:
                _apply_model_parameters(dm, request.parameter_overrides)

            time_arr, sp_out, flx_out, dose_times = _run_piecewise_time_course(
                dm=dm,
                species_ids=species_ids,
                reaction_ids=reaction_ids,
                dosing_species=request.dosing_species,
                dose_amount=request.dose_delta,
                regimen_type=request.regimen_type,
                dose_count=request.dose_count,
                dose_interval_min=request.dose_interval_min,
                horizon_min=request.horizon_min,
                num_points=request.num_points,
            )

            sensitivity_items: list[SensitivityItem] = []
            primary_id = request.primary_species or request.dosing_species or (species_ids[0] if species_ids else None)
            if request.run_sensitivity and primary_id and primary_id in sp_out:
                p_df = basico.get_parameters(model=dm)
                if p_df is not None and not p_df.empty:
                    base_auc = float(np.trapezoid(np.abs(sp_out[primary_id]), time_arr))
                    if base_auc > 1e-12:
                        # Limit sensitivity scan to first 8 global parameters for responsiveness
                        param_items = list(p_df.iterrows())[:8]
                        orig_vals = {
                            str(row.get("sbml_id", "") or name): float(row["initial_value"])
                            for name, row in param_items
                        }
                        for pid, p0 in orig_vals.items():
                            if pid in request.parameter_overrides:
                                p0 = float(request.parameter_overrides[pid])
                            if abs(p0) <= 1e-12:
                                continue
                            aucs = []
                            for mult in (0.95, 1.05):
                                _apply_model_parameters(dm, {pid: p0 * mult})
                                t_s, sp_s, _, _ = _run_piecewise_time_course(
                                    dm=dm,
                                    species_ids=[primary_id],
                                    reaction_ids=[],
                                    dosing_species=request.dosing_species,
                                    dose_amount=request.dose_delta,
                                    regimen_type=request.regimen_type,
                                    dose_count=request.dose_count,
                                    dose_interval_min=request.dose_interval_min,
                                    horizon_min=request.horizon_min,
                                    num_points=min(80, request.num_points),
                                )
                                aucs.append(float(np.trapezoid(np.abs(sp_s[primary_id]), t_s)))
                            _apply_model_parameters(dm, {pid: p0})
                            norm_sens = ((aucs[1] - aucs[0]) / base_auc) / 0.10
                            direction = (
                                "increases"
                                if norm_sens > 0.02
                                else ("decreases" if norm_sens < -0.02 else "neutral")
                            )
                            sensitivity_items.append(
                                SensitivityItem(
                                    parameter_id=pid,
                                    label=pid,
                                    normalized_sensitivity=round(float(norm_sens), 4),
                                    direction=direction,
                                )
                            )
                        sensitivity_items.sort(key=lambda item: abs(item.normalized_sensitivity), reverse=True)
        finally:
            basico.remove_datamodel(dm)

    return CustomSimulationResponse(
        model_id=model_id,
        model_name=model_name,
        time_min=[round(float(x), 2) for x in time_arr],
        species_series={k: _clean_float_list(v) for k, v in sp_out.items()},
        flux_series={k: _clean_float_list(v) for k, v in flx_out.items()},
        sensitivity=sensitivity_items,
        dose_times_min=dose_times,
    )


def generate_reproducible_script(model_id: str, request: SimulationRequest) -> str:
    meta = load_model_metadata(model_id)
    derived = compute_derived_physiology(request.physiology)
    form_mods = get_dosage_form_modifiers(request.dosing.dosage_form)

    param_dict = {
        "ka_mult": form_mods["ka_multiplier"],
        "bioavail": form_mods["bioavailability"],
        "plasma_vol_ratio": derived.plasma_volume_ratio,
        "clearance_factor": derived.clearance_factor,
    }
    if model_id == "001_whey_protein_amino_acid":
        param_dict["anabolic_factor"] = derived.anabolic_factor
    elif model_id == "002_glucose_insulin_caloric":
        param_dict["insulin_sens_factor"] = derived.insulin_sensitivity_factor
        param_dict["bmr_ratio"] = derived.bmr_ratio

    for adj in meta.adjustable_parameters:
        pid = adj["id"]
        param_dict[pid] = float(request.parameter_overrides.get(pid, adj["default"]))

    return f'''"""
Reproducible COPASI (copasi-basico) simulation script
Generated by Metabolix Workbench — Shreya Bhat
Model: {meta.name} ({model_id})
Scope: In silico mechanistic screening & hypothesis generation only (not clinical advice).
"""

import basico
import matplotlib.pyplot as plt

SBML_PATH = "{model_id}/model.xml"
DOSING_SPECIES = "{meta.dosing_species}"
PRIMARY_SPECIES = "{meta.primary_species}"
DOSE_AMOUNT = {request.dosing.dose_amount}  # {meta.dose_unit}
HORIZON_MIN = {request.dosing.horizon_min}
INTERVALS = {request.dosing.num_points}

# Derived human physiological scaling (Age={request.physiology.age}, Sex={request.physiology.sex},
# Weight={request.physiology.weight_kg} kg, Height={request.physiology.height_cm} cm,
# Activity={request.physiology.activity_level}, Fasting={request.physiology.fasting_state})
PARAMETERS = {json.dumps(param_dict, indent=4)}

dm = basico.load_model(SBML_PATH)
try:
    for pid, val in PARAMETERS.items():
        basico.set_parameters(pid, initial_value=float(val), model=dm)

    # Apply oral bolus dose
    basico.set_species(DOSING_SPECIES, initial_concentration=DOSE_AMOUNT, model=dm)

    df = basico.run_time_course(
        start_time=0.0,
        duration=HORIZON_MIN,
        intervals=INTERVALS,
        model=dm,
        use_sbml_id=True,
    )
    print(df.head())
    df.to_csv("metabolix_{model_id}_results.csv")

    if PRIMARY_SPECIES in df.columns:
        plt.figure(figsize=(9, 4.5))
        plt.plot(df.index, df[PRIMARY_SPECIES], color="#12543b", lw=2.2, label=PRIMARY_SPECIES)
        plt.xlabel("Time (min)")
        plt.ylabel(PRIMARY_SPECIES)
        plt.title("{meta.name} ({request.dosing.dosage_form}, {request.dosing.dose_amount} {meta.dose_unit})")
        plt.grid(alpha=0.25)
        plt.legend()
        plt.tight_layout()
        plt.savefig("metabolix_{model_id}_plot.png", dpi=150)
        print("Saved plot and CSV.")
finally:
    basico.remove_datamodel(dm)
'''
