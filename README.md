# Metabolix Workbench

An interactive **SBML & COPASI** human metabolic, nutritional, and PK–PD *in silico* validation workbench built with **FastAPI**, **copasi-basico**, **python-libsbml**, **React + Vite**, **Plotly.js**, and **KaTeX**.

> **Scientific Scope Notice:** Metabolix Workbench is designed for *in silico* mechanistic screening, formulation exploration, education, and hypothesis generation only. It is **not** a clinical diagnostic tool and does not provide medical advice.

---

## Key Features

- **Zero-Wait Precomputed Previews:** Explore calibrated human metabolic and PK–PD time-courses, virtual cohort confidence bands, reaction fluxes, and LaTeX ODE equations instantly before running custom simulations.
- **Two-Layer Dosage-Form + SBML Kinetics:** Couples food-matrix / formulation absorption kinetics (`liquid_drink`, `emulsion_shake`, `capsule_tablet`, `solid_meal`, `sustained_release`) with dynamic **COPASI** ODE models — supporting both single bolus and repeated dosing schedules.
- **Literature-Cited Human Physiological Scaling:** Dynamically adjusts model parameters using established equations:
  - **BMR:** Mifflin–St Jeor (1990)
  - **Lean Body Mass:** Boer (1984)
  - **Blood & Plasma Volume:** Nadler (1962)
  - **Hepatic/Renal Clearance Decline:** Cockcroft–Gault / age-perfusion scaling
  - **Insulin & Anabolic Sensitivity:** Activity, BMI, age, and fasting state priors
- **Virtual Cohort Uncertainty & Bottleneck Sensitivity:** Runs reproducible Monte Carlo sweeps (5th–95th percentile & IQR bands) plus ±5% finite-difference normalized sensitivity analysis to identify rate-limiting enzymes and clearance bottlenecks.
- **Quick Dosage-Form Comparison:** Side-by-side overlay of **Liquid Drink (Fast)** vs. **Solid Whole-Food Meal (Slow)** exposures.
- **Custom SBML / COPASI Lab:** Drag-and-drop upload for `.sbml`, `.xml`, and `.cps` models with automated `libsbml` validation, species/reaction inspection, perturbation runs, sensitivity scanning, and workspace quota tracking.
- **Reproducible Exports:** Download curated `.sbml` files, CSV simulation trajectories, and standalone Python (`copasi-basico`) scripts reproducing the exact run parameters.

---

## Architecture

```mermaid
flowchart LR
    UI["React + Vite + Plotly.js + KaTeX UI"] -->|"REST /api"| API["FastAPI + Uvicorn Backend"]
    API --> PHYS["Physiological Scaling Engine<br/>(Mifflin-St Jeor / Boer / Nadler)"]
    API --> SIM["COPASI Engine (copasi-basico)<br/>Piecewise Dosing · Monte Carlo · Sensitivity"]
    API --> VAL["SBML / CPS Validator<br/>(python-libsbml + basico)"]
    API --> DB["SQLAlchemy Workspace<br/>(SQLite / PostgreSQL)"]
    SIM --> MODELS["Curated SBML L3V1 Models<br/>& Precomputed Previews"]
```

---

## Curated SBML L3V1 Models

| Model ID | Domain | Primary Readout | Published Calibration Benchmark |
| --- | --- | --- | --- |
| `001_whey_protein_amino_acid` | Precision Nutrition | Plasma Leucine (µmol/L) & mTORC1 MPS | 30 g Whey Protein (Pennings et al., *AJCN* 2011; Boirie et al., *PNAS* 1997) |
| `002_glucose_insulin_caloric` | Metabolic Modeling | Plasma Glucose (mg/dL) & Insulin (µU/mL) | 75 g OGTT Minimal Model (Dalla Man et al., *IEEE TBME* 2007) |
| `003_caffeine_cyp1a2_pkpd` | Bioactive PK–PD | Plasma Caffeine (mg/L) & CNS A2A Occupancy (%) | 200 mg Oral Caffeine (Blanchard & Sawers, 1983) |

---

## Quick Start (Local Development)

### 1. Backend (`uv` + Python 3.12)
```bash
cd backend
uv sync --python 3.12
uv run python -m app.precompute   # regenerates SBML files & instant previews
uv run uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (`React + Vite`)
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api` requests automatically to `http://127.0.0.1:8000`.

### 3. Run Tests
```bash
cd backend
uv run pytest -v
```

### 4. Docker Compose
```bash
docker compose up --build
```
Access the app at `http://localhost:8080`.

---

## Author

Built by **Shreya Bhat** — Computational Biology, Neuroscience, Biomedical AI & Scientific Software.
- Portfolio: [shreyabhat.tech](https://shreyabhat.tech)
- GitHub: [shreyabhatt56-bioinformatician](https://github.com/shreyabhatt56-bioinformatician)

Licensed under the [MIT License](LICENSE).
