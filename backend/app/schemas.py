from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

SexType = Literal["male", "female"]
ActivityLevel = Literal["sedentary", "moderate", "athletic"]
FastingState = Literal["fasted", "fed"]
DosageForm = Literal[
    "liquid_drink",
    "emulsion_shake",
    "capsule_tablet",
    "solid_meal",
    "sustained_release",
]
RegimenType = Literal["single", "repeated"]


class PhysiologyProfile(BaseModel):
    age: int = Field(default=30, ge=18, le=90)
    sex: SexType = "male"
    weight_kg: float = Field(default=70.0, ge=35.0, le=200.0)
    height_cm: float = Field(default=175.0, ge=130.0, le=220.0)
    activity_level: ActivityLevel = "moderate"
    fasting_state: FastingState = "fasted"


class DerivedPhysiology(BaseModel):
    bmi: float
    bmr_kcal_day: float
    bmr_ratio: float
    lean_body_mass_kg: float
    lbm_ratio: float
    plasma_volume_L: float
    plasma_volume_ratio: float
    clearance_factor: float
    insulin_sensitivity_factor: float
    anabolic_factor: float
    citations: dict[str, str]


class DosingRegimen(BaseModel):
    dose_amount: float = Field(gt=0.0, le=5000.0)
    dosage_form: DosageForm = "liquid_drink"
    regimen_type: RegimenType = "single"
    dose_count: int = Field(default=1, ge=1, le=6)
    dose_interval_min: float = Field(default=240.0, ge=30.0, le=720.0)
    horizon_min: float = Field(default=360.0, ge=60.0, le=1440.0)
    num_points: int = Field(default=180, ge=40, le=400)


class SimulationRequest(BaseModel):
    model_id: str
    physiology: PhysiologyProfile = Field(default_factory=PhysiologyProfile)
    dosing: DosingRegimen
    run_cohort: bool = True
    cohort_size: int = Field(default=30, ge=10, le=80)
    cohort_cv: float = Field(default=0.14, ge=0.02, le=0.35)
    seed: int = 42
    parameter_overrides: dict[str, float] = Field(default_factory=dict)


class CompareRequest(BaseModel):
    model_id: str
    scenario_a_label: str = "Scenario A"
    scenario_b_label: str = "Scenario B"
    scenario_a: SimulationRequest
    scenario_b: SimulationRequest


class ExportScriptRequest(BaseModel):
    request: SimulationRequest


class CohortBand(BaseModel):
    species_id: str
    p05: list[float]
    p25: list[float]
    p50: list[float]
    p75: list[float]
    p95: list[float]


class SensitivityItem(BaseModel):
    parameter_id: str
    label: str
    normalized_sensitivity: float
    direction: Literal["increases", "decreases", "neutral"]


class SummaryMetrics(BaseModel):
    primary_species: str
    primary_unit: str
    baseline: float
    cmax: float
    tmax_min: float
    auc: float
    auc_unit: str
    final_value: float
    peak_delta: float
    peak_flux_reaction: str
    peak_flux_value: float
    half_life_est_min: float | None = None
    validation_r2: float | None = None
    validation_rmse: float | None = None


class SpeciesMeta(BaseModel):
    id: str
    name: str
    compartment: str
    unit: str
    initial_value: float
    role: str = "state"


class ReactionMeta(BaseModel):
    id: str
    name: str
    equation: str
    rate_law: str
    unit: str


class BenchmarkData(BaseModel):
    label: str
    citation: str
    species_id: str
    dose_amount: float
    dosage_form: DosageForm
    time_min: list[float]
    values: list[float]
    unit: str


class ModelMetadata(BaseModel):
    id: str
    name: str
    short_name: str
    domain: str
    tagline: str
    description: str
    biological_rationale: str
    sbml_level: str = "L3V1"
    dosing_species: str
    dose_unit: str
    default_dose: float
    dose_min: float
    dose_max: float
    dose_step: float
    default_horizon_min: float
    default_dosage_form: DosageForm = "liquid_drink"
    primary_species: str
    secondary_species: str | None = None
    species: list[SpeciesMeta]
    reactions: list[ReactionMeta]
    latex_equations: list[str]
    adjustable_parameters: list[dict[str, Any]]
    benchmark: BenchmarkData
    citations: list[str]
    validation_r2: float | None = None
    validation_rmse: float | None = None


class SimulationResponse(BaseModel):
    run_id: int | None = None
    model_id: str
    model_name: str
    derived_physiology: DerivedPhysiology
    dosage_form_modifiers: dict[str, float | str]
    dose_times_min: list[float]
    time_min: list[float]
    species_series: dict[str, list[float]]
    flux_series: dict[str, list[float]]
    cohort_bands: dict[str, CohortBand] = Field(default_factory=dict)
    sensitivity: list[SensitivityItem] = Field(default_factory=list)
    metrics: SummaryMetrics
    benchmark_comparison: dict[str, Any] | None = None
    scope_notice: str = (
        "In silico mechanistic screening and hypothesis generation only — not clinical or medical advice."
    )


class CompareResponse(BaseModel):
    model_id: str
    scenario_a_label: str
    scenario_b_label: str
    scenario_a: SimulationResponse
    scenario_b: SimulationResponse


class ValidationSummary(BaseModel):
    is_valid: bool
    file_format: str
    sbml_errors: list[str] = Field(default_factory=list)
    sbml_warnings: list[str] = Field(default_factory=list)
    unit_warnings: list[str] = Field(default_factory=list)
    compartments: list[dict[str, Any]] = Field(default_factory=list)
    species: list[dict[str, Any]] = Field(default_factory=list)
    reactions: list[dict[str, Any]] = Field(default_factory=list)
    parameters: list[dict[str, Any]] = Field(default_factory=list)


class CustomModelInfo(BaseModel):
    id: str
    filename: str
    model_name: str
    file_format: str
    size_bytes: int
    is_valid: bool
    species_count: int
    reactions_count: int
    parameters_count: int
    validation: ValidationSummary
    created_at: str


class CustomSimulationRequest(BaseModel):
    horizon_min: float = Field(default=120.0, ge=1.0, le=10080.0)
    num_points: int = Field(default=150, ge=20, le=500)
    dosing_species: str | None = None
    dose_delta: float = 0.0
    regimen_type: RegimenType = "single"
    dose_count: int = Field(default=1, ge=1, le=6)
    dose_interval_min: float = Field(default=60.0, ge=1.0, le=1440.0)
    parameter_overrides: dict[str, float] = Field(default_factory=dict)
    run_sensitivity: bool = True
    primary_species: str | None = None


class CustomSimulationResponse(BaseModel):
    model_id: str
    model_name: str
    time_min: list[float]
    species_series: dict[str, list[float]]
    flux_series: dict[str, list[float]]
    sensitivity: list[SensitivityItem] = Field(default_factory=list)
    dose_times_min: list[float]
    scope_notice: str = (
        "Custom SBML/COPASI execution for in silico mechanistic exploration only."
    )
