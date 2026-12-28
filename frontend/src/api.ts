import {
  generateBrowserScript,
  getBrowserRun,
  inspectSbmlInBrowser,
  listBrowserRuns,
  runBrowserSimulation,
  saveBrowserRun,
} from './browserEngine';
import type {
  CompareResponse,
  CustomModelInfo,
  CustomSimulationRequest,
  CustomSimulationResponse,
  ModelMetadata,
  RunsResponse,
  SimulationRequest,
  SimulationResponse,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const DATA_BASE = `${import.meta.env.BASE_URL}data`;

type BackendMode = 'copasi' | 'browser';
let detectedMode: BackendMode | null = null;
let modePromise: Promise<BackendMode> | null = null;
let cachedModels: ModelMetadata[] | null = null;
const browserCustomModels: CustomModelInfo[] = [];

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) msg = String(err.detail);
    } catch {
      // ignore parse failure
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

async function detectMode(): Promise<BackendMode> {
  if (detectedMode) return detectedMode;
  if (modePromise) return modePromise;

  modePromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.status === 'ok' && data?.copasi_version) {
          detectedMode = 'copasi';
          return 'copasi';
        }
      }
    } catch {
      // Backend unreachable (e.g. static GitHub Pages host) -> use in-browser RK4 engine
    }
    detectedMode = 'browser';
    return 'browser';
  })();

  return modePromise;
}

async function loadStaticModels(): Promise<ModelMetadata[]> {
  if (cachedModels) return cachedModels;
  const list = await handleJson<ModelMetadata[]>(await fetch(`${DATA_BASE}/models.json`));
  cachedModels = list;
  return list;
}

async function getModelMeta(modelId: string): Promise<ModelMetadata> {
  const list = await loadStaticModels();
  const meta = list.find((m) => m.id === modelId);
  if (!meta) throw new Error(`Model '${modelId}' not found.`);
  return meta;
}

