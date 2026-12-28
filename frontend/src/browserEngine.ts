import type {
  CohortBand,
  CustomModelInfo,
  DerivedPhysiology,
  DosageForm,
  ModelMetadata,
  PhysiologyProfile,
  RunHistoryItem,
  RunsResponse,
  SensitivityItem,
  SimulationRequest,
  SimulationResponse,
  SummaryMetrics,
} from './types';

// Reference healthy adult (mirrors backend/app/physiology.py exactly)
const REF_WEIGHT_KG = 70.0;
const REF_HEIGHT_CM = 175.0;
const REF_AGE = 30;
const REF_BMR_KCAL = 10 * REF_WEIGHT_KG + 6.25 * REF_HEIGHT_CM - 5 * REF_AGE + 5;
const REF_LBM_KG = 0.407 * REF_WEIGHT_KG + 0.267 * REF_HEIGHT_CM - 19.2;
const REF_BLOOD_VOL_L =
  0.3669 * Math.pow(REF_HEIGHT_CM / 100.0, 3) + 0.03219 * REF_WEIGHT_KG + 0.6041;
const REF_PLASMA_VOL_L = 0.55 * REF_BLOOD_VOL_L;

export const DOSAGE_FORM_MODIFIERS: Record<
  DosageForm,
  { label: string; ka_multiplier: number; bioavailability: number; description: string }
> = {
  liquid_drink: {
    label: 'Liquid Drink / Solution',
    ka_multiplier: 1.35,
    bioavailability: 0.98,
    description:
      'Fast gastric emptying; minimal disintegration delay (e.g. whey shake in water, OGTT solution, coffee).',
  },
  emulsion_shake: {
    label: 'Emulsion / Viscous Shake',
    ka_multiplier: 1.0,
    bioavailability: 0.95,
    description: 'Moderate lipid/viscosity matrix slowing gastric emptying relative to clear aqueous solution.',
  },
  capsule_tablet: {
    label: 'Capsule / Immediate Tablet',
    ka_multiplier: 0.7,
    bioavailability: 0.9,
    description: 'Includes disintegration and dissolution lag before mucosal absorption.',
  },
  solid_meal: {
    label: 'Solid Whole-Food Meal',
    ka_multiplier: 0.45,
    bioavailability: 0.88,
    description: 'Mechanical digestion and food-matrix entrapment yield blunted, prolonged systemic appearance.',
  },
  sustained_release: {
    label: 'Sustained / Extended Release',
    ka_multiplier: 0.25,
    bioavailability: 0.85,
    description: 'Engineered depot or slow-digesting matrix (e.g. casein gel / ER formulation) for flattened exposure.',
  },
};

