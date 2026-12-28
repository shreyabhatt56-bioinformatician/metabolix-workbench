from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import libsbml

from app.config import MODELS_DIR


def _create_base_doc(model_id: str, model_name: str) -> tuple[libsbml.SBMLDocument, libsbml.Model]:
    doc = libsbml.SBMLDocument(3, 1)
    model = doc.createModel()
    model.setId(model_id)
    model.setName(model_name)

    # Define 'minute' unit explicitly (required in SBML Level 3 Version 1)
    ud = model.createUnitDefinition()
    ud.setId("minute")
    u = ud.createUnit()
    u.setKind(libsbml.UNIT_KIND_SECOND)
    u.setExponent(1)
    u.setScale(0)
    u.setMultiplier(60.0)
    model.setTimeUnits("minute")
    return doc, model


def _add_compartment(model: libsbml.Model, cid: str, name: str, size: float = 1.0) -> None:
    comp = model.createCompartment()
    comp.setId(cid)
    comp.setName(name)
    comp.setSize(size)
    comp.setSpatialDimensions(3)
    comp.setConstant(True)


def _add_species(
    model: libsbml.Model,
    sid: str,
    name: str,
    compartment: str,
    initial_conc: float,
    boundary: bool = False,
) -> None:
    sp = model.createSpecies()
    sp.setId(sid)
    sp.setName(name)
    sp.setCompartment(compartment)
    sp.setInitialConcentration(initial_conc)
    sp.setHasOnlySubstanceUnits(False)
    sp.setBoundaryCondition(boundary)
    sp.setConstant(False)


def _add_param(model: libsbml.Model, pid: str, name: str, value: float, constant: bool = True) -> None:
    p = model.createParameter()
    p.setId(pid)
    p.setName(name)
    p.setValue(value)
    p.setConstant(constant)


def _add_reaction(
    model: libsbml.Model,
    rid: str,
    name: str,
    reactants: list[tuple[str, float]],
    products: list[tuple[str, float]],
    modifiers: list[str],
    formula: str,
) -> None:
    rxn = model.createReaction()
    rxn.setId(rid)
    rxn.setName(name)
    rxn.setReversible(False)
    rxn.setFast(False)

    for sid, stoich in reactants:
        sr = rxn.createReactant()
        sr.setSpecies(sid)
        sr.setStoichiometry(stoich)
        sr.setConstant(True)

    for sid, stoich in products:
        sp = rxn.createProduct()
        sp.setSpecies(sid)
        sp.setStoichiometry(stoich)
        sp.setConstant(True)

    for sid in modifiers:
        mod = rxn.createModifier()
        mod.setSpecies(sid)

    kl = rxn.createKineticLaw()
    math_ast = libsbml.parseL3Formula(formula)
    if math_ast is None:
        raise ValueError(f"Failed to parse SBML formula for {rid}: {formula}")
    kl.setMath(math_ast)


def _add_assignment_rule(model: libsbml.Model, variable_id: str, formula: str) -> None:
    rule = model.createAssignmentRule()
    rule.setVariable(variable_id)
    math_ast = libsbml.parseL3Formula(formula)
    if math_ast is None:
        raise ValueError(f"Failed to parse assignment rule for {variable_id}: {formula}")
    rule.setMath(math_ast)


def _validate_and_write(doc: libsbml.SBMLDocument, out_path: Path) -> None:
    # Structural/syntax consistency (skip strict unit-annotation checks since biological
    # hybrid units like g->umol/L are documented in metadata and checked separately)
    doc.setConsistencyChecks(libsbml.LIBSBML_CAT_UNITS_CONSISTENCY, False)
    doc.checkConsistency()
    errors = []
    for i in range(doc.getNumErrors()):
        err = doc.getError(i)
        if err.getSeverity() >= libsbml.LIBSBML_SEV_ERROR:
            errors.append(f"[L{err.getLine()}] {err.getMessage()}")
    if errors:
        raise ValueError(f"Invalid SBML generated for {out_path.name}:\n" + "\n".join(errors))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    libsbml.writeSBMLToFile(doc, str(out_path))


