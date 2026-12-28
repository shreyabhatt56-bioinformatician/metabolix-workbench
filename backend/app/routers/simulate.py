from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.config import MAX_WORKSPACE_QUOTA_BYTES
from app.database import SimulationRun, get_db, get_workspace_storage_bytes
from app.schemas import (
    CompareRequest,
    CompareResponse,
    ExportScriptRequest,
    SimulationRequest,
    SimulationResponse,
)
from app.simulator import generate_reproducible_script, run_curated_simulation

router = APIRouter(prefix="/api", tags=["simulation"])


def _persist_run(db: Session, req: SimulationRequest, res: SimulationResponse) -> int:
    run = SimulationRun(
        model_id=res.model_id,
        model_name=res.model_name,
        run_type="curated",
        dose_amount=req.dosing.dose_amount,
        dose_unit=res.metrics.primary_unit,
        dosage_form=req.dosing.dosage_form,
        regimen_type=req.dosing.regimen_type,
        dose_count=req.dosing.dose_count,
        dose_interval_min=req.dosing.dose_interval_min,
        horizon_min=req.dosing.horizon_min,
        primary_species=res.metrics.primary_species,
        cmax=res.metrics.cmax,
        tmax=res.metrics.tmax_min,
        auc=res.metrics.auc,
        validation_r2=res.metrics.validation_r2,
        request_json=req.model_dump_json(),
        summary_json=res.model_dump_json(),
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    return run.id


@router.post("/simulate", response_model=SimulationResponse)
def simulate(req: SimulationRequest, db: Session = Depends(get_db)) -> SimulationResponse:
    try:
        res = run_curated_simulation(req.model_id, req, include_benchmark_always=True)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Simulation failed: {exc}") from exc

    run_id = _persist_run(db, req, res)
    res.run_id = run_id
    return res


@router.post("/simulate/compare", response_model=CompareResponse)
def simulate_compare(req: CompareRequest) -> CompareResponse:
    try:
        res_a = run_curated_simulation(req.model_id, req.scenario_a, include_benchmark_always=True)
        res_b = run_curated_simulation(req.model_id, req.scenario_b, include_benchmark_always=True)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Comparison simulation failed: {exc}") from exc

    return CompareResponse(
        model_id=req.model_id,
        scenario_a_label=req.scenario_a_label,
        scenario_b_label=req.scenario_b_label,
        scenario_a=res_a,
        scenario_b=res_b,
    )


@router.post("/export/script")
def export_script(req: ExportScriptRequest) -> PlainTextResponse:
    try:
        script = generate_reproducible_script(req.request.model_id, req.request)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    filename = f"metabolix_{req.request.model_id}.py"
    return PlainTextResponse(
        content=script,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        media_type="text/x-python",
    )


@router.get("/runs")
def list_runs(limit: int = 30, db: Session = Depends(get_db)) -> dict:
    runs = (
        db.query(SimulationRun)
        .order_by(SimulationRun.created_at.desc())
        .limit(min(limit, 100))
        .all()
    )
    used_bytes = get_workspace_storage_bytes(db)
    return {
        "storage_used_bytes": used_bytes,
        "storage_quota_bytes": MAX_WORKSPACE_QUOTA_BYTES,
        "runs": [
            {
                "id": r.id,
                "model_id": r.model_id,
                "model_name": r.model_name,
                "dose_amount": r.dose_amount,
                "dose_unit": r.dose_unit,
                "dosage_form": r.dosage_form,
                "regimen_type": r.regimen_type,
                "dose_count": r.dose_count,
                "horizon_min": r.horizon_min,
                "primary_species": r.primary_species,
                "cmax": r.cmax,
                "tmax_min": r.tmax,
                "auc": r.auc,
                "validation_r2": r.validation_r2,
                "created_at": r.created_at.isoformat(),
            }
            for r in runs
        ],
    }


@router.get("/runs/{run_id}", response_model=SimulationResponse)
def get_run(run_id: int, db: Session = Depends(get_db)) -> SimulationResponse:
    run = db.query(SimulationRun).filter(SimulationRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail=f"Simulation run {run_id} not found.")
    data = json.loads(run.summary_json)
    data["run_id"] = run.id
    return SimulationResponse(**data)
