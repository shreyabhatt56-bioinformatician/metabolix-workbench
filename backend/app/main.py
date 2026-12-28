from __future__ import annotations

from contextlib import asynccontextmanager

import basico
import libsbml
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import CORS_ORIGINS
from app.database import init_db
from app.routers import custom_models, models, simulate
from app.simulator import list_curated_models


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Metabolix Workbench API",
    description=(
        "Interactive SBML & COPASI (copasi-basico) human metabolic, nutritional, and PK-PD "
        "in silico validation workbench."
    ),
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(models.router)
app.include_router(simulate.router)
app.include_router(custom_models.router)


@app.get("/api/health")
def health() -> dict:
    copasi_ver = getattr(basico, "__version__", "unknown")
    try:
        import COPASI

        copasi_engine = COPASI.CVersion.VERSION.getVersion()
    except Exception:
        copasi_engine = "unknown"

    return {
        "status": "ok",
        "basico_version": copasi_ver,
        "copasi_version": copasi_engine,
        "libsbml_version": libsbml.getLibSBMLDottedVersion(),
        "curated_models": len(list_curated_models()),
    }