def build_whey_protein_model() -> tuple[Path, dict[str, Any]]:
    model_id = "001_whey_protein_amino_acid"
    model_dir = MODELS_DIR / model_id
    doc, m = _create_base_doc("whey_protein_aa_kinetics", "Postprandial Whey Protein & Amino-Acid Kinetics")

    _add_compartment(m, "gut", "Stomach & GI Lumen", 1.0)
    _add_compartment(m, "plasma", "Systemic Plasma Pool", 1.0)
    _add_compartment(m, "tissue", "Skeletal Muscle & Liver", 1.0)

    _add_species(m, "Gut_Protein", "Gastric Protein Load", "gut", 0.0)
    _add_species(m, "Intestine_AA", "Intestinal Free Amino Acids", "gut", 0.0)
    _add_species(m, "Plasma_EAA", "Plasma Essential Amino Acids", "plasma", 900.0)
    _add_species(m, "Plasma_Leucine", "Plasma Leucine", "plasma", 120.0)
    _add_species(m, "Muscle_Protein_Accretion", "Cumulative Muscle Protein Synthesis", "tissue", 0.0)
    _add_species(m, "Hepatic_Urea", "Cumulative Hepatic Urea Output", "tissue", 0.0)

    # Kinetic parameters (calibrated to 30 g whey protein liquid drink, Pennings et al. 2011)
    _add_param(m, "k_empt", "Gastric Emptying Rate (1/min)", 0.021)
    _add_param(m, "k_abs", "Intestinal AA Absorption Rate (1/min)", 0.029)
    _add_param(m, "G_leu", "Leucine Appearance Gain (umol/L per g)", 31.8)
    _add_param(m, "G_eaa", "EAA Appearance Gain (umol/L per g)", 142.0)
    _add_param(m, "k_clear_leu", "Leucine Disposal Rate (1/min)", 0.0225)
    _add_param(m, "k_clear_eaa", "EAA Disposal Rate (1/min)", 0.021)
    _add_param(m, "Leu_basal", "Basal Plasma Leucine (umol/L)", 120.0)
    _add_param(m, "EAA_basal", "Basal Plasma EAA (umol/L)", 900.0)
    _add_param(m, "Vmax_mps", "Max mTORC1 MPS Rate (g/min)", 0.088)
    _add_param(m, "Km_leu", "Half-Max Excess Leucine (umol/L)", 165.0)
    _add_param(m, "n_hill", "mTORC1 Hill Coefficient", 2.0)
    _add_param(m, "k_urea_conv", "Hepatic Oxidation Urea Factor", 0.00018)

    # Physiological & dosage-form scaling multipliers (1.0 at reference fasted 30y male emulsion)
    _add_param(m, "ka_mult", "Dosage Form Absorption Multiplier", 1.35)
    _add_param(m, "bioavail", "Bioavailability Fraction", 0.98)
    _add_param(m, "plasma_vol_ratio", "Plasma Volume Ratio", 1.0)
    _add_param(m, "clearance_factor", "Hepatic/Renal Clearance Factor", 1.0)
    _add_param(m, "anabolic_factor", "Anabolic/MPS Sensitivity Factor", 1.0)

    _add_reaction(
        m,
        "R1_gastric_emptying",
        "Gastric Emptying",
        [("Gut_Protein", 1.0)],
        [("Intestine_AA", 1.0)],
        [],
        "k_empt * ka_mult * Gut_Protein",
    )
    _add_reaction(
        m,
        "R2_aa_absorption",
        "Intestinal AA Clearance",
        [("Intestine_AA", 1.0)],
        [],
        [],
        "k_abs * ka_mult * Intestine_AA",
    )
    _add_reaction(
        m,
        "R2b_leucine_appearance",
        "Systemic Leucine Appearance",
        [],
        [("Plasma_Leucine", 1.0)],
        ["Intestine_AA"],
        "(bioavail * G_leu / plasma_vol_ratio) * k_abs * ka_mult * Intestine_AA",
    )
    _add_reaction(
        m,
        "R2c_eaa_appearance",
        "Systemic EAA Appearance",
        [],
        [("Plasma_EAA", 1.0)],
        ["Intestine_AA"],
        "(bioavail * G_eaa / plasma_vol_ratio) * k_abs * ka_mult * Intestine_AA",
    )
    _add_reaction(
        m,
        "R3_mps_mtorc1",
        "mTORC1 Muscle Protein Synthesis",
        [],
        [("Muscle_Protein_Accretion", 1.0)],
        ["Plasma_Leucine"],
        "Vmax_mps * anabolic_factor * (piecewise(Plasma_Leucine - Leu_basal, Plasma_Leucine > Leu_basal, 0)^n_hill) / (Km_leu^n_hill + piecewise(Plasma_Leucine - Leu_basal, Plasma_Leucine > Leu_basal, 0)^n_hill)",
    )
    _add_reaction(
        m,
        "R4a_leu_clearance",
        "Leucine Tissue Uptake & Oxidation",
        [("Plasma_Leucine", 1.0)],
        [],
        [],
        "k_clear_leu * clearance_factor * piecewise(Plasma_Leucine - Leu_basal, Plasma_Leucine > Leu_basal, 0)",
    )
    _add_reaction(
        m,
        "R4b_eaa_clearance",
        "EAA Tissue Uptake & Disposal",
        [("Plasma_EAA", 1.0)],
        [],
        [],
        "k_clear_eaa * clearance_factor * piecewise(Plasma_EAA - EAA_basal, Plasma_EAA > EAA_basal, 0)",
    )
    _add_reaction(
        m,
        "R4c_urea_production",
        "Hepatic Ureagenesis",
        [],
        [("Hepatic_Urea", 1.0)],
        ["Plasma_EAA"],
        "k_urea_conv * clearance_factor * piecewise(Plasma_EAA - EAA_basal, Plasma_EAA > EAA_basal, 0)",
    )

    xml_path = model_dir / "model.xml"
    _validate_and_write(doc, xml_path)

    metadata: dict[str, Any] = {
        "id": model_id,
        "name": "Postprandial Whey Protein & Amino-Acid Kinetics",
        "short_name": "Whey Protein / Leucine",
        "domain": "Precision Nutrition",
        "tagline": "Simulates gastric emptying, plasma leucine/EAA appearance, mTORC1 muscle protein synthesis, and hepatic ureagenesis across protein doses and forms.",
        "description": (
            "Two-layer nutritional systems biology model coupling dosage-form-dependent gastrointestinal transit "
            "(liquid drink, shake, solid meal, or slow-digesting matrix) to systemic essential amino acid and "
            "leucine appearance, Hill-type mTORC1 muscle protein accretion, and age-scaled hepatic oxidation."
        ),
        "biological_rationale": (
            "Whey protein is rapidly emptied from the stomach and absorbed in the small intestine, generating a sharp "
            "plasma leucine spike ('leucine trigger') that activates mTORC1 signaling in skeletal muscle. Advancing age "
            "blunts anabolic responsiveness ('anabolic resistance') and lowers hepatic/renal clearance, shifting "
            "amino acids toward oxidative disposal (ureagenesis)."
        ),
        "sbml_level": "L3V1",
        "dosing_species": "Gut_Protein",
        "dose_unit": "g protein",
        "default_dose": 30.0,
        "dose_min": 5.0,
        "dose_max": 80.0,
        "dose_step": 1.0,
        "default_horizon_min": 360.0,
        "default_dosage_form": "liquid_drink",
        "primary_species": "Plasma_Leucine",
        "secondary_species": "Muscle_Protein_Accretion",
        "species": [
            {"id": "Plasma_Leucine", "name": "Plasma Leucine", "compartment": "plasma", "unit": "µmol/L", "initial_value": 120.0, "role": "primary"},
            {"id": "Plasma_EAA", "name": "Plasma Essential AA", "compartment": "plasma", "unit": "µmol/L", "initial_value": 900.0, "role": "secondary"},
            {"id": "Muscle_Protein_Accretion", "name": "Muscle Protein Accretion", "compartment": "tissue", "unit": "g", "initial_value": 0.0, "role": "outcome"},
            {"id": "Hepatic_Urea", "name": "Hepatic Urea Output", "compartment": "tissue", "unit": "mmol", "initial_value": 0.0, "role": "clearance"},
            {"id": "Gut_Protein", "name": "Gastric Protein Load", "compartment": "gut", "unit": "g", "initial_value": 0.0, "role": "input"},
            {"id": "Intestine_AA", "name": "Intestinal Free AA", "compartment": "gut", "unit": "g", "initial_value": 0.0, "role": "transit"},
        ],
        "reactions": [
            {"id": "R1_gastric_emptying", "name": "Gastric Emptying", "equation": "Gut_Protein → Intestine_AA", "rate_law": "k_empt · ka_mult · [Gut_Protein]", "unit": "g/min"},
            {"id": "R2_aa_absorption", "name": "Intestinal AA Absorption", "equation": "Intestine_AA → ∅", "rate_law": "k_abs · ka_mult · [Intestine_AA]", "unit": "g/min"},
            {"id": "R2b_leucine_appearance", "name": "Systemic Leucine Appearance", "equation": "∅ → Plasma_Leucine", "rate_law": "(F · G_leu / V_p,r) · k_abs · ka_mult · [Intestine_AA]", "unit": "µmol/(L·min)"},
            {"id": "R2c_eaa_appearance", "name": "Systemic EAA Appearance", "equation": "∅ → Plasma_EAA", "rate_law": "(F · G_eaa / V_p,r) · k_abs · ka_mult · [Intestine_AA]", "unit": "µmol/(L·min)"},
            {"id": "R3_mps_mtorc1", "name": "mTORC1 Muscle Protein Synthesis", "equation": "∅ → Muscle_Protein_Accretion", "rate_law": "Vmax · α_anab · ΔLeu^n / (Km^n + ΔLeu^n)", "unit": "g/min"},
            {"id": "R4a_leu_clearance", "name": "Leucine Disposal", "equation": "Plasma_Leucine → ∅", "rate_law": "k_clear,leu · α_cl · ΔLeu", "unit": "µmol/(L·min)"},
            {"id": "R4b_eaa_clearance", "name": "EAA Disposal", "equation": "Plasma_EAA → ∅", "rate_law": "k_clear,eaa · α_cl · ΔEAA", "unit": "µmol/(L·min)"},
            {"id": "R4c_urea_production", "name": "Hepatic Ureagenesis", "equation": "∅ → Hepatic_Urea", "rate_law": "k_urea · α_cl · ΔEAA", "unit": "mmol/min"},
        ],
        "latex_equations": [
            r"\frac{d[\text{Gut}]}{dt} = -k_{\text{empt}} \cdot k_{a,\text{form}} \cdot [\text{Gut}]",
            r"\frac{d[\text{Leu}]}{dt} = \frac{F \cdot G_{\text{leu}}}{V_{p,\text{ratio}}} k_{\text{abs}} k_{a,\text{form}} [\text{Int}] - k_{\text{clear,leu}} \cdot \alpha_{\text{cl}} \cdot \Delta[\text{Leu}]",
            r"v_{\text{MPS}} = V_{\max,\text{MPS}} \cdot \alpha_{\text{anab}} \cdot \frac{(\Delta[\text{Leu}])^{n}}{K_m^{n} + (\Delta[\text{Leu}])^{n}}",
        ],
        "adjustable_parameters": [
            {"id": "k_empt", "label": "Gastric Emptying Rate (k_empt)", "default": 0.021, "cv": 0.16, "min": 0.005, "max": 0.06},
            {"id": "k_abs", "label": "Intestinal Absorption Rate (k_abs)", "default": 0.029, "cv": 0.14, "min": 0.008, "max": 0.08},
            {"id": "G_leu", "label": "Leucine Appearance Gain (G_leu)", "default": 31.8, "cv": 0.10, "min": 15.0, "max": 50.0},
            {"id": "k_clear_leu", "label": "Leucine Disposal Rate (k_clear_leu)", "default": 0.0225, "cv": 0.15, "min": 0.008, "max": 0.06},
            {"id": "Vmax_mps", "label": "Max mTORC1 MPS Rate (Vmax_mps)", "default": 0.088, "cv": 0.16, "min": 0.03, "max": 0.2},
            {"id": "Km_leu", "label": "mTORC1 Half-Max Leucine (Km_leu)", "default": 165.0, "cv": 0.15, "min": 80.0, "max": 320.0},
        ],
        "benchmark": {
            "label": "Published 30 g Whey Protein Cohort",
            "citation": "Pennings B et al. (2011), Am J Clin Nutr 93(5):997–1005 & Boirie Y et al. (1997), PNAS 94:14930–14935",
            "species_id": "Plasma_Leucine",
            "dose_amount": 30.0,
            "dosage_form": "liquid_drink",
            "time_min": [0, 15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360],
            "values": [120, 165, 290, 385, 415, 355, 280, 225, 185, 145, 128, 122],
            "unit": "µmol/L",
        },
        "citations": [
            "Boirie Y et al. (1997). Slow and fast dietary proteins differently modulate postprandial protein accretion. PNAS 94(26):14930–14935.",
            "Pennings B et al. (2011). Whey protein stimulates postprandial muscle protein accretion more effectively than casein and casein hydrolysate in older men. Am J Clin Nutr 93(5):997–1005.",
            "Mifflin MD et al. (1990). A new predictive equation for resting energy expenditure in healthy individuals. Am J Clin Nutr 51(2):241–247.",
        ],
    }
    return xml_path, metadata


