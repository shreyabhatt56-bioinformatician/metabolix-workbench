from __future__ import annotations

from pathlib import Path
from typing import Any

import basico
import libsbml

from app.schemas import ValidationSummary
from app.simulator import COPASI_LOCK


def inspect_and_validate_model(file_path: Path) -> tuple[str, ValidationSummary]:
    suffix = file_path.suffix.lower()
    if suffix in (".xml", ".sbml"):
        file_format = "SBML"
    elif suffix == ".cps":
        file_format = "COPASI"
    else:
        raise ValueError(f"Unsupported file format '{suffix}'. Upload .sbml, .xml, or .cps.")

    sbml_errors: list[str] = []
    sbml_warnings: list[str] = []
    unit_warnings: list[str] = []

    if file_format == "SBML":
        reader = libsbml.SBMLReader()
        doc = reader.readSBMLFromFile(str(file_path))
        if doc is None:
            raise ValueError("Unable to parse SBML XML document.")
        doc.checkConsistency()
        for i in range(doc.getNumErrors()):
            err = doc.getError(i)
            msg = f"[L{err.getLine()}] {err.getMessage().strip()}"
            if err.getCategory() == libsbml.LIBSBML_CAT_UNITS_CONSISTENCY:
                if len(unit_warnings) < 12:
                    unit_warnings.append(msg)
            elif err.getSeverity() >= libsbml.LIBSBML_SEV_ERROR:
                if len(sbml_errors) < 20:
                    sbml_errors.append(msg)
            else:
                if len(sbml_warnings) < 12:
                    sbml_warnings.append(msg)

    compartments: list[dict[str, Any]] = []
    species: list[dict[str, Any]] = []
    reactions: list[dict[str, Any]] = []
    parameters: list[dict[str, Any]] = []
    model_name = file_path.stem

    with COPASI_LOCK:
        dm = basico.load_model(str(file_path))
        if dm is None:
            raise ValueError("COPASI could not load this model file. Verify SBML/CPS syntax.")
        try:
            model_obj = dm.getModel()
            if model_obj is not None and model_obj.getObjectName():
                model_name = str(model_obj.getObjectName())

            comp_df = basico.get_compartments(model=dm)
            if comp_df is not None and not comp_df.empty:
                for cname, row in comp_df.iterrows():
                    compartments.append(
                        {
                            "id": str(row.get("sbml_id", "") or cname),
                            "name": str(cname),
                            "size": round(float(row.get("initial_size", 1.0)), 4),
                        }
                    )

            sp_df = basico.get_species(model=dm)
            if sp_df is not None and not sp_df.empty:
                for sname, row in sp_df.iterrows():
                    species.append(
                        {
                            "id": str(row.get("sbml_id", "") or sname),
                            "name": str(sname),
                            "compartment": str(row.get("compartment", "")),
                            "initial_concentration": round(float(row.get("initial_concentration", 0.0)), 5),
                            "unit": str(row.get("unit", "") or ""),
                        }
                    )

            rxn_df = basico.get_reactions(model=dm)
            if rxn_df is not None and not rxn_df.empty:
                for rname, row in rxn_df.iterrows():
                    reactions.append(
                        {
                            "id": str(row.get("sbml_id", "") or rname),
                            "name": str(rname),
                            "scheme": str(row.get("scheme", "")),
                            "function": str(row.get("function", "")),
                        }
                    )

            p_df = basico.get_parameters(model=dm)
            if p_df is not None and not p_df.empty:
                for pname, row in p_df.iterrows():
                    parameters.append(
                        {
                            "id": str(row.get("sbml_id", "") or pname),
                            "name": str(pname),
                            "initial_value": round(float(row.get("initial_value", 0.0)), 6),
                        }
                    )
        finally:
            basico.remove_datamodel(dm)

    is_valid = len(sbml_errors) == 0 and len(species) > 0
    return (
        model_name,
        ValidationSummary(
            is_valid=is_valid,
            file_format=file_format,
            sbml_errors=sbml_errors,
            sbml_warnings=sbml_warnings,
            unit_warnings=unit_warnings,
            compartments=compartments,
            species=species,
            reactions=reactions,
            parameters=parameters,
        ),
    )
