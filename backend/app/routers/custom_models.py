from __future__ import annotations

import json
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.config import MAX_UPLOAD_BYTES, MAX_WORKSPACE_QUOTA_BYTES, UPLOADS_DIR
from app.database import CustomModel, get_db, get_workspace_storage_bytes
from app.schemas import (
    CustomModelInfo,
    CustomSimulationRequest,
    CustomSimulationResponse,
    ValidationSummary,
)
from app.simulator import run_custom_model_simulation
from app.validator import inspect_and_validate_model

router = APIRouter(prefix="/api", tags=["custom-models"])


def _row_to_info(row: CustomModel) -> CustomModelInfo:
    return CustomModelInfo(
        id=row.id,
        filename=row.filename,
        model_name=row.model_name,
        file_format=row.file_format,
        size_bytes=row.size_bytes,
        is_valid=bool(row.is_valid),
        species_count=row.species_count,
        reactions_count=row.reactions_count,
        parameters_count=row.parameters_count,
        validation=ValidationSummary(**json.loads(row.report_json)),
        created_at=row.created_at.isoformat(),
    )


@router.post("/upload", response_model=CustomModelInfo)
async def upload_model(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> CustomModelInfo:
    filename = Path(file.filename or "model.xml").name
    suffix = Path(filename).suffix.lower()
    if suffix not in (".xml", ".sbml", ".cps"):
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Please upload an .sbml, .xml, or .cps file.",
        )

    raw_bytes = await file.read()
    size = len(raw_bytes)
    if size == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if size > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB per-file upload limit.",
        )

    used_bytes = get_workspace_storage_bytes(db)
    if used_bytes + size > MAX_WORKSPACE_QUOTA_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Workspace storage quota ({MAX_WORKSPACE_QUOTA_BYTES // (1024 * 1024)} MB) exceeded.",
        )

    model_id = uuid.uuid4().hex[:12]
    safe_dest = UPLOADS_DIR / f"{model_id}{suffix}"
    safe_dest.write_bytes(raw_bytes)

    try:
        model_name, validation = inspect_and_validate_model(safe_dest)
    except Exception as exc:
        if safe_dest.exists():
            safe_dest.unlink()
        raise HTTPException(status_code=400, detail=f"Model validation error: {exc}") from exc

    row = CustomModel(
        id=model_id,
        filename=filename,
        model_name=model_name,
        file_path=str(safe_dest),
        file_format=validation.file_format,
        size_bytes=size,
        is_valid=1 if validation.is_valid else 0,
        species_count=len(validation.species),
        reactions_count=len(validation.reactions),
        parameters_count=len(validation.parameters),
        report_json=validation.model_dump_json(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _row_to_info(row)


@router.get("/custom-models", response_model=list[CustomModelInfo])
def list_custom_models(db: Session = Depends(get_db)) -> list[CustomModelInfo]:
    rows = db.query(CustomModel).order_by(CustomModel.created_at.desc()).all()
    return [_row_to_info(r) for r in rows]


@router.post("/custom-models/{model_id}/simulate", response_model=CustomSimulationResponse)
def simulate_custom_model(
    model_id: str,
    req: CustomSimulationRequest,
    db: Session = Depends(get_db),
) -> CustomSimulationResponse:
    row = db.query(CustomModel).filter(CustomModel.id == model_id).first()
    if not row:
        raise HTTPException(status_code=404, detail=f"Custom model '{model_id}' not found.")
    path = Path(row.file_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Model file is missing from workspace storage.")
    try:
        return run_custom_model_simulation(
            file_path=path,
            model_name=row.model_name,
            model_id=row.id,
            request=req,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Custom simulation failed: {exc}") from exc


@router.delete("/custom-models/{model_id}")
def delete_custom_model(model_id: str, db: Session = Depends(get_db)) -> dict:
    row = db.query(CustomModel).filter(CustomModel.id == model_id).first()
    if not row:
        raise HTTPException(status_code=404, detail=f"Custom model '{model_id}' not found.")
    path = Path(row.file_path)
    if path.exists():
        path.unlink()
    db.delete(row)
    db.commit()
    return {"deleted": model_id}
