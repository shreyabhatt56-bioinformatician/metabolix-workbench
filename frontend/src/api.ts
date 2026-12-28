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

export const api = {
  async health(): Promise<{ status: string; basico_version: string; copasi_version: string; libsbml_version: string; curated_models: number }> {
    return handleJson(await fetch('/api/health'));
  },

  async listModels(): Promise<ModelMetadata[]> {
    return handleJson(await fetch('/api/models'));
  },

  async getPreview(modelId: string): Promise<SimulationResponse> {
    return handleJson(await fetch(`/api/models/${encodeURIComponent(modelId)}/preview`));
  },

  async simulate(req: SimulationRequest): Promise<SimulationResponse> {
    return handleJson(
      await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }),
    );
  },

  async compare(
    modelId: string,
    scenarioALabel: string,
    scenarioBLabel: string,
    scenarioA: SimulationRequest,
    scenarioB: SimulationRequest,
  ): Promise<CompareResponse> {
    return handleJson(
      await fetch('/api/simulate/compare', {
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
  },

  async exportScript(req: SimulationRequest): Promise<string> {
    const res = await fetch('/api/export/script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request: req }),
    });
    if (!res.ok) {
      throw new Error(`Script export failed (${res.status})`);
    }
    return res.text();
  },

  async listRuns(): Promise<RunsResponse> {
    return handleJson(await fetch('/api/runs'));
  },

  async getRun(runId: number): Promise<SimulationResponse> {
    return handleJson(await fetch(`/api/runs/${runId}`));
  },

  async uploadModel(file: File): Promise<CustomModelInfo> {
    const form = new FormData();
    form.append('file', file);
    return handleJson(
      await fetch('/api/upload', {
        method: 'POST',
        body: form,
      }),
    );
  },

  async listCustomModels(): Promise<CustomModelInfo[]> {
    return handleJson(await fetch('/api/custom-models'));
  },

  async simulateCustomModel(modelId: string, req: CustomSimulationRequest): Promise<CustomSimulationResponse> {
    return handleJson(
      await fetch(`/api/custom-models/${encodeURIComponent(modelId)}/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }),
    );
  },

  async deleteCustomModel(modelId: string): Promise<{ deleted: string }> {
    return handleJson(
      await fetch(`/api/custom-models/${encodeURIComponent(modelId)}`, {
        method: 'DELETE',
      }),
    );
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