const PHYSIOLOGY_CITATIONS: Record<string, string> = {
  bmr: 'Mifflin MD et al. (1990), Am J Clin Nutr 51(2):241–247 — Resting Energy Expenditure.',
  lbm: 'Boer P (1984), Am J Physiol 247(4):F632–F636 — Lean Body Mass Estimation.',
  plasma_volume:
    'Nadler SB, Hidalgo JH, Bloch T (1962), Surgery 51(2):224–232 — Blood & Plasma Volume (Hct 0.45).',
  clearance:
    'Cockcroft DW & Gault MH (1976), Nephron 16(1):31–41 — Age-dependent renal/hepatic perfusion decline (~0.7%/yr >30y).',
  sensitivity:
    'DeFronzo RA & Tripathy D (2009), Diabetes Care 32(S2):S157–S163 — Activity, adiposity, and age modulation of insulin sensitivity.',
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const roundTo = (v: number, decimals: number) => {
  if (!Number.isFinite(v)) return 0;
  const p = Math.pow(10, decimals);
  return Math.round(v * p) / p;
};

export function computeDerivedPhysiology(profile: PhysiologyProfile): DerivedPhysiology {
  const heightM = profile.height_cm / 100.0;
  const bmi = profile.weight_kg / (heightM * heightM);

  const sexOffset = profile.sex === 'male' ? 5.0 : -161.0;
  const bmr = 10.0 * profile.weight_kg + 6.25 * profile.height_cm - 5.0 * profile.age + sexOffset;
  const bmrRatio = clamp(bmr / REF_BMR_KCAL, 0.65, 1.55);

  const rawLbm =
    profile.sex === 'male'
      ? 0.407 * profile.weight_kg + 0.267 * profile.height_cm - 19.2
      : 0.252 * profile.weight_kg + 0.473 * profile.height_cm - 48.3;
  const lbm = Math.max(25.0, rawLbm);
  const lbmRatio = clamp(lbm / REF_LBM_KG, 0.55, 1.65);

  const bloodVol =
    profile.sex === 'male'
      ? 0.3669 * Math.pow(heightM, 3) + 0.03219 * profile.weight_kg + 0.6041
      : 0.3561 * Math.pow(heightM, 3) + 0.03308 * profile.weight_kg + 0.1833;
  const plasmaVol = clamp(0.55 * bloodVol, 2.0, 5.5);
  const plasmaVolRatio = clamp(plasmaVol / REF_PLASMA_VOL_L, 0.72, 1.75);

  const activityInsulin = { sedentary: 0.82, moderate: 1.0, athletic: 1.25 }[profile.activity_level];
  const activityClearance = { sedentary: 0.94, moderate: 1.0, athletic: 1.08 }[profile.activity_level];
  const fastingInsulin = profile.fasting_state === 'fasted' ? 1.0 : 0.88;

  const ageClearance = 1.0 - 0.007 * Math.max(0, profile.age - 30);
  const weightClearance = Math.pow(profile.weight_kg / REF_WEIGHT_KG, 0.25);
  const clearanceFactor = clamp(ageClearance * activityClearance * weightClearance, 0.45, 1.15);

  const bmiPenalty = 1.0 - 0.022 * Math.max(0.0, bmi - 25.0);
  const ageSensPenalty = 1.0 - 0.004 * Math.max(0, profile.age - 40);
  const insulinSensitivity = clamp(
    activityInsulin * fastingInsulin * bmiPenalty * ageSensPenalty,
    0.4,
    1.45,
  );

  const anabolicAge = 1.0 - 0.006 * Math.max(0, profile.age - 40);
  const anabolicActivity = { sedentary: 0.85, moderate: 1.0, athletic: 1.22 }[profile.activity_level];
  const anabolicFactor = clamp(anabolicAge * anabolicActivity * lbmRatio, 0.45, 1.55);

  return {
    bmi: roundTo(bmi, 2),
    bmr_kcal_day: roundTo(bmr, 1),
    bmr_ratio: roundTo(bmrRatio, 3),
    lean_body_mass_kg: roundTo(lbm, 2),
    lbm_ratio: roundTo(lbmRatio, 3),
    plasma_volume_L: roundTo(plasmaVol, 3),
    plasma_volume_ratio: roundTo(plasmaVolRatio, 3),
    clearance_factor: roundTo(clearanceFactor, 3),
    insulin_sensitivity_factor: roundTo(insulinSensitivity, 3),
    anabolic_factor: roundTo(anabolicFactor, 3),
    citations: PHYSIOLOGY_CITATIONS,
  };
}

// Seeded PRNG (Mulberry32) + Box-Muller normal generator for reproducible cohort sweeps
function createRng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (mean = 0, sd = 1) => {
    const u1 = Math.max(1e-7, uniform());
    const u2 = uniform();
    return mean + sd * Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  };
  return { uniform, normal };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function trapz(y: number[], x: number[]): number {
  let sum = 0;
  for (let i = 1; i < x.length; i++) {
    sum += 0.5 * (y[i - 1] + y[i]) * (x[i] - x[i - 1]);
  }
  return sum;
}

function interp1d(xQuery: number[], xData: number[], yData: number[]): number[] {
  return xQuery.map((xq) => {
    if (xq <= xData[0]) return yData[0];
    const last = xData.length - 1;
    if (xq >= xData[last]) return yData[last];
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xData[mid] <= xq) lo = mid;
      else hi = mid;
    }
    const span = xData[hi] - xData[lo];
    if (span <= 1e-12) return yData[lo];
    const frac = (xq - xData[lo]) / span;
    return yData[lo] + frac * (yData[hi] - yData[lo]);
  });
}

interface OdeModelDef {
  speciesIds: string[];
  reactionIds: string[];
  initialState: (params: Record<string, number>) => number[];
  rhsAndFluxes: (
    y: number[],
    p: Record<string, number>,
  ) => { dy: number[]; fluxes: number[]; assigned?: Record<string, number> };
}

