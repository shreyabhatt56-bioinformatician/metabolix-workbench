from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, Integer, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from app.config import DATABASE_URL, UPLOADS_DIR

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class SimulationRun(Base):
    __tablename__ = "simulation_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    model_id: Mapped[str] = mapped_column(String(120), index=True)
    model_name: Mapped[str] = mapped_column(String(255))
    run_type: Mapped[str] = mapped_column(String(40), default="curated")
    dose_amount: Mapped[float] = mapped_column(Float)
    dose_unit: Mapped[str] = mapped_column(String(40))
    dosage_form: Mapped[str] = mapped_column(String(60))
    regimen_type: Mapped[str] = mapped_column(String(30))
    dose_count: Mapped[int] = mapped_column(Integer, default=1)
    dose_interval_min: Mapped[float] = mapped_column(Float, default=240.0)
    horizon_min: Mapped[float] = mapped_column(Float)
    primary_species: Mapped[str] = mapped_column(String(120))
    cmax: Mapped[float] = mapped_column(Float)
    tmax: Mapped[float] = mapped_column(Float)
    auc: Mapped[float] = mapped_column(Float)
    validation_r2: Mapped[float | None] = mapped_column(Float, nullable=True)
    request_json: Mapped[str] = mapped_column(Text)
    summary_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class CustomModel(Base):
    __tablename__ = "custom_models"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    filename: Mapped[str] = mapped_column(String(255))
    model_name: Mapped[str] = mapped_column(String(255))
    file_path: Mapped[str] = mapped_column(String(500))
    file_format: Mapped[str] = mapped_column(String(20))
    size_bytes: Mapped[int] = mapped_column(Integer)
    is_valid: Mapped[int] = mapped_column(Integer, default=1)
    species_count: Mapped[int] = mapped_column(Integer, default=0)
    reactions_count: Mapped[int] = mapped_column(Integer, default=0)
    parameters_count: Mapped[int] = mapped_column(Integer, default=0)
    report_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


def init_db() -> None:
    Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_workspace_storage_bytes(db: Session) -> int:
    rows = db.query(CustomModel.size_bytes).all()
    total = sum(r[0] for r in rows if r[0])
    # Also ensure disk drift doesn't hide files
    disk_total = 0
    if UPLOADS_DIR.exists():
        for p in UPLOADS_DIR.glob("*"):
            if p.is_file():
                disk_total += p.stat().st_size
    return max(total, disk_total)
