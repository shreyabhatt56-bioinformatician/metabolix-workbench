import React, { useEffect, useMemo, useState } from 'react';
import type { Data } from 'plotly.js-dist-min';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  FlaskConical,
  Play,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { CustomModelInfo, CustomSimulationResponse } from '../types';
import { PlotlyChart } from './PlotlyChart';

export const CustomLabView: React.FC = () => {
  const [models, setModels] = useState<CustomModelInfo[]>([]);
  const [selected, setSelected] = useState<CustomModelInfo | null>(null);
  const [simResult, setSimResult] = useState<CustomSimulationResponse | null>(null);

  const [horizonMin, setHorizonMin] = useState<number>(240);
  const [dosingSpecies, setDosingSpecies] = useState<string>('');
  const [doseDelta, setDoseDelta] = useState<number>(0);
  const [primarySpecies, setPrimarySpecies] = useState<string>('');

  const [uploading, setUploading] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const refreshModels = async () => {
    try {
      const list = await api.listCustomModels();
      setModels(list);
      if (list.length > 0 && !selected) {
        selectModel(list[0]);
      }
    } catch {
      // ignore initial error
    }
  };

  useEffect(() => {
    refreshModels();
  }, []);

  const selectModel = (m: CustomModelInfo) => {
    setSelected(m);
    setSimResult(null);
    const firstSp = m.validation.species[0]?.id ?? '';
    setDosingSpecies(firstSp);
    setPrimarySpecies(firstSp);
    setDoseDelta(0);
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const info = await api.uploadModel(file);
      setModels((prev) => [info, ...prev]);
      selectModel(info);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSample = async () => {
    setUploading(true);
    setError(null);
    try {
      const res = await fetch('/api/models/003_caffeine_cyp1a2_pkpd/sbml');
      if (!res.ok) throw new Error('Could not fetch sample SBML.');
      const text = await res.text();
      const file = new File([text], 'sample_caffeine_cyp1a2.sbml.xml', { type: 'application/xml' });
      await handleFileUpload(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sample load failed.');
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteCustomModel(id);
      setModels((prev) => prev.filter((m) => m.id !== id));
      if (selected?.id === id) {
        setSelected(null);
        setSimResult(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed.');
    }
  };

  const handleRunCustom = async () => {
    if (!selected) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.simulateCustomModel(selected.id, {
        horizon_min: horizonMin,
        num_points: 150,
        dosing_species: dosingSpecies || null,
        dose_delta: doseDelta,
        regimen_type: 'single',
        dose_count: 1,
        dose_interval_min: 60,
        parameter_overrides: {},
        run_sensitivity: true,
        primary_species: primarySpecies || null,
      });
      setSimResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Custom simulation failed.');
    } finally {
      setRunning(false);
    }
  };

  const traces = useMemo<Data[]>(() => {
    if (!simResult) return [];
    const palette = ['#12543b', '#2b8a62', '#c26d1f', '#3b6ea5', '#7c4d99', '#9b2c2c'];
    return Object.entries(simResult.species_series).map(([sid, vals], i) => ({
      x: simResult.time_min,
      y: vals,
      type: 'scatter',
      mode: 'lines',
      name: sid,
      line: { color: palette[i % palette.length], width: 2.2 },
    }));
  }, [simResult]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#397c55]">
            Bring Your Own Model
          </p>
          <h2 className="font-display text-3xl font-bold text-[#163b2c] mt-1">
            Custom SBML &amp; COPASI Validation Lab
          </h2>
          <p className="text-sm text-[#526c5f] mt-1">
            Upload any <code>.sbml</code>, <code>.xml</code>, or <code>.cps</code> file (max 5 MB). Automated
            libsbml syntax checks, species inspection, live perturbation runs, and ±5% sensitivity scan.
          </p>
        </div>
        <button
          type="button"
          onClick={handleLoadSample}
          disabled={uploading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#edf6ee] hover:bg-[#d9eddb] text-[#12543b] border border-[#c7decf] text-xs font-semibold transition cursor-pointer"
        >
          <FlaskConical className="w-3.5 h-3.5" />
          Try Sample SBML
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Dropzone */}
      <label className="card-surface rounded-2xl p-8 flex flex-col items-center justify-center text-center border-2 border-dashed border-[#a6cdb0] hover:border-[#12543b] transition cursor-pointer bg-[#fbfdf9]">
        <input
          type="file"
          accept=".xml,.sbml,.cps"
          className="hidden"
          onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)}
        />
        <div className="p-3 rounded-full bg-[#d9eddb] text-[#12543b] mb-3">
          <FileUp className="w-6 h-6" />
        </div>
        <p className="font-display text-lg font-bold text-[#163b2c]">
          {uploading ? 'Validating with libsbml & COPASI...' : 'Click to upload .SBML, .XML, or .CPS model'}
        </p>
        <p className="text-xs text-[#5a7266] mt-1">
          Files are stored in your workspace with automated quota enforcement (50 MB total).
        </p>
      </label>

      <div className="grid grid-cols-1 xl:grid-cols-[320px_1fr] gap-6 items-start">
        {/* Uploaded Models List */}
        <aside className="card-surface rounded-2xl p-4 space-y-3">
          <h3 className="font-display text-lg font-bold text-[#163b2c] px-1">
            Uploaded Models ({models.length})
          </h3>
          {models.length === 0 ? (
            <p className="text-xs text-[#5a7266] px-1 py-4">
              No custom models yet. Upload an SBML/COPASI file or click “Try Sample SBML” above.
            </p>
          ) : (
            <div className="space-y-2">
              {models.map((m) => (
                <div
                  key={m.id}
                  onClick={() => selectModel(m)}
                  className={`rounded-xl p-3 border transition cursor-pointer ${
                    selected?.id === m.id
                      ? 'border-[#12543b] bg-[#edf6ee]'
                      : 'border-[#dce8dd] bg-white hover:bg-[#f4f9f3]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#163b2c] truncate">{m.filename}</p>
                      <p className="text-[11px] text-[#5a7266]">
                        {m.file_format} · {m.species_count} species · {m.reactions_count} rxns
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(m.id);
                      }}
                      className="text-[#5a7266] hover:text-red-600 p-1 cursor-pointer"
                      aria-label="Delete model"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* Inspector & Runner */}
        <div className="space-y-5">
          {selected ? (
            <>
              <div className="card-surface rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-xl font-bold text-[#163b2c]">{selected.model_name}</h3>
                    <p className="text-xs text-[#5a7266] font-mono">{selected.filename}</p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                      selected.is_valid
                        ? 'bg-[#d9eddb] text-[#12543b]'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {selected.is_valid ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    {selected.is_valid ? 'Valid Model' : 'Validation Issues'}
                  </span>
                </div>

                {/* Controls */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-[#e5efe6]">
                  <div>
                    <label className="text-[11px] font-semibold text-[#5a7266]">Dosing Species</label>
                    <select
                      value={dosingSpecies}
                      onChange={(e) => setDosingSpecies(e.target.value)}
                      className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs mt-1"
                    >
                      {selected.validation.species.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.id}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#5a7266]">Added Dose (+Δ)</label>
                    <input
                      type="number"
                      value={doseDelta}
                      onChange={(e) => setDoseDelta(Number(e.target.value))}
                      className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#5a7266]">Horizon (min)</label>
                    <input
                      type="number"
                      min={1}
                      max={10080}
                      value={horizonMin}
                      onChange={(e) => setHorizonMin(Number(e.target.value))}
                      className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#5a7266]">Sensitivity Target</label>
                    <select
                      value={primarySpecies}
                      onChange={(e) => setPrimarySpecies(e.target.value)}
                      className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs mt-1"
                    >
                      {selected.validation.species.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.id}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRunCustom}
                  disabled={running}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#12543b] hover:bg-[#0e422e] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                >
                  <Play className="w-3.5 h-3.5" />
                  {running ? 'Simulating in COPASI...' : 'Run Custom Simulation'}
                </button>
              </div>

              {simResult && (
                <div className="card-surface rounded-2xl p-5 space-y-4">
                  <h4 className="font-display text-lg font-bold text-[#163b2c]">Simulation Results</h4>
                  <PlotlyChart
                    data={traces}
                    layout={{
                      xaxis: { title: { text: 'Time' }, gridcolor: '#e5efe6' },
                      yaxis: { title: { text: 'Concentration / Amount' }, gridcolor: '#e5efe6' },
                      legend: { orientation: 'h', y: -0.24 },
                      margin: { t: 20, r: 20, b: 74, l: 64 },
                    }}
                    className="w-full h-[360px]"
                  />

                  {simResult.sensitivity.length > 0 && (
                    <div className="pt-4 border-t border-[#e5efe6]">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-[#397c55] mb-2">
                        Parameter Sensitivity (±5% scan on {primarySpecies})
                      </h5>
                      <PlotlyChart
                        data={[
                          {
                            type: 'bar',
                            orientation: 'h',
                            y: [...simResult.sensitivity].reverse().map((s) => s.label),
                            x: [...simResult.sensitivity].reverse().map((s) => s.normalized_sensitivity),
                            marker: {
                              color: [...simResult.sensitivity].reverse().map((s) =>
                                s.normalized_sensitivity >= 0 ? '#12543b' : '#b45309',
                              ),
                            },
                          },
                        ]}
                        layout={{
                          xaxis: { title: { text: 'Normalized Sensitivity' }, gridcolor: '#e5efe6' },
                          margin: { t: 12, r: 20, b: 44, l: 160 },
                        }}
                        className="w-full h-[240px]"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Validation Warnings / Species Table */}
              <div className="card-surface rounded-2xl p-5 space-y-3">
                <h4 className="font-display text-lg font-bold text-[#163b2c]">
                  Extracted Species ({selected.species_count})
                </h4>
                <div className="overflow-x-auto rounded-xl border border-[#dce8dd]">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#edf6ee] text-[#12543b] text-[10px] uppercase tracking-wider">
                      <tr>
                        <th className="py-2 px-3">SBML ID</th>
                        <th className="py-2 px-3">Name</th>
                        <th className="py-2 px-3">Compartment</th>
                        <th className="py-2 px-3">Initial Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e5efe6]">
                      {selected.validation.species.map((s) => (
                        <tr key={s.id} className="bg-white">
                          <td className="py-2 px-3 font-mono font-semibold text-[#12543b]">{s.id}</td>
                          <td className="py-2 px-3 text-[#163b2c]">{s.name}</td>
                          <td className="py-2 px-3 text-[#5a7266]">{s.compartment}</td>
                          <td className="py-2 px-3 font-mono">{s.initial_concentration}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="card-surface rounded-2xl p-12 text-center text-sm text-[#5a7266]">
              Select an uploaded model on the left or upload a new <code>.sbml</code> / <code>.cps</code> file to inspect and simulate.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
