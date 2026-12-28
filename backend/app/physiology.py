from __future__ import annotations

from app.schemas import DerivedPhysiology, DosageForm, PhysiologyProfile

# Reference healthy adult (30 yr, male, 70 kg, 175 cm, moderate, fasted)
REF_WEIGHT_KG = 70.0
REF_HEIGHT_CM = 175.0
REF_AGE = 30
REF_BMR_KCAL = 10 * REF_WEIGHT_KG + 6.25 * REF_HEIGHT_CM - 5 * REF_AGE + 5  # 1648.75 kcal/day
REF_LBM_KG = 0.407 * REF_WEIGHT_KG + 0.267 * REF_HEIGHT_CM - 19.2  # 56.015 kg
REF_BLOOD_VOL_L = 0.3669 * ((REF_HEIGHT_CM / 100.0) ** 3) + 0.03219 * REF_WEIGHT_KG + 0.6041
REF_PLASMA_VOL_L = 0.55 * REF_BLOOD_VOL_L  # ~2.65 L

DOSAGE_FORM_MODIFIERS: dict[DosageForm, dict[str, float | str]] = {
    "liquid_drink": {
        "label": "Liquid Drink / Solution",
        "ka_multiplier": 1.35,
        "bioavailability": 0.98,
        "description": "Fast gastric emptying; minimal disintegration delay (e.g. whey shake in water, OGTT solution, coffee).",
    },
    "emulsion_shake": {
        "label": "Emulsion / Viscous Shake",
        "ka_multiplier": 1.00,
        "bioavailability": 0.95,
        "description": "Moderate lipid/viscosity matrix slowing gastric emptying relative to clear aqueous solution.",
    },
    "capsule_tablet": {
        "label": "Capsule / Immediate Tablet",
        "ka_multiplier": 0.70,
        "bioavailability": 0.90,
        "description": "Includes disintegration and dissolution lag before mucosal absorption.",
    },
    "solid_meal": {
        "label": "Solid Whole-Food Meal",
        "ka_multiplier": 0.45,
        "bioavailability": 0.88,
        "description": "Mechanical digestion and food-matrix entrapment yield blunted, prolonged systemic appearance.",
    },
    "sustained_release": {
        "label": "Sustained / Extended Release",
        "ka_multiplier": 0.25,
        "bioavailability": 0.85,
        "description": "Engineered depot or slow-digesting matrix (e.g. casein gel / ER formulation) for flattened exposure.",
    },
}

PHYSIOLOGY_CITATIONS: dict[str, str] = {
    "bmr": "Mifflin MD et al. (1990), Am J Clin Nutr 51(2):241–247 — Resting Energy Expenditure.",
    "lbm": "Boer P (1984), Am J Physiol 247(4):F632–F636 — Lean Body Mass Estimation.",
    "plasma_volume": "Nadler SB, Hidalgo JH, Bloch T (1962), Surgery 51(2):224–232 — Blood & Plasma Volume (Hct 0.45).",
    "clearance": "Cockcroft DW & Gault MH (1976), Nephron 16(1):31–41 — Age-dependent renal/hepatic perfusion decline (~0.7%/yr >30y).",
    "sensitivity": "DeFronzo RA & Tripathy D (2009), Diabetes Care 32(S2):S157–S163 — Activity, adiposity, and age modulation of insulin sensitivity.",
}


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def compute_derived_physiology(profile: PhysiologyProfile) -> DerivedPhysiology:
    height_m = profile.height_cm / 100.0
    bmi = profile.weight_kg / (height_m**2)

    # Mifflin-St Jeor (1990)
    sex_offset = 5.0 if profile.sex == "male" else -161.0
    bmr = 10.0 * profile.weight_kg + 6.25 * profile.height_cm - 5.0 * profile.age + sex_offset
    bmr_ratio = clamp(bmr / REF_BMR_KCAL, 0.65, 1.55)

    # Boer (1984)
    if profile.sex == "male":
        lbm = 0.407 * profile.weight_kg + 0.267 * profile.height_cm - 19.2
    else:
        lbm = 0.252 * profile.weight_kg + 0.473 * profile.height_cm - 48.3
    lbm = max(25.0, lbm)
    lbm_ratio = clamp(lbm / REF_LBM_KG, 0.55, 1.65)

    # Nadler (1962) blood volume -> plasma volume (assuming hematocrit = 0.45)
    if profile.sex == "male":
        blood_vol = 0.3669 * (height_m**3) + 0.03219 * profile.weight_kg + 0.6041
    else:
        blood_vol = 0.3561 * (height_m**3) + 0.03308 * profile.weight_kg + 0.1833
    plasma_vol = clamp(0.55 * blood_vol, 2.0, 5.5)
    plasma_vol_ratio = clamp(plasma_vol / REF_PLASMA_VOL_L, 0.72, 1.75)

    # Activity multipliers
    activity_insulin = {"sedentary": 0.82, "moderate": 1.00, "athletic": 1.25}[profile.activity_level]
    activity_clearance = {"sedentary": 0.94, "moderate": 1.00, "athletic": 1.08}[profile.activity_level]
    fasting_insulin = 1.00 if profile.fasting_state == "fasted" else 0.88

    # Age-related hepatic/renal clearance decline (~0.7%/yr after age 30)
    age_over_30 = max(0, profile.age - 30)
    age_clearance = 1.0 - 0.007 * age_over_30
    weight_clearance = (profile.weight_kg / REF_WEIGHT_KG) ** 0.25
    clearance_factor = clamp(age_clearance * activity_clearance * weight_clearance, 0.45, 1.15)

    # Insulin / anabolic sensitivity modulation (adiposity + age + activity + fasting)
    bmi_penalty = 1.0 - 0.022 * max(0.0, bmi - 25.0)
    age_sens_penalty = 1.0 - 0.004 * max(0, profile.age - 40)
    insulin_sensitivity = clamp(
        activity_insulin * fasting_insulin * bmi_penalty * age_sens_penalty, 0.40, 1.45
    )

    # Anabolic resistance with advancing age (muscle protein synthesis responsiveness)
    anabolic_age = 1.0 - 0.006 * max(0, profile.age - 40)
    anabolic_activity = {"sedentary": 0.85, "moderate": 1.00, "athletic": 1.22}[profile.activity_level]
    anabolic_factor = clamp(anabolic_age * anabolic_activity * lbm_ratio, 0.45, 1.55)

    return DerivedPhysiology(
        bmi=round(bmi, 2),
        bmr_kcal_day=round(bmr, 1),
        bmr_ratio=round(bmr_ratio, 3),
        lean_body_mass_kg=round(lbm, 2),
        lbm_ratio=round(lbm_ratio, 3),
        plasma_volume_L=round(plasma_vol, 3),
        plasma_volume_ratio=round(plasma_vol_ratio, 3),
        clearance_factor=round(clearance_factor, 3),
        insulin_sensitivity_factor=round(insulin_sensitivity, 3),
        anabolic_factor=round(anabolic_factor, 3),
        citations=PHYSIOLOGY_CITATIONS,
    )


def get_dosage_form_modifiers(form: DosageForm) -> dict[str, float | str]:
    return DOSAGE_FORM_MODIFIERS[form]