export const api = {
  async getMode(): Promise<BackendMode> {
    return detectMode();
  },

  getSbmlUrl(modelId: string): string {
    if (detectedMode === 'copasi') {
      return `${API_BASE}/api/models/${encodeURIComponent(modelId)}/sbml`;
    }
    return `${DATA_BASE}/${encodeURIComponent(modelId)}/model.xml`;
  },

  async health(): Promise<{
    status: string;
    mode: BackendMode;
    basico_version: string;
    copasi_version: string;
    libsbml_version: string;
    curated_models: number;
  }> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      const data = await handleJson<{
        status: string;
        basico_version: string;
        copasi_version: string;
        libsbml_version: string;
        curated_models: number;
      }>(await fetch(`${API_BASE}/api/health`));
      return { ...data, mode: 'copasi' };
    }
    const list = await loadStaticModels();
    return {
      status: 'ok',
      mode: 'browser',
      basico_version: 'RK4-TS',
      copasi_version: 'In-Browser RK4',
      libsbml_version: 'SBML L3V1',
      curated_models: list.length,
    };
  },

  async listModels(): Promise<ModelMetadata[]> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      const list = await handleJson<ModelMetadata[]>(await fetch(`${API_BASE}/api/models`));
      cachedModels = list;
      return list;
    }
    return loadStaticModels();
  },

  async getPreview(modelId: string): Promise<SimulationResponse> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(await fetch(`${API_BASE}/api/models/${encodeURIComponent(modelId)}/preview`));
    }
    return handleJson(await fetch(`${DATA_BASE}/${encodeURIComponent(modelId)}/precomputed_preview.json`));
  },

  async simulate(req: SimulationRequest): Promise<SimulationResponse> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(
        await fetch(`${API_BASE}/api/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        }),
      );
    }
    const meta = await getModelMeta(req.model_id);
    const res = runBrowserSimulation(meta, req);
    res.run_id = saveBrowserRun(req, res);
    return res;
  },

  async compare(
    modelId: string,
    scenarioALabel: string,
    scenarioBLabel: string,
    scenarioA: SimulationRequest,
    scenarioB: SimulationRequest,
  ): Promise<CompareResponse> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(
        await fetch(`${API_BASE}/api/simulate/compare`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model_id: modelId,
            scenario_a_label: scenarioALabel,
            scenario_b_label: scenarioBLabel,
            scenario_a: scenarioA,
            scenario_b: scenarioB,
          }),
        }),
      );
    }
    const meta = await getModelMeta(modelId);
    return {
      model_id: modelId,
      scenario_a_label: scenarioALabel,
      scenario_b_label: scenarioBLabel,
      scenario_a: runBrowserSimulation(meta, scenarioA),
      scenario_b: runBrowserSimulation(meta, scenarioB),
    };
  },

  async exportScript(req: SimulationRequest): Promise<string> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      const res = await fetch(`${API_BASE}/api/export/script`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: req }),
      });
      if (!res.ok) {
        throw new Error(`Script export failed (${res.status})`);
      }
      return res.text();
    }
    const meta = await getModelMeta(req.model_id);
    return generateBrowserScript(meta, req);
  },

  async listRuns(): Promise<RunsResponse> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(await fetch(`${API_BASE}/api/runs`));
    }
    return listBrowserRuns();
  },

  async getRun(runId: number): Promise<SimulationResponse> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(await fetch(`${API_BASE}/api/runs/${runId}`));
    }
    return getBrowserRun(runId);
  },

  async uploadModel(file: File): Promise<CustomModelInfo> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      const form = new FormData();
      form.append('file', file);
      return handleJson(
        await fetch(`${API_BASE}/api/upload`, {
          method: 'POST',
          body: form,
        }),
      );
    }
    const text = await file.text();
    const info = inspectSbmlInBrowser(file.name, text, file.size);
    browserCustomModels.unshift(info);
    return info;
  },

  async listCustomModels(): Promise<CustomModelInfo[]> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(await fetch(`${API_BASE}/api/custom-models`));
    }
    return [...browserCustomModels];
  },

  async simulateCustomModel(
    modelId: string,
    req: CustomSimulationRequest,
  ): Promise<CustomSimulationResponse> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(
        await fetch(`${API_BASE}/api/custom-models/${encodeURIComponent(modelId)}/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        }),
      );
    }
    // In static GitHub Pages mode, run recognized sample models directly via RK4
    const info = browserCustomModels.find((m) => m.id === modelId);
    const name = `${info?.filename ?? ''} ${info?.model_name ?? ''}`.toLowerCase();
    const matchedCurated = name.includes('caffeine')
      ? '003_caffeine_cyp1a2_pkpd'
      : name.includes('whey')
        ? '001_whey_protein_amino_acid'
        : name.includes('glucose')
          ? '002_glucose_insulin_caloric'
          : null;

    if (!matchedCurated) {
      throw new Error(
        'This static GitHub Pages demo inspects custom SBML XML structure in-browser. To execute arbitrary uploaded .sbml/.cps ODEs, run the local or Docker COPASI backend (see GitHub README).',
      );
    }

    const meta = await getModelMeta(matchedCurated);
    const sim = runBrowserSimulation(meta, {
      model_id: matchedCurated,
      physiology: {
        age: 30,
        sex: 'male',
        weight_kg: 70,
        height_cm: 175,
        activity_level: 'moderate',
        fasting_state: 'fasted',
      },
      dosing: {
        dose_amount: req.dose_delta > 0 ? req.dose_delta : meta.default_dose,
        dosage_form: meta.default_dosage_form,
        regimen_type: req.regimen_type,
        dose_count: req.dose_count,
        dose_interval_min: req.dose_interval_min,
        horizon_min: req.horizon_min,
        num_points: req.num_points,
      },
      run_cohort: false,
      cohort_size: 20,
      cohort_cv: 0.14,
      seed: 42,
      parameter_overrides: req.parameter_overrides,
    });
    return {
      model_id: modelId,
      model_name: info?.model_name ?? meta.name,
      time_min: sim.time_min,
      species_series: sim.species_series,
      flux_series: sim.flux_series,
      sensitivity: req.run_sensitivity ? sim.sensitivity : [],
      dose_times_min: sim.dose_times_min,
      scope_notice: 'Executed client-side via RK4 solver in static demo mode.',
    };
  },

  async deleteCustomModel(modelId: string): Promise<{ deleted: string }> {
    const mode = await detectMode();
    if (mode === 'copasi') {
      return handleJson(
        await fetch(`${API_BASE}/api/custom-models/${encodeURIComponent(modelId)}`, {
          method: 'DELETE',
        }),
      );
    }
    const idx = browserCustomModels.findIndex((m) => m.id === modelId);
    if (idx >= 0) browserCustomModels.splice(idx, 1);
    return { deleted: modelId };
  },
};

export function downloadBlob(content: string | Blob, filename: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
