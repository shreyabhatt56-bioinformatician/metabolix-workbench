from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from app.config import MODELS_DIR
from app.physiology import DOSAGE_FORM_MODIFIERS, PHYSIOLOGY_CITATIONS
from app.schemas import ModelMetadata, SimulationResponse
from app.simulator import list_curated_models, load_model_metadata

router = APIRouter(prefix="/api", tags=["models"])


@router.get("/models", response_model=list[ModelMetadata])
def get_models() -> list[ModelMetadata]:
    return list_curated_models()


@router.get("/models/{model_id}", response_model=ModelMetadata)
def get_model(model_id: str) -> ModelMetadata:
    try:
        return load_model_metadata(model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/models/{model_id}/preview", response_model=SimulationResponse)
def get_model_preview(model_id: str) -> SimulationResponse:
    preview_path = MODELS_DIR / model_id / "precomputed_preview.json"
    if not preview_path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Precomputed preview not found for '{model_id}'. Run precompute first.",
        )
    data = json.loads(preview_path.read_text(encoding="utf-8"))
    return SimulationResponse(**data)


@router.get("/models/{model_id}/sbml")
def download_model_sbml(model_id: str) -> FileResponse:
    xml_path = MODELS_DIR / model_id / "model.xml"
    if not xml_path.exists():
        raise HTTPException(status_code=404, detail=f"SBML file not found for '{model_id}'.")
    return FileResponse(
        path=xml_path,
        media_type="application/xml",
        filename=f"{model_id}.sbml.xml",
    )


@router.get("/physiology/reference")
def get_physiology_reference() -> dict:
    return {
        "dosage_forms": DOSAGE_FORM_MODIFIERS,
        "citations": PHYSIOLOGY_CITATIONS,
    }
