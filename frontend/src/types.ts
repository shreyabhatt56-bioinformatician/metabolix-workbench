export type SexType = 'male' | 'female';
export type ActivityLevel = 'sedentary' | 'moderate' | 'athletic';
export type FastingState = 'fasted' | 'fed';
export type DosageForm =
  | 'liquid_drink'
  | 'emulsion_shake'
  | 'capsule_tablet'
  | 'solid_meal'
  | 'sustained_release';
export type RegimenType = 'single' | 'repeated';

export interface PhysiologyProfile {
  age: number;
  sex: SexType;
  weight_kg: number;
  height_cm: number;
  activity_level: ActivityLevel;
  fasting_state: FastingState;
}

export interface DerivedPhysiology {
  bmi: number;
  bmr_kcal_day: number;
  bmr_ratio: number;
  lean_body_mass_kg: number;
  lbm_ratio: number;
  plasma_volume_L: number;
  plasma_volume_ratio: number;
  clearance_factor: number;
  insulin_sensitivity_factor: number;
  anabolic_factor: number;
  citations: Record<string, string>;
}

export interface DosingRegimen {
  dose_amount: number;
  dosage_form: DosageForm;
  regimen_type: RegimenType;
  dose_count: number;
  dose_interval_min: number;
  horizon_min: number;
  num_points: number;
}

export interface SimulationRequest {
  model_id: string;
  physiology: PhysiologyProfile;
  dosing: DosingRegimen;
  run_cohort: boolean;
  cohort_size: number;
  cohort_cv: number;
  seed: number;
  parameter_overrides: Record<string, number>;
}

export interface CohortBand {
  species_id: string;
  p05: number[];
  p25: number[];
  p50: number[];
  p75: number[];
  p95: number[];
}

export interface SensitivityItem {
  parameter_id: string;
  label: string;
  normalized_sensitivity: number;
  direction: 'increases' | 'decreases' | 'neutral';
}

export interface SummaryMetrics {
  primary_species: string;
  primary_unit: string;
  baseline: number;
  cmax: number;
  tmax_min: number;
  auc: number;
  auc_unit: string;
  final_value: number;
  peak_delta: number;
  peak_flux_reaction: string;
  peak_flux_value: number;
  half_life_est_min: number | null;
  validation_r2: number | null;
  validation_rmse: number | null;
}

export interface BenchmarkComparison {
  label: string;
  citation: string;
  species_id: string;
  unit: string;
  time_min: number[];
  observed: number[];
  predicted: number[];
  r2: number;
  rmse: number;
}

export interface SpeciesMeta {
  id: string;
  name: string;
  compartment: string;
  unit: string;
  initial_value: number;
  role: string;
}

export interface ReactionMeta {
  id: string;
  name: string;
  equation: string;
  rate_law: string;
  unit: string;
}

export interface AdjustableParameter {
  id: string;
  label: string;
  default: number;
  cv: number;
  min: number;
  max: number;
}

export interface ModelMetadata {
  id: string;
  name: string;
  short_name: string;
  domain: string;
  tagline: string;
  description: string;
  biological_rationale: string;
  sbml_level: string;
  dosing_species: string;
  dose_unit: string;
  default_dose: number;
  dose_min: number;
  dose_max: number;
  dose_step: number;
  default_horizon_min: number;
  default_dosage_form: DosageForm;
  primary_species: string;
  secondary_species: string | null;
  species: SpeciesMeta[];
  reactions: ReactionMeta[];
  latex_equations: string[];
  adjustable_parameters: AdjustableParameter[];
  benchmark: {
    label: string;
    citation: string;
    species_id: string;
    dose_amount: number;
    dosage_form: DosageForm;
    time_min: number[];
    values: number[];
    unit: string;
  };
  citations: string[];
  validation_r2: number | null;
  validation_rmse: number | null;
}

export interface SimulationResponse {
  run_id: number | null;
  model_id: string;
  model_name: string;
  derived_physiology: DerivedPhysiology;
  dosage_form_modifiers: {
    label: string;
    ka_multiplier: number;
    bioavailability: number;
    description: string;
  };
  dose_times_min: number[];
  time_min: number[];
  species_series: Record<string, number[]>;
  flux_series: Record<string, number[]>;
  cohort_bands: Record<string, CohortBand>;
  sensitivity: SensitivityItem[];
  metrics: SummaryMetrics;
  benchmark_comparison: BenchmarkComparison | null;
  scope_notice: string;
}

export interface CompareResponse {
  model_id: string;
  scenario_a_label: string;
  scenario_b_label: string;
  scenario_a: SimulationResponse;
  scenario_b: SimulationResponse;
}

export interface ValidationSummary {
  is_valid: boolean;
  file_format: string;
  sbml_errors: string[];
  sbml_warnings: string[];
  unit_warnings: string[];
  compartments: { id: string; name: string; size: number }[];
  species: { id: string; name: string; compartment: string; initial_concentration: number; unit: string }[];
  reactions: { id: string; name: string; scheme: string; function: string }[];
  parameters: { id: string; name: string; initial_value: number }[];
}

export interface CustomModelInfo {
  id: string;
  filename: string;
  model_name: string;
  file_format: string;
  size_bytes: number;
  is_valid: boolean;
  species_count: number;
  reactions_count: number;
  parameters_count: number;
  validation: ValidationSummary;
  created_at: string;
}

export interface CustomSimulationRequest {
  horizon_min: number;
  num_points: number;
  dosing_species: string | null;
  dose_delta: number;
  regimen_type: RegimenType;
  dose_count: number;
  dose_interval_min: number;
  parameter_overrides: Record<string, number>;
  run_sensitivity: boolean;
  primary_species: string | null;
}

export interface CustomSimulationResponse {
  model_id: string;
  model_name: string;
  time_min: number[];
  species_series: Record<string, number[]>;
  flux_series: Record<string, number[]>;
  sensitivity: SensitivityItem[];
  dose_times_min: number[];
  scope_notice: string;
}

export interface RunHistoryItem {
  id: number;
  model_id: string;
  model_name: string;
  dose_amount: number;
  dose_unit: string;
  dosage_form: string;
  regimen_type: string;
  dose_count: number;
  horizon_min: number;
  primary_species: string;
  cmax: number;
  tmax_min: number;
  auc: number;
  validation_r2: number | null;
  created_at: string;
}

export interface RunsResponse {
  storage_used_bytes: number;
  storage_quota_bytes: number;
  runs: RunHistoryItem[];
}