const ODE_MODELS: Record<string, OdeModelDef> = {
  '001_whey_protein_amino_acid': {
    speciesIds: [
      'Gut_Protein',
      'Intestine_AA',
      'Plasma_EAA',
      'Plasma_Leucine',
      'Muscle_Protein_Accretion',
      'Hepatic_Urea',
    ],
    reactionIds: [
      'R1_gastric_emptying',
      'R2_aa_absorption',
      'R2b_leucine_appearance',
      'R2c_eaa_appearance',
      'R3_mps_mtorc1',
      'R4a_leu_clearance',
      'R4b_eaa_clearance',
      'R4c_urea_production',
    ],
    initialState: (p) => [0, 0, p.EAA_basal ?? 900, p.Leu_basal ?? 120, 0, 0],
    rhsAndFluxes: (y, p) => {
      const [gut, intAA, eaa, leu] = y;
      const kEmpt = p.k_empt ?? 0.021;
      const kAbs = p.k_abs ?? 0.029;
      const gLeu = p.G_leu ?? 31.8;
      const gEaa = p.G_eaa ?? 142.0;
      const kClrLeu = p.k_clear_leu ?? 0.0225;
      const kClrEaa = p.k_clear_eaa ?? 0.021;
      const leuB = p.Leu_basal ?? 120.0;
      const eaaB = p.EAA_basal ?? 900.0;
      const vmax = p.Vmax_mps ?? 0.088;
      const km = p.Km_leu ?? 165.0;
      const nHill = p.n_hill ?? 2.0;
      const kUrea = p.k_urea_conv ?? 0.00018;
      const ka = p.ka_mult ?? 1.35;
      const F = p.bioavail ?? 0.98;
      const vp = p.plasma_vol_ratio ?? 1.0;
      const cl = p.clearance_factor ?? 1.0;
      const anab = p.anabolic_factor ?? 1.0;

      const dLeu = leu > leuB ? leu - leuB : 0;
      const dEaa = eaa > eaaB ? eaa - eaaB : 0;
      const lPow = Math.pow(dLeu, nHill);
      const kmPow = Math.pow(km, nHill);

      const r1 = kEmpt * ka * Math.max(0, gut);
      const r2 = kAbs * ka * Math.max(0, intAA);
      const r2b = (F * gLeu / vp) * r2;
      const r2c = (F * gEaa / vp) * r2;
      const r3 = vmax * anab * (lPow / (kmPow + lPow));
      const r4a = kClrLeu * cl * dLeu;
      const r4b = kClrEaa * cl * dEaa;
      const r4c = kUrea * cl * dEaa;

      return {
        dy: [-r1, r1 - r2, r2c - r4b, r2b - r4a, r3, r4c],
        fluxes: [r1, r2, r2b, r2c, r3, r4a, r4b, r4c],
      };
    },
  },
  '002_glucose_insulin_caloric': {
    speciesIds: [
      'Gut_Glucose',
      'Intestine_Glucose',
      'Plasma_Glucose',
      'Plasma_Insulin',
      'Remote_Insulin_Action',
      'Hepatic_Glycogen_Delta',
    ],
    reactionIds: [
      'R1_gastric_emptying',
      'R2_gi_absorption',
      'R2b_glucose_appearance',
      'R3_insulin_secretion',
      'R4_insulin_clearance',
      'R5_remote_action_rise',
      'R6_remote_action_decay',
      'R7_glucose_disposal',
      'R8_glycogen_storage',
    ],
    initialState: (p) => [0, 0, p.G_basal ?? 90, p.I_basal ?? 8, 0, 0],
    rhsAndFluxes: (y, p) => {
      const [gut, intG, G, I, X] = y;
      const kEmpt = p.k_g_empt ?? 0.025;
      const kAbs = p.k_g_abs ?? 0.03;
      const gGain = p.g_gain ?? 3.25;
      const Gb = p.G_basal ?? 90.0;
      const Ib = p.I_basal ?? 8.0;
      const kSec = p.k_sec ?? 0.048;
      const kIClr = p.k_i_clear ?? 0.048;
      const p1 = p.p1 ?? 0.015;
      const p2 = p.p2 ?? 0.032;
      const SI = p.S_I ?? 0.00095;
      const kGlyc = p.k_glyc ?? 0.35;
      const ka = p.ka_mult ?? 1.35;
      const F = p.bioavail ?? 0.98;
      const vp = p.plasma_vol_ratio ?? 1.0;
      const cl = p.clearance_factor ?? 1.0;
      const insSens = p.insulin_sens_factor ?? 1.0;
      const bmrR = p.bmr_ratio ?? 1.0;

      const dGPos = G > Gb ? G - Gb : 0;
      const dIPos = I > Ib ? I - Ib : 0;

      const r1 = kEmpt * ka * Math.max(0, gut);
      const r2 = kAbs * ka * Math.max(0, intG);
      const r2b = (F * gGain / vp) * r2;
      const r3 = kSec * dGPos;
      const r4 = kIClr * cl * dIPos;
      const r5 = p2 * SI * insSens * dIPos;
      const r6 = p2 * Math.max(0, X);
      const r7 = (p1 * bmrR + Math.max(0, X)) * (G - Gb);
      const r8 = kGlyc * (p1 * bmrR + Math.max(0, X)) * dGPos;

      return {
        dy: [-r1, r1 - r2, r2b - r7, r3 - r4, r5 - r6, r8],
        fluxes: [r1, r2, r2b, r3, r4, r5, r6, r7, r8],
      };
    },
  },
  '003_caffeine_cyp1a2_pkpd': {
    speciesIds: [
      'Gut_Caffeine',
      'Plasma_Caffeine',
      'Plasma_Paraxanthine',
      'Renal_Excreted',
      'A2A_Receptor_Occupancy',
    ],
    reactionIds: [
      'R1_gi_absorption',
      'R2_plasma_appearance',
      'R3_cyp1a2_metabolism',
      'R4_paraxanthine_clearance',
      'R5_renal_excretion',
    ],
    initialState: () => [0, 0, 0, 0, 0],
    rhsAndFluxes: (y, p) => {
      const [gut, caf, px] = y;
      const kAbs = p.k_abs_caf ?? 0.044;
      const Vd = p.Vd_caf ?? 38.5;
      const kCyp = p.k_cyp1a2 ?? 0.0029;
      const kPx = p.k_px_clear ?? 0.0038;
      const ec50 = p.EC50_A2A ?? 2.0;
      const ka = p.ka_mult ?? 1.35;
      const F = p.bioavail ?? 0.98;
      const vp = p.plasma_vol_ratio ?? 1.0;
      const cl = p.clearance_factor ?? 1.0;

      const cPos = Math.max(0, caf);
      const pxPos = Math.max(0, px);

      const r1 = kAbs * ka * Math.max(0, gut);
      const r2 = (F / (Vd * vp)) * r1;
      const r3 = kCyp * cl * cPos;
      const r4 = kPx * cl * pxPos;
      const r5 = Vd * vp * (0.18 * kCyp * cl * cPos + kPx * cl * pxPos);
      const occ = (100.0 * cPos) / (ec50 + cPos);

      return {
        dy: [-r1, r2 - r3, 0.82 * r3 - r4, r5, 0],
        fluxes: [r1, r2, r3, r4, r5],
        assigned: { A2A_Receptor_Occupancy: occ },
      };
    },
  },
};