def build_glucose_insulin_model() -> tuple[Path, dict[str, Any]]:
    model_id = "002_glucose_insulin_caloric"
    model_dir = MODELS_DIR / model_id
    doc, m = _create_base_doc("glucose_insulin_ogtt_minimal", "Oral Glucose–Insulin & Caloric Load Minimal Model")

    _add_compartment(m, "gut", "GI Tract", 1.0)
    _add_compartment(m, "plasma", "Plasma Compartment", 1.0)
    _add_compartment(m, "liver", "Hepatic Glycogen Pool", 1.0)

    _add_species(m, "Gut_Glucose", "Gastric Carbohydrate Load", "gut", 0.0)
    _add_species(m, "Intestine_Glucose", "Intestinal Glucose Pool", "gut", 0.0)
    _add_species(m, "Plasma_Glucose", "Plasma Glucose", "plasma", 90.0)
    _add_species(m, "Plasma_Insulin", "Plasma Insulin", "plasma", 8.0)
    _add_species(m, "Remote_Insulin_Action", "Remote Insulin Action (X)", "plasma", 0.0)
    _add_species(m, "Hepatic_Glycogen_Delta", "Cumulative Glycogen Storage", "liver", 0.0)

    # Calibrated against healthy adult 75 g OGTT (Dalla Man et al., IEEE TBME 2007)
    _add_param(m, "k_g_empt", "Gastric Emptying Rate (1/min)", 0.025)
    _add_param(m, "k_g_abs", "Intestinal Glucose Absorption (1/min)", 0.030)
    _add_param(m, "g_gain", "Glucose Appearance Gain (mg/dL per g)", 3.25)
    _add_param(m, "G_basal", "Basal Plasma Glucose (mg/dL)", 90.0)
    _add_param(m, "I_basal", "Basal Plasma Insulin (uU/mL)", 8.0)
    _add_param(m, "k_sec", "Beta-Cell Insulin Secretion Gain", 0.048)
    _add_param(m, "k_i_clear", "Hepatic/Renal Insulin Clearance (1/min)", 0.048)
    _add_param(m, "p1", "Glucose Effectiveness (1/min)", 0.015)
    _add_param(m, "p2", "Remote Insulin Action Rate (1/min)", 0.032)
    _add_param(m, "S_I", "Reference Insulin Sensitivity", 0.00095)
    _add_param(m, "k_glyc", "Glycogen Partitioning Factor", 0.35)

    _add_param(m, "ka_mult", "Dosage Form Absorption Multiplier", 1.35)
    _add_param(m, "bioavail", "Bioavailability Fraction", 0.98)
    _add_param(m, "plasma_vol_ratio", "Plasma Volume Ratio", 1.0)
    _add_param(m, "clearance_factor", "Hepatic/Renal Clearance Factor", 1.0)
    _add_param(m, "insulin_sens_factor", "Insulin Sensitivity Factor", 1.0)
    _add_param(m, "bmr_ratio", "BMR Metabolic Ratio", 1.0)

    _add_reaction(
        m,
        "R1_gastric_emptying",
        "Gastric Carbohydrate Emptying",
        [("Gut_Glucose", 1.0)],
        [("Intestine_Glucose", 1.0)],
        [],
        "k_g_empt * ka_mult * Gut_Glucose",
    )
    _add_reaction(
        m,
        "R2_gi_absorption",
        "Intestinal Glucose Transit",
        [("Intestine_Glucose", 1.0)],
        [],
        [],
        "k_g_abs * ka_mult * Intestine_Glucose",
    )
    _add_reaction(
        m,
        "R2b_glucose_appearance",
        "Systemic Glucose Appearance",
        [],
        [("Plasma_Glucose", 1.0)],
        ["Intestine_Glucose"],
        "(bioavail * g_gain / plasma_vol_ratio) * k_g_abs * ka_mult * Intestine_Glucose",
    )
    _add_reaction(
        m,
        "R3_insulin_secretion",
        "Pancreatic Insulin Secretion",
        [],
        [("Plasma_Insulin", 1.0)],
        ["Plasma_Glucose"],
        "k_sec * piecewise(Plasma_Glucose - G_basal, Plasma_Glucose > G_basal, 0)",
    )
    _add_reaction(
        m,
        "R4_insulin_clearance",
        "Insulin Clearance",
        [("Plasma_Insulin", 1.0)],
        [],
        [],
        "k_i_clear * clearance_factor * piecewise(Plasma_Insulin - I_basal, Plasma_Insulin > I_basal, 0)",
    )
    _add_reaction(
        m,
        "R5_remote_action_rise",
        "Insulin Signaling Activation",
        [],
        [("Remote_Insulin_Action", 1.0)],
        ["Plasma_Insulin"],
        "p2 * S_I * insulin_sens_factor * piecewise(Plasma_Insulin - I_basal, Plasma_Insulin > I_basal, 0)",
    )
    _add_reaction(
        m,
        "R6_remote_action_decay",
        "Insulin Signaling Decay",
        [("Remote_Insulin_Action", 1.0)],
        [],
        [],
        "p2 * Remote_Insulin_Action",
    )
    _add_reaction(
        m,
        "R7_glucose_disposal",
        "Insulin-Mediated Glucose Uptake",
        [("Plasma_Glucose", 1.0)],
        [],
        ["Remote_Insulin_Action"],
        "(p1 * bmr_ratio + Remote_Insulin_Action) * (Plasma_Glucose - G_basal)",
    )
    _add_reaction(
        m,
        "R8_glycogen_storage",
        "Net Hepatic Glycogen Storage",
        [],
        [("Hepatic_Glycogen_Delta", 1.0)],
        ["Plasma_Glucose", "Remote_Insulin_Action"],
        "k_glyc * (p1 * bmr_ratio + Remote_Insulin_Action) * piecewise(Plasma_Glucose - G_basal, Plasma_Glucose > G_basal, 0)",
    )

    xml_path = model_dir / "model.xml"
    _validate_and_write(doc, xml_path)

    metadata: dict[str, Any] = {
        "id": model_id,
        "name": "Oral Glucose–Insulin & Caloric Load Minimal Model",
        "short_name": "Glucose–Insulin (OGTT)",
        "domain": "Metabolic Modeling",
        "tagline": "Bergman-inspired minimal oral glucose–insulin model capturing glycemic excursion, beta-cell secretion, insulin sensitivity, and glycogen storage.",
        "description": (
            "Integrates two-compartment gastrointestinal carbohydrate absorption with a classic Bergman minimal "
            "glucose–insulin regulatory loop. User age, BMI, activity level, and fasting state dynamically scale "
            "insulin sensitivity, resting metabolic glucose effectiveness, and plasma volume."
        ),
        "biological_rationale": (
            "Ingested carbohydrates raise plasma glucose, triggering pancreatic beta-cell insulin secretion. "
            "Delayed remote insulin action (X) activates GLUT4-mediated muscle/adipose uptake and hepatic glycogen "
            "synthesis. Solid meals slow gastric emptying and flatten the glycemic spike relative to liquid solutions."
        ),
        "sbml_level": "L3V1",
        "dosing_species": "Gut_Glucose",
        "dose_unit": "g carbohydrate",
        "default_dose": 75.0,
        "dose_min": 10.0,
        "dose_max": 150.0,
        "dose_step": 5.0,
        "default_horizon_min": 240.0,
        "default_dosage_form": "liquid_drink",
        "primary_species": "Plasma_Glucose",
        "secondary_species": "Plasma_Insulin",
        "species": [
            {"id": "Plasma_Glucose", "name": "Plasma Glucose", "compartment": "plasma", "unit": "mg/dL", "initial_value": 90.0, "role": "primary"},
            {"id": "Plasma_Insulin", "name": "Plasma Insulin", "compartment": "plasma", "unit": "µU/mL", "initial_value": 8.0, "role": "secondary"},
            {"id": "Hepatic_Glycogen_Delta", "name": "Cumulative Glycogen", "compartment": "liver", "unit": "g eq.", "initial_value": 0.0, "role": "outcome"},
            {"id": "Remote_Insulin_Action", "name": "Remote Insulin Action", "compartment": "plasma", "unit": "1/min", "initial_value": 0.0, "role": "signaling"},
            {"id": "Gut_Glucose", "name": "Gastric Carbs", "compartment": "gut", "unit": "g", "initial_value": 0.0, "role": "input"},
            {"id": "Intestine_Glucose", "name": "Intestinal Glucose", "compartment": "gut", "unit": "g", "initial_value": 0.0, "role": "transit"},
        ],
        "reactions": [
            {"id": "R1_gastric_emptying", "name": "Gastric Emptying", "equation": "Gut_Glucose → Intestine_Glucose", "rate_law": "k_g,empt · ka_mult · [Gut]", "unit": "g/min"},
            {"id": "R2_gi_absorption", "name": "Intestinal Transit", "equation": "Intestine_Glucose → ∅", "rate_law": "k_g,abs · ka_mult · [Int]", "unit": "g/min"},
            {"id": "R2b_glucose_appearance", "name": "Glucose Appearance", "equation": "∅ → Plasma_Glucose", "rate_law": "(F · g_gain / V_p,r) · k_g,abs · ka_mult · [Int]", "unit": "mg/(dL·min)"},
            {"id": "R3_insulin_secretion", "name": "Beta-Cell Insulin Secretion", "equation": "∅ → Plasma_Insulin", "rate_law": "k_sec · ΔG", "unit": "µU/(mL·min)"},
            {"id": "R4_insulin_clearance", "name": "Insulin Clearance", "equation": "Plasma_Insulin → ∅", "rate_law": "k_i,clear · α_cl · ΔI", "unit": "µU/(mL·min)"},
            {"id": "R5_remote_action_rise", "name": "Insulin Signaling Rise", "equation": "∅ → Remote_Insulin_Action", "rate_law": "p2 · S_I · α_ins · ΔI", "unit": "1/min²"},
            {"id": "R6_remote_action_decay", "name": "Insulin Signaling Decay", "equation": "Remote_Insulin_Action → ∅", "rate_law": "p2 · X", "unit": "1/min²"},
            {"id": "R7_glucose_disposal", "name": "Glucose Disposal", "equation": "Plasma_Glucose → ∅", "rate_law": "(p1 · BMR_r + X) · (G - G_b)", "unit": "mg/(dL·min)"},
            {"id": "R8_glycogen_storage", "name": "Hepatic Glycogen Storage", "equation": "∅ → Hepatic_Glycogen_Delta", "rate_law": "k_glyc · (p1 · BMR_r + X) · ΔG", "unit": "g/min"},
        ],
        "latex_equations": [
            r"\frac{dG}{dt} = R_a(t, \text{form}, V_p) - (p_1 \cdot \text{BMR}_r + X)\,(G - G_b)",
            r"\frac{dI}{dt} = k_{\text{sec}}\max(G - G_b, 0) - k_{i,\text{clear}}\alpha_{\text{cl}}\max(I - I_b, 0)",
            r"\frac{dX}{dt} = p_2 \left[S_I \cdot \alpha_{\text{ins}}\max(I - I_b, 0) - X\right]",
        ],
        "adjustable_parameters": [
            {"id": "k_g_empt", "label": "Gastric Emptying Rate (k_g_empt)", "default": 0.025, "cv": 0.16, "min": 0.008, "max": 0.06},
            {"id": "k_g_abs", "label": "Glucose Absorption Rate (k_g_abs)", "default": 0.030, "cv": 0.14, "min": 0.01, "max": 0.08},
            {"id": "k_sec", "label": "Insulin Secretion Gain (k_sec)", "default": 0.048, "cv": 0.18, "min": 0.015, "max": 0.12},
            {"id": "p1", "label": "Glucose Effectiveness (p1)", "default": 0.015, "cv": 0.15, "min": 0.005, "max": 0.04},
            {"id": "S_I", "label": "Insulin Sensitivity (S_I)", "default": 0.00095, "cv": 0.20, "min": 0.0002, "max": 0.003},
            {"id": "k_i_clear", "label": "Insulin Clearance (k_i_clear)", "default": 0.048, "cv": 0.14, "min": 0.02, "max": 0.10},
        ],
        "benchmark": {
            "label": "Healthy Adult 75 g OGTT Benchmark",
            "citation": "Dalla Man C, Rizza RA, Cobelli C (2007), IEEE Trans Biomed Eng 54(10):1740–1749",
            "species_id": "Plasma_Glucose",
            "dose_amount": 75.0,
            "dosage_form": "liquid_drink",
            "time_min": [0, 15, 30, 45, 60, 90, 120, 150, 180, 240],
            "values": [90, 118, 148, 156, 150, 128, 110, 98, 92, 89],
            "unit": "mg/dL",
        },
        "citations": [
            "Bergman RN, Ider YZ, Bowden CR, Cobelli C (1979). Quantitative estimation of insulin sensitivity. Am J Physiol 236(6):E667–E677.",
            "Dalla Man C, Rizza RA, Cobelli C (2007). Meal simulation model of the glucose-insulin system. IEEE Trans Biomed Eng 54(10):1740–1749.",
            "DeFronzo RA & Tripathy D (2009). Skeletal muscle insulin resistance is the primary defect in type 2 diabetes. Diabetes Care 32(S2):S157–S163.",
        ],
    }
    return xml_path, metadata


