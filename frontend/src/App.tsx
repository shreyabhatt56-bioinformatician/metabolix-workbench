import React, { useEffect, useState } from 'react';
import { Clock, ExternalLink, FlaskConical, LayoutGrid, ShieldAlert } from 'lucide-react';
import { api } from './api';
import { CatalogView } from './components/CatalogView';
import { CustomLabView } from './components/CustomLabView';
import { HistoryView } from './components/HistoryView';
import { WorkbenchView } from './components/WorkbenchView';
import type { ModelMetadata, SimulationResponse } from './types';

type RouteView = 'catalog' | 'workbench' | 'custom' | 'history';

export const App: React.FC = () => {
  const [view, setView] = useState<RouteView>('catalog');
  const [models, setModels] = useState<ModelMetadata[]>([]);
  const [loadingModels, setLoadingModels] = useState<boolean>(true);
  const [selectedModel, setSelectedModel] = useState<ModelMetadata | null>(null);
  const [selectedResult, setSelectedResult] = useState<SimulationResponse | null>(null);
  const [historyTrigger, setHistoryTrigger] = useState<number>(0);
  const [engineInfo, setEngineInfo] = useState<string>('COPASI · libSBML');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listModels(), api.health().catch(() => null)])
      .then(([list, health]) => {
        setModels(list);
        if (health) {
          setEngineInfo(
            health.mode === 'copasi'
              ? `COPASI ${health.copasi_version} · libSBML ${health.libsbml_version}`
              : 'In-Browser RK4 Engine · SBML L3V1',
          );
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to reach backend API.'))
      .finally(() => setLoadingModels(false));
  }, []);

  const handleSelectModel = async (modelId: string, _mode: 'preview' | 'simulate') => {
    const meta = models.find((m) => m.id === modelId);
    if (!meta) return;
    setError(null);
    setSelectedModel(meta);
    try {
      const preview = await api.getPreview(modelId);
      setSelectedResult(preview);
    } catch {
      setSelectedResult(null);
    }
    setView('workbench');
  };

  const handleInspectRun = async (runId: number) => {
    try {
      const runRes = await api.getRun(runId);
      const meta = models.find((m) => m.id === runRes.model_id);
      if (meta) {
        setSelectedModel(meta);
        setSelectedResult(runRes);
        setView('workbench');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load simulation run.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 bg-[#f9fcf7]/90 backdrop-blur-md border-b border-[#e0ede1]">
        <div className="max-w-7xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setView('catalog')}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            <span className="w-8 h-8 rounded-full bg-[#12543b] text-white flex items-center justify-center font-display text-lg font-bold">
              M
            </span>
            <div>
              <p className="font-display text-lg font-bold leading-none text-[#163b2c]">
                Metabolix Workbench
              </p>
              <p className="text-[10px] tracking-[0.14em] uppercase text-[#5a7266] mt-0.5">
                {engineInfo}
              </p>
            </div>
          </button>

          <nav className="flex items-center gap-1.5">
            {[
              { id: 'catalog', label: 'Catalog', icon: LayoutGrid },
              { id: 'custom', label: 'Custom SBML Lab', icon: FlaskConical },
              { id: 'history', label: 'Workspace', icon: Clock },
            ].map((item) => {
              const Icon = item.icon;
              const active = view === item.id || (view === 'workbench' && item.id === 'catalog');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id as RouteView)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#12543b] text-white'
                      : 'text-[#163b2c] hover:bg-[#e5efe6]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Scientific Scope Notice */}
      <div className="bg-[#edf6ee] border-b border-[#d5e5d8]">
        <div className="max-w-7xl mx-auto px-5 py-2 flex items-center gap-2 text-[11px] text-[#285440]">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[#12543b]" />
          <span>
            <strong>Scientific Scope:</strong> In silico mechanistic screening &amp; hypothesis generation using
            calibrated SBML/COPASI ODE models — not intended for clinical diagnosis or medical advice.
          </span>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-5 py-8">
        {error && (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {view === 'catalog' && (
          <CatalogView
            models={models}
            loading={loadingModels}
            onSelectModel={handleSelectModel}
            onOpenCustomLab={() => setView('custom')}
          />
        )}

        {view === 'workbench' && selectedModel && (
          <WorkbenchView
            model={selectedModel}
            initialResult={selectedResult}
            onBack={() => setView('catalog')}
            onRunSaved={() => setHistoryTrigger((n) => n + 1)}
          />
        )}

        {view === 'custom' && <CustomLabView />}

        {view === 'history' && (
          <HistoryView
            refreshTrigger={historyTrigger}
            onInspectRun={handleInspectRun}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-[#e0ede1] bg-[#f4f9f3]">
        <div className="max-w-7xl mx-auto px-5 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#5a7266]">
          <p>
            Built by <strong className="text-[#163b2c]">Shreya Bhat</strong> · Open Multi-Scale Systems Biology &amp;
            Precision Nutrition Workbench
          </p>
          <div className="flex items-center gap-4">
            <a
              href="https://shreyabhat.tech"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:text-[#12543b] font-medium"
            >
              shreyabhat.tech
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://github.com/shreyabhatt56-bioinformatician/metabolix-workbench"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:text-[#12543b] font-medium"
            >
              GitHub
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;