function integrateRk4(
  modelDef: OdeModelDef,
  params: Record<string, number>,
  dosingSpeciesId: string,
  doseAmount: number,
  regimenType: string,
  doseCount: number,
  doseIntervalMin: number,
  horizonMin: number,
  numPoints: number,
): {
  timeMin: number[];
  speciesSeries: Record<string, number[]>;
  fluxSeries: Record<string, number[]>;
  doseTimes: number[];
} {
  const nSp = modelDef.speciesIds.length;
  const nRxn = modelDef.reactionIds.length;
  const doseIdx = modelDef.speciesIds.indexOf(dosingSpeciesId);

  const doseTimes: number[] =
    regimenType === 'repeated' && doseCount > 1
      ? Array.from({ length: doseCount }, (_, i) => roundTo(i * doseIntervalMin, 2)).filter(
          (t) => t < horizonMin,
        )
      : [0.0];
  const applied = new Set<number>();

  const timeMin: number[] = [];
  const speciesSeries: Record<string, number[]> = Object.fromEntries(
    modelDef.speciesIds.map((sid) => [sid, []]),
  );
  const fluxSeries: Record<string, number[]> = Object.fromEntries(
    modelDef.reactionIds.map((rid) => [rid, []]),
  );

  const y = modelDef.initialState(params).slice();
  const sampleDt = horizonMin / Math.max(1, numPoints);
  const subDt = 0.25; // fixed 0.25 min RK4 step for crisp accuracy

  const recordPoint = (t: number) => {
    const evalRes = modelDef.rhsAndFluxes(y, params);
    timeMin.push(roundTo(t, 2));
    for (let i = 0; i < nSp; i++) {
      const sid = modelDef.speciesIds[i];
      const val = evalRes.assigned && sid in evalRes.assigned ? evalRes.assigned[sid] : y[i];
      speciesSeries[sid].push(roundTo(val, 5));
    }
    for (let i = 0; i < nRxn; i++) {
      fluxSeries[modelDef.reactionIds[i]].push(roundTo(evalRes.fluxes[i], 5));
    }
  };

  let tCurr = 0.0;
  // Apply initial dose at t=0
  if (doseIdx >= 0 && doseTimes.includes(0)) {
    y[doseIdx] += doseAmount;
    applied.add(0);
  }
  recordPoint(0.0);

  for (let step = 1; step <= numPoints; step++) {
    const tTarget = Math.min(horizonMin, step * sampleDt);
    while (tCurr < tTarget - 1e-9) {
      // Check if we crossed a scheduled dose time
      for (const dtMark of doseTimes) {
        if (!applied.has(dtMark) && dtMark <= tCurr + 1e-6) {
          if (doseIdx >= 0) y[doseIdx] += doseAmount;
          applied.add(dtMark);
        }
      }
      const nextDose = doseTimes.find((d) => !applied.has(d) && d > tCurr);
      const h = Math.min(
        subDt,
        tTarget - tCurr,
        nextDose !== undefined ? nextDose - tCurr : subDt,
      );

      const k1 = modelDef.rhsAndFluxes(y, params).dy;
      const y2 = y.map((v, i) => v + 0.5 * h * k1[i]);
      const k2 = modelDef.rhsAndFluxes(y2, params).dy;
      const y3 = y.map((v, i) => v + 0.5 * h * k2[i]);
      const k3 = modelDef.rhsAndFluxes(y3, params).dy;
      const y4 = y.map((v, i) => v + h * k3[i]);
      const k4 = modelDef.rhsAndFluxes(y4, params).dy;

      for (let i = 0; i < nSp; i++) {
        y[i] = Math.max(0, y[i] + (h / 6.0) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
      }
      tCurr += h;
    }
    recordPoint(tCurr);
  }

  return { timeMin, speciesSeries, fluxSeries, doseTimes };
}

export function runBrowserSimulation(
  meta: ModelMetadata,
  req: SimulationRequest,
): SimulationResponse {
  const modelDef = ODE_MODELS[meta.id];
  if (!modelDef) {
    throw new Error(`In-browser solver does not include model '${meta.id}'.`);
  }

  const derived = computeDerivedPhysiology(req.physiology);
  const formMods = DOSAGE_FORM_MODIFIERS[req.dosing.dosage_form];

  const baseParams: Record<string, number> = {
    ka_mult: formMods.ka_multiplier,
    bioavail: formMods.bioavailability,
    plasma_vol_ratio: derived.plasma_volume_ratio,
    clearance_factor: derived.clearance_factor,
  };
  if (meta.id === '001_whey_protein_amino_acid') {
    baseParams.anabolic_factor = derived.anabolic_factor;
  } else if (meta.id === '002_glucose_insulin_caloric') {
    baseParams.insulin_sens_factor = derived.insulin_sensitivity_factor;
    baseParams.bmr_ratio = derived.bmr_ratio;
  }
  for (const adj of meta.adjustable_parameters) {
    baseParams[adj.id] =
      adj.id in req.parameter_overrides ? req.parameter_overrides[adj.id] : adj.default;
  }

  // 1. Deterministic RK4 run
  const det = integrateRk4(
    modelDef,
    baseParams,
    meta.dosing_species,
    req.dosing.dose_amount,
    req.dosing.regimen_type,
    req.dosing.dose_count,
    req.dosing.dose_interval_min,
    req.dosing.horizon_min,
    req.dosing.num_points,
  );

  // 2. Seeded Virtual Population Monte Carlo
  const cohortBands: Record<string, CohortBand> = {};
  if (req.run_cohort) {
    const rng = createRng(req.seed);
    const targets = [meta.primary_species];
    if (meta.secondary_species && meta.secondary_species in det.speciesSeries) {
      targets.push(meta.secondary_species);
    }
    const samples: Record<string, number[][]> = Object.fromEntries(targets.map((id) => [id, []]));

    for (let s = 0; s < req.cohort_size; s++) {
      const pert = { ...baseParams };
      for (const adj of meta.adjustable_parameters) {
        const cv = adj.cv ?? req.cohort_cv;
        pert[adj.id] = Math.max(1e-6, baseParams[adj.id] * clamp(rng.normal(1.0, cv), 0.45, 1.85));
      }
      pert.ka_mult = Math.max(0.1, baseParams.ka_mult * clamp(rng.normal(1.0, 0.12), 0.55, 1.6));
      pert.clearance_factor = Math.max(
        0.3,
        baseParams.clearance_factor * clamp(rng.normal(1.0, 0.1), 0.6, 1.5),
      );

      const cRun = integrateRk4(
        modelDef,
        pert,
        meta.dosing_species,
        req.dosing.dose_amount,
        req.dosing.regimen_type,
        req.dosing.dose_count,
        req.dosing.dose_interval_min,
        req.dosing.horizon_min,
        Math.min(100, req.dosing.num_points),
      );
      for (const tid of targets) {
        samples[tid].push(interp1d(det.timeMin, cRun.timeMin, cRun.speciesSeries[tid]));
      }
    }

    for (const tid of targets) {
      const mat = samples[tid];
      const nT = det.timeMin.length;
      const p05: number[] = [];
      const p25: number[] = [];
      const p50: number[] = [];
      const p75: number[] = [];
      const p95: number[] = [];
      for (let i = 0; i < nT; i++) {
        const col = mat.map((row) => row[i]).sort((a, b) => a - b);
        p05.push(roundTo(percentile(col, 5), 5));
        p25.push(roundTo(percentile(col, 25), 5));
        p50.push(roundTo(percentile(col, 50), 5));
        p75.push(roundTo(percentile(col, 75), 5));
        p95.push(roundTo(percentile(col, 95), 5));
      }
      cohortBands[tid] = { species_id: tid, p05, p25, p50, p75, p95 };
    }
  }

  // 3. Summary Metrics + Benchmark Comparison
  const primaryId = meta.primary_species;
  const primaryArr = det.speciesSeries[primaryId];
  const primaryMeta = meta.species.find((s) => s.id === primaryId);
  const primaryUnit = primaryMeta?.unit ?? 'unit';
  const baseline = primaryArr[0] ?? 0;

  let idxMax = 0;
  for (let i = 1; i < primaryArr.length; i++) {
    if (primaryArr[i] > primaryArr[idxMax]) idxMax = i;
  }
  const cmax = primaryArr[idxMax] ?? 0;
  const tmaxMin = det.timeMin[idxMax] ?? 0;
  const peakDelta = cmax - baseline;
  const deltaCurve = primaryArr.map((v) => (baseline > 0 ? Math.max(0, v - baseline) : Math.max(0, v)));
  const auc = trapz(deltaCurve, det.timeMin);

  let peakRxn = 'N/A';
  let peakFlux = 0;
  for (const [rid, vals] of Object.entries(det.fluxSeries)) {
    for (const v of vals) {
      if (Math.abs(v) > peakFlux) {
        peakFlux = Math.abs(v);
        peakRxn = rid;
      }
    }
  }

  // Log-linear terminal half-life estimate
  let halfLifeEst: number | null = null;
  if (peakDelta > 1e-6 && idxMax < det.timeMin.length - 5) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = idxMax; i < det.timeMin.length; i++) {
      const yTail = primaryArr[i] - baseline;
      if (yTail > 0.15 * peakDelta && yTail < 0.92 * peakDelta) {
        xs.push(det.timeMin[i]);
        ys.push(Math.log(yTail));
      }
    }
    if (xs.length >= 4) {
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let num = 0;
      let den = 0;
      for (let i = 0; i < xs.length; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        den += (xs[i] - mx) * (xs[i] - mx);
      }
      const slope = den > 1e-12 ? num / den : 0;
      if (slope < -1e-5) {
        halfLifeEst = roundTo(-Math.log(2) / slope, 1);
      }
    }
  }

  // Benchmark fit (R² and RMSE)
  const bTime = meta.benchmark.time_min;
  const bVals = meta.benchmark.values;
  const pred = interp1d(bTime, det.timeMin, primaryArr);
  const bMean = bVals.reduce((a, b) => a + b, 0) / bVals.length;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < bVals.length; i++) {
    ssRes += Math.pow(bVals[i] - pred[i], 2);
    ssTot += Math.pow(bVals[i] - bMean, 2);
  }
  const valR2 = ssTot > 1e-9 ? roundTo(1 - ssRes / ssTot, 4) : 1.0;
  const valRmse = roundTo(Math.sqrt(ssRes / bVals.length), 3);

  const metrics: SummaryMetrics = {
    primary_species: primaryId,
    primary_unit: primaryUnit,
    baseline: roundTo(baseline, 3),
    cmax: roundTo(cmax, 3),
    tmax_min: roundTo(tmaxMin, 1),
    auc: roundTo(auc, 2),
    auc_unit: `${primaryUnit}·min`,
    final_value: roundTo(primaryArr[primaryArr.length - 1] ?? 0, 3),
    peak_delta: roundTo(peakDelta, 3),
    peak_flux_reaction: peakRxn,
    peak_flux_value: roundTo(peakFlux, 4),
    half_life_est_min: halfLifeEst,
    validation_r2: valR2,
    validation_rmse: valRmse,
  };

  // 4. Normalized ±5% local sensitivity scan
  const sensitivity: SensitivityItem[] = [];
  if (auc > 1e-12) {
    const delta = 0.05;
    for (const adj of meta.adjustable_parameters) {
      const p0 = baseParams[adj.id];
      if (!p0 || p0 <= 1e-12) continue;
      const aucPair: number[] = [];
      for (const mult of [1 - delta, 1 + delta]) {
        const pert = { ...baseParams, [adj.id]: p0 * mult };
        const sRun = integrateRk4(
          modelDef,
          pert,
          meta.dosing_species,
          req.dosing.dose_amount,
          req.dosing.regimen_type,
          req.dosing.dose_count,
          req.dosing.dose_interval_min,
          req.dosing.horizon_min,
          Math.min(80, req.dosing.num_points),
        );
        const curve = sRun.speciesSeries[primaryId];
        const b0 = curve[0] ?? 0;
        const dc = curve.map((v) => (b0 > 0 ? Math.max(0, v - b0) : Math.max(0, v)));
        aucPair.push(trapz(dc, sRun.timeMin));
      }
      const norm = ((aucPair[1] - aucPair[0]) / auc) / (2 * delta);
      const direction = norm > 0.02 ? 'increases' : norm < -0.02 ? 'decreases' : 'neutral';
      sensitivity.push({
        parameter_id: adj.id,
        label: adj.label,
        normalized_sensitivity: roundTo(norm, 4),
        direction,
      });
    }
    sensitivity.sort((a, b) => Math.abs(b.normalized_sensitivity) - Math.abs(a.normalized_sensitivity));
  }

  return {
    run_id: null,
    model_id: meta.id,
    model_name: meta.name,
    derived_physiology: derived,
    dosage_form_modifiers: formMods,
    dose_times_min: det.doseTimes,
    time_min: det.timeMin,
    species_series: det.speciesSeries,
    flux_series: det.fluxSeries,
    cohort_bands: cohortBands,
    sensitivity,
    metrics,
    benchmark_comparison: {
      label: meta.benchmark.label,
      citation: meta.benchmark.citation,
      species_id: meta.benchmark.species_id,
      unit: meta.benchmark.unit,
      time_min: bTime,
      observed: bVals,
      predicted: pred.map((v) => roundTo(v, 3)),
      r2: valR2,
      rmse: valRmse,
    },
    scope_notice:
      'In silico mechanistic screening and hypothesis generation only (computed client-side via RK4 ODE solver) — not clinical or medical advice.',
  };
}