def build_caffeine_pkpd_model() -> tuple[Path, dict[str, Any]]:
    model_id = "003_caffeine_cyp1a2_pkpd"
    model_dir = MODELS_DIR / model_id
    doc, m = _create_base_doc("caffeine_cyp1a2_pkpd", "Bioactive Caffeine CYP1A2 PK–PD & A2A Occupancy")

    _add_compartment(m, "gut", "GI Tract", 1.0)
    _add_compartment(m, "plasma", "Central Plasma/Vd Pool", 1.0)
    _add_compartment(m, "renal", "Renal Excretion", 1.0)
    _add_compartment(m, "brain", "CNS Adenosine A2A Receptor", 1.0)

    _add_species(m, "Gut_Caffeine", "Oral Caffeine Dose", "gut", 0.0)
    _add_species(m, "Plasma_Caffeine", "Plasma Caffeine", "plasma", 0.0)
    _add_species(m, "Plasma_Paraxanthine", "Plasma Paraxanthine", "plasma", 0.0)
    _add_species(m, "Renal_Excreted", "Cumulative Renal Excretion", "renal", 0.0)
    _add_species(m, "A2A_Receptor_Occupancy", "CNS A2A Occupancy", "brain", 0.0)

    # Calibrated to 200 mg oral caffeine healthy adult PK (Blanchard & Sawers, 1983)
    _add_param(m, "k_abs_caf", "Caffeine GI Absorption Rate (1/min)", 0.044)
    _add_param(m, "Vd_caf", "Apparent Volume of Distribution (L)", 38.5)
    _add_param(m, "k_cyp1a2", "Hepatic CYP1A2 Metabolism (1/min)", 0.0029)
    _add_param(m, "k_px_clear", "Paraxanthine Clearance (1/min)", 0.0038)
    _add_param(m, "EC50_A2A", "Adenosine A2A EC50 (mg/L)", 2.0)

    _add_param(m, "ka_mult", "Dosage Form Absorption Multiplier", 1.35)
    _add_param(m, "bioavail", "Bioavailability Fraction", 0.98)
    _add_param(m, "plasma_vol_ratio", "Plasma Volume Ratio", 1.0)
    _add_param(m, "clearance_factor", "Hepatic/Renal Clearance Factor", 1.0)

    _add_reaction(
        m,
        "R1_gi_absorption",
        "GI Caffeine Absorption",
        [("Gut_Caffeine", 1.0)],
        [],
        [],
        "k_abs_caf * ka_mult * Gut_Caffeine",
    )
    _add_reaction(
        m,
        "R2_plasma_appearance",
        "Systemic Caffeine Appearance",
        [],
        [("Plasma_Caffeine", 1.0)],
        ["Gut_Caffeine"],
        "(bioavail / (Vd_caf * plasma_vol_ratio)) * k_abs_caf * ka_mult * Gut_Caffeine",
    )
    _add_reaction(
        m,
        "R3_cyp1a2_metabolism",
        "CYP1A2 N3-Demethylation",
        [("Plasma_Caffeine", 1.0)],
        [("Plasma_Paraxanthine", 0.82)],
        [],
        "k_cyp1a2 * clearance_factor * Plasma_Caffeine",
    )
    _add_reaction(
        m,
        "R4_paraxanthine_clearance",
        "Paraxanthine Clearance",
        [("Plasma_Paraxanthine", 1.0)],
        [],
        [],
        "k_px_clear * clearance_factor * Plasma_Paraxanthine",
    )
    _add_reaction(
        m,
        "R5_renal_excretion",
        "Cumulative Renal Excretion",
        [],
        [("Renal_Excreted", 1.0)],
        ["Plasma_Caffeine", "Plasma_Paraxanthine"],
        "Vd_caf * plasma_vol_ratio * (0.18 * k_cyp1a2 * clearance_factor * Plasma_Caffeine + k_px_clear * clearance_factor * Plasma_Paraxanthine)",
    )
    _add_assignment_rule(
        m,
        "A2A_Receptor_Occupancy",
        "100 * piecewise(Plasma_Caffeine, Plasma_Caffeine > 0, 0) / (EC50_A2A + piecewise(Plasma_Caffeine, Plasma_Caffeine > 0, 0))",
    )

    xml_path = model_dir / "model.xml"
    _validate_and_write(doc, xml_path)

    metadata: dict[str, Any] = {
        "id": model_id,
        "name": "Bioactive Caffeine CYP1A2 PK–PD & A2A Occupancy",
        "short_name": "Caffeine CYP1A2 PK–PD",
        "domain": "Bioactive PK–PD",
        "tagline": "Couples oral caffeine absorption and hepatic CYP1A2 metabolism into paraxanthine with CNS adenosine A2A receptor occupancy dynamics.",
        "description": (
            "One-compartment oral pharmacokinetic model with hepatic CYP1A2 biotransformation to active metabolite "
            "paraxanthine (82% fractional conversion) and a pharmacodynamic Hill binding rule predicting CNS "
            "adenosine A2A receptor antagonism. Supports repeated dosing schedules to visualize accumulation."
        ),
        "biological_rationale": (
            "Caffeine is rapidly absorbed and cleared primarily via hepatic CYP1A2 to paraxanthine (t½ ≈ 4–5 h in "
            "healthy adults). Age-related hepatic perfusion decline slows CYP1A2 clearance, prolonging evening "
            "adenosine A2A receptor occupancy and altering wakefulness windows under repeated doses."
        ),
        "sbml_level": "L3V1",
        "dosing_species": "Gut_Caffeine",
        "dose_unit": "mg caffeine",
        "default_dose": 200.0,
        "dose_min": 25.0,
        "dose_max": 600.0,
        "dose_step": 10.0,
        "default_horizon_min": 720.0,
        "default_dosage_form": "liquid_drink",
        "primary_species": "Plasma_Caffeine",
        "secondary_species": "A2A_Receptor_Occupancy",
        "species": [
            {"id": "Plasma_Caffeine", "name": "Plasma Caffeine", "compartment": "plasma", "unit": "mg/L", "initial_value": 0.0, "role": "primary"},
            {"id": "A2A_Receptor_Occupancy", "name": "CNS A2A Occupancy", "compartment": "brain", "unit": "%", "initial_value": 0.0, "role": "pd"},
            {"id": "Plasma_Paraxanthine", "name": "Plasma Paraxanthine", "compartment": "plasma", "unit": "mg/L", "initial_value": 0.0, "role": "metabolite"},
            {"id": "Renal_Excreted", "name": "Renal Excretion", "compartment": "renal", "unit": "mg eq.", "initial_value": 0.0, "role": "clearance"},
            {"id": "Gut_Caffeine", "name": "Oral Caffeine Load", "compartment": "gut", "unit": "mg", "initial_value": 0.0, "role": "input"},
        ],
        "reactions": [
            {"id": "R1_gi_absorption", "name": "GI Absorption", "equation": "Gut_Caffeine → ∅", "rate_law": "k_abs,caf · ka_mult · [Gut]", "unit": "mg/min"},
            {"id": "R2_plasma_appearance", "name": "Systemic Appearance", "equation": "∅ → Plasma_Caffeine", "rate_law": "(F / (Vd · V_p,r)) · k_abs,caf · ka_mult · [Gut]", "unit": "mg/(L·min)"},
            {"id": "R3_cyp1a2_metabolism", "name": "CYP1A2 N3-Demethylation", "equation": "Plasma_Caffeine → 0.82 Paraxanthine", "rate_law": "k_cyp1a2 · α_cl · [Caf]", "unit": "mg/(L·min)"},
            {"id": "R4_paraxanthine_clearance", "name": "Paraxanthine Clearance", "equation": "Plasma_Paraxanthine → ∅", "rate_law": "k_px · α_cl · [PX]", "unit": "mg/(L·min)"},
            {"id": "R5_renal_excretion", "name": "Renal Excretion", "equation": "∅ → Renal_Excreted", "rate_law": "Vd · V_p,r · α_cl · (0.18 k_cyp [Caf] + k_px [PX])", "unit": "mg/min"},
        ],
        "latex_equations": [
            r"\frac{d[\text{Caf}]}{dt} = \frac{F}{V_d \cdot V_{p,\text{ratio}}} k_{\text{abs}} k_{a,\text{form}} [\text{Gut}] - k_{\text{CYP1A2}} \cdot \alpha_{\text{cl}} \cdot [\text{Caf}]",
            r"\frac{d[\text{PX}]}{dt} = 0.82\,k_{\text{CYP1A2}} \alpha_{\text{cl}} [\text{Caf}] - k_{\text{px}} \alpha_{\text{cl}} [\text{PX}]",
            r"\text{Occ}_{A_{2A}}(t) = 100 \cdot \frac{[\text{Caf}](t)}{EC_{50} + [\text{Caf}](t)}",
        ],
        "adjustable_parameters": [
            {"id": "k_abs_caf", "label": "Absorption Rate (k_abs_caf)", "default": 0.044, "cv": 0.16, "min": 0.01, "max": 0.12},
            {"id": "Vd_caf", "label": "Volume of Distribution (Vd_caf, L)", "default": 38.5, "cv": 0.12, "min": 20.0, "max": 70.0},
            {"id": "k_cyp1a2", "label": "CYP1A2 Clearance Rate (k_cyp1a2)", "default": 0.0029, "cv": 0.22, "min": 0.0008, "max": 0.008},
            {"id": "k_px_clear", "label": "Paraxanthine Clearance (k_px_clear)", "default": 0.0038, "cv": 0.18, "min": 0.001, "max": 0.01},
            {"id": "EC50_A2A", "label": "A2A Receptor EC50 (mg/L)", "default": 2.0, "cv": 0.15, "min": 0.5, "max": 6.0},
        ],
        "benchmark": {
            "label": "Healthy Adult 200 mg Oral Caffeine PK",
            "citation": "Blanchard J & Sawers SJA (1983), Eur J Clin Pharmacol 24(1):93–98",
            "species_id": "Plasma_Caffeine",
            "dose_amount": 200.0,
            "dosage_form": "liquid_drink",
            "time_min": [0, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 600, 720],
            "values": [0.0, 2.2, 4.1, 4.7, 4.6, 4.2, 3.8, 3.1, 2.5, 1.7, 1.15, 0.78, 0.52],
            "unit": "mg/L",
        },
        "citations": [
            "Blanchard J & Sawers SJA (1983). The absolute bioavailability of caffeine in man. Eur J Clin Pharmacol 24(1):93–98.",
            "Fredholm BB, Bättig K, Holmén J, Nehlig A, Zvartau EE (1999). Actions of caffeine in the brain with special reference to factors that contribute to its widespread use. Pharmacol Rev 51(1):83–133.",
            "Cockcroft DW & Gault MH (1976). Prediction of creatinine clearance from serum creatinine. Nephron 16(1):31–41.",
        ],
    }
    return xml_path, metadata


def build_all_models() -> list[dict[str, Any]]:
    builders = [
        build_whey_protein_model,
        build_glucose_insulin_model,
        build_caffeine_pkpd_model,
    ]
    all_meta = []
    for builder in builders:
        xml_path, meta = builder()
        meta_path = xml_path.parent / "metadata.json"
        meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
        all_meta.append(meta)
    return all_meta
