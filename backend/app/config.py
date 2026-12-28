from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "models"
STORAGE_DIR = BASE_DIR / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{(STORAGE_DIR / 'metabolix.db').as_posix()}")

MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB per uploaded SBML/COPASI file
MAX_WORKSPACE_QUOTA_BYTES = 50 * 1024 * 1024  # 50 MB workspace quota

CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if origin.strip()
]

for _dir in (MODELS_DIR, STORAGE_DIR, UPLOADS_DIR):
    _dir.mkdir(parents=True, exist_ok=True)