export function generateBrowserScript(meta: ModelMetadata, req: SimulationRequest): string {
  const derived = computeDerivedPhysiology(req.physiology);
  const formMods = DOSAGE_FORM_MODIFIERS[req.dosing.dosage_form];
  const paramDict: Record<string, number> = {
    ka_mult: formMods.ka_multiplier,
    bioavail: formMods.bioavailability,
    plasma_vol_ratio: derived.plasma_volume_ratio,
    clearance_factor: derived.clearance_factor,
  };
  if (meta.id === '001_whey_protein_amino_acid') paramDict.anabolic_factor = derived.anabolic_factor;
  if (meta.id === '002_glucose_insulin_caloric') {
    paramDict.insulin_sens_factor = derived.insulin_sensitivity_factor;
    paramDict.bmr_ratio = derived.bmr_ratio;
  }
  for (const adj of meta.adjustable_parameters) {
    paramDict[adj.id] = adj.id in req.parameter_overrides ? req.parameter_overrides[adj.id] : adj.default;
  }
  return `"""
Reproducible COPASI (copasi-basico) simulation script
Generated by Metabolix Workbench — Shreya Bhat (https://shreyabhat.tech/metabolix-workbench/)
Model: ${meta.name} (${meta.id})
Scope: In silico mechanistic screening & hypothesis generation only (not clinical advice).
"""

import basico
import matplotlib.pyplot as plt

SBML_PATH = "${meta.id}/model.xml"
DOSING_SPECIES = "${meta.dosing_species}"
PRIMARY_SPECIES = "${meta.primary_species}"
DOSE_AMOUNT = ${req.dosing.dose_amount}  # ${meta.dose_unit}
HORIZON_MIN = ${req.dosing.horizon_min}
INTERVALS = ${req.dosing.num_points}

PARAMETERS = ${JSON.stringify(paramDict, null, 4)}

dm = basico.load_model(SBML_PATH)
try:
    for pid, val in PARAMETERS.items():
        basico.set_parameters(pid, initial_value=float(val), model=dm)
    basico.set_species(DOSING_SPECIES, initial_concentration=DOSE_AMOUNT, model=dm)
    df = basico.run_time_course(start_time=0.0, duration=HORIZON_MIN, intervals=INTERVALS, model=dm, use_sbml_id=True)
    df.to_csv("metabolix_${meta.id}_results.csv")
    if PRIMARY_SPECIES in df.columns:
        plt.figure(figsize=(9, 4.5))
        plt.plot(df.index, df[PRIMARY_SPECIES], color="#12543b", lw=2.2, label=PRIMARY_SPECIES)
        plt.xlabel("Time (min)")
        plt.ylabel(PRIMARY_SPECIES)
        plt.title("${meta.name} (${req.dosing.dosage_form}, ${req.dosing.dose_amount} ${meta.dose_unit})")
        plt.grid(alpha=0.25)
        plt.legend()
        plt.tight_layout()
        plt.savefig("metabolix_${meta.id}_plot.png", dpi=150)
finally:
    basico.remove_datamodel(dm)
`;
}

// Local browser workspace run history
const STORAGE_KEY = 'metabolix_browser_runs_v1';

interface StoredRun {
  meta: RunHistoryItem;
  response: SimulationResponse;
}

function readStoredRuns(): StoredRun[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredRun[]) : [];
  } catch {
    return [];
  }
}

export function saveBrowserRun(req: SimulationRequest, res: SimulationResponse): number {
  const existing = readStoredRuns();
  const nextId = existing.length > 0 ? Math.max(...existing.map((r) => r.meta.id)) + 1 : 1;
  const savedRes = { ...res, run_id: nextId };
  const entry: StoredRun = {
    meta: {
      id: nextId,
      model_id: res.model_id,
      model_name: res.model_name,
      dose_amount: req.dosing.dose_amount,
      dose_unit: res.metrics.primary_unit,
      dosage_form: req.dosing.dosage_form,
      regimen_type: req.dosing.regimen_type,
      dose_count: req.dosing.dose_count,
      horizon_min: req.dosing.horizon_min,
      primary_species: res.metrics.primary_species,
      cmax: res.metrics.cmax,
      tmax_min: res.metrics.tmax_min,
      auc: res.metrics.auc,
      validation_r2: res.metrics.validation_r2,
      created_at: new Date().toISOString(),
    },
    response: savedRes,
  };
  try {
    const trimmed = [entry, ...existing].slice(0, 25);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
  return nextId;
}

export function listBrowserRuns(): RunsResponse {
  const runs = readStoredRuns();
  let usedBytes = 0;
  try {
    usedBytes = new Blob([localStorage.getItem(STORAGE_KEY) ?? '']).size;
  } catch {
    usedBytes = 0;
  }
  return {
    storage_used_bytes: usedBytes,
    storage_quota_bytes: 5 * 1024 * 1024,
    runs: runs.map((r) => r.meta),
  };
}

export function getBrowserRun(runId: number): SimulationResponse {
  const found = readStoredRuns().find((r) => r.meta.id === runId);
  if (!found) throw new Error(`Run #${runId} not found in browser workspace.`);
  return found.response;
}

// Client-side SBML XML inspector using DOMParser for GitHub Pages static mode
export function inspectSbmlInBrowser(filename: string, xmlText: string, sizeBytes: number): CustomModelInfo {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseErr = doc.querySelector('parsererror');
  const sbmlErrors: string[] = [];
  if (parseErr) {
    sbmlErrors.push('Invalid XML syntax — please verify your .sbml/.xml file.');
  }

  const modelEl = doc.getElementsByTagName('model')[0];
  const modelName = modelEl?.getAttribute('name') || modelEl?.getAttribute('id') || filename;

  const compartments = Array.from(doc.getElementsByTagName('compartment')).map((c) => ({
    id: c.getAttribute('id') || 'comp',
    name: c.getAttribute('name') || c.getAttribute('id') || 'Compartment',
    size: Number(c.getAttribute('size') || '1'),
  }));

  const species = Array.from(doc.getElementsByTagName('species')).map((s) => ({
    id: s.getAttribute('id') || 'sp',
    name: s.getAttribute('name') || s.getAttribute('id') || 'Species',
    compartment: s.getAttribute('compartment') || '',
    initial_concentration: Number(s.getAttribute('initialConcentration') || s.getAttribute('initialAmount') || '0'),
    unit: s.getAttribute('substanceUnits') || '',
  }));

  const reactions = Array.from(doc.getElementsByTagName('reaction')).map((r) => ({
    id: r.getAttribute('id') || 'rxn',
    name: r.getAttribute('name') || r.getAttribute('id') || 'Reaction',
    scheme: r.getAttribute('id') || '',
    function: 'SBML KineticLaw',
  }));

  const parameters = Array.from(doc.getElementsByTagName('parameter'))
    .filter((p) => p.parentElement?.tagName === 'listOfParameters')
    .map((p) => ({
      id: p.getAttribute('id') || 'param',
      name: p.getAttribute('name') || p.getAttribute('id') || 'Parameter',
      initial_value: Number(p.getAttribute('value') || '0'),
    }));

  const id = `local_${Math.random().toString(36).slice(2, 10)}`;
  return {
    id,
    filename,
    model_name: modelName,
    file_format: filename.toLowerCase().endsWith('.cps') ? 'COPASI' : 'SBML',
    size_bytes: sizeBytes,
    is_valid: sbmlErrors.length === 0 && species.length > 0,
    species_count: species.length,
    reactions_count: reactions.length,
    parameters_count: parameters.length,
    validation: {
      is_valid: sbmlErrors.length === 0 && species.length > 0,
      file_format: filename.toLowerCase().endsWith('.cps') ? 'COPASI' : 'SBML',
      sbml_errors: sbmlErrors,
      sbml_warnings: [
        'Static GitHub Pages mode: XML structure parsed in-browser. Connect a live COPASI backend (run locally or via Docker) to execute arbitrary custom SBML/CPS ODEs.',
      ],
      unit_warnings: [],
      compartments,
      species,
      reactions,
      parameters,
    },
    created_at: new Date().toISOString(),
  };
}
