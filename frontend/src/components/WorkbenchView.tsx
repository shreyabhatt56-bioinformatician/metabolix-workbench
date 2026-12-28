import React, { useEffect, useMemo, useState } from 'react';
import type { Data, Layout } from 'plotly.js-dist-min';
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Code2,
  Download,
  GitCompare,
  HeartPulse,
  Play,
  RefreshCw,
  Sliders,
} from 'lucide-react';
import { api, downloadBlob } from '../api';
import type {
  ActivityLevel,
  CompareResponse,
  DosageForm,
  FastingState,
  ModelMetadata,
  PhysiologyProfile,
  RegimenType,
  SexType,
  SimulationRequest,
  SimulationResponse,
} from '../types';
import { HumanBodyAtlas, type AtlasReadouts, type OrganActivity } from './HumanBodyAtlas';
import { KatexBlock } from './KatexBlock';
import { PlotlyChart } from './PlotlyChart';

function seriesNormAt(
  series: Record<string, number[]> | undefined,
  key: string,
  idx: number,
  subtractBaseline = false,
): number {
  const arr = series?.[key];
  if (!arr || arr.length === 0) return 0;
  const base = subtractBaseline ? arr[0] ?? 0 : 0;
  let maxDelta = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = Math.max(0, (arr[i] ?? 0) - base);
    if (v > maxDelta) maxDelta = v;
  }
  if (maxDelta <= 1e-9) return 0;
  const curr = Math.max(0, (arr[Math.min(idx, arr.length - 1)] ?? 0) - base);
  return Math.max(0, Math.min(1, curr / maxDelta));
}

function computeOrganActivityAtIndex(
  modelId: string,
  result: SimulationResponse | null,
  idx: number,
): OrganActivity {
  if (!result) {
    return { gut: 0.45, liver: 0.35, plasma: 0.5, brain: 0.4, muscle: 0.35, kidney: 0.3 };
  }
  const s = result.species_series;
  if (modelId === '001_whey_protein_amino_acid') {
    const gut = Math.max(seriesNormAt(s, 'Gut_Protein', idx), seriesNormAt(s, 'Intestine_AA', idx));
    const plasma = seriesNormAt(s, 'Plasma_Leucine', idx, true);
    const muscle = seriesNormAt(s, 'Muscle_Protein_Accretion', idx);
    const urea = seriesNormAt(s, 'Hepatic_Urea', idx);
    return { gut, liver: urea, plasma, brain: 0.25 + 0.35 * plasma, muscle, kidney: urea };
  }
  if (modelId === '002_glucose_insulin_caloric') {
    const gut = Math.max(seriesNormAt(s, 'Gut_Glucose', idx), seriesNormAt(s, 'Intestine_Glucose', idx));
    const plasma = seriesNormAt(s, 'Plasma_Glucose', idx, true);
    const liver = seriesNormAt(s, 'Hepatic_Glycogen_Delta', idx);
    const muscle = seriesNormAt(s, 'Remote_Insulin_Action', idx);
    return { gut, liver, plasma, brain: 0.35 + 0.55 * plasma, muscle, kidney: 0.2 + 0.3 * plasma };
  }
  // 003_caffeine_cyp1a2_pkpd (and fallback)
  const gut = seriesNormAt(s, 'Gut_Caffeine', idx);
  const plasma = seriesNormAt(s, 'Plasma_Caffeine', idx);
  const a2aArr = s['A2A_Receptor_Occupancy'];
  const brain = a2aArr && a2aArr.length > 0 ? Math.max(0, Math.min(1, (a2aArr[Math.min(idx, a2aArr.length - 1)] ?? 0) / 100)) : 0.2 + 0.5 * plasma;
  const liver = seriesNormAt(s, 'Plasma_Paraxanthine', idx);
  const kidney = seriesNormAt(s, 'Renal_Excreted', idx);
  return { gut, liver, plasma, brain, muscle: 0.2 + 0.35 * plasma, kidney };
}

interface WorkbenchViewProps {
  model: ModelMetadata;
  initialResult: SimulationResponse | null;
  onBack: () => void;
  onRunSaved: () => void;
}

const DOSAGE_FORM_OPTIONS: { value: DosageForm; label: string; hint: string }[] = [
  { value: 'liquid_drink', label: 'Liquid Drink / Solution', hint: 'ka ×1.35 · F=0.98' },
  { value: 'emulsion_shake', label: 'Emulsion / Viscous Shake', hint: 'ka ×1.00 · F=0.95' },
  { value: 'capsule_tablet', label: 'Capsule / Tablet', hint: 'ka ×0.70 · F=0.90' },
  { value: 'solid_meal', label: 'Solid Whole-Food Meal', hint: 'ka ×0.45 · F=0.88' },
  { value: 'sustained_release', label: 'Sustained / Extended Release', hint: 'ka ×0.25 · F=0.85' },
];

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  model,
  initialResult,
  onBack,
  onRunSaved,
}) => {
  const [doseAmount, setDoseAmount] = useState<number>(model.default_dose);
  const [dosageForm, setDosageForm] = useState<DosageForm>(model.default_dosage_form);
  const [regimenType, setRegimenType] = useState<RegimenType>('single');
  const [doseCount, setDoseCount] = useState<number>(3);
  const [doseInterval, setDoseInterval] = useState<number>(model.id.includes('caffeine') ? 240 : 180);
  const [horizonMin, setHorizonMin] = useState<number>(model.default_horizon_min);
  const [runCohort, setRunCohort] = useState<boolean>(true);
  const [showBenchmark, setShowBenchmark] = useState<boolean>(true);

  const [physiology, setPhysiology] = useState<PhysiologyProfile>({
    age: 30,
    sex: 'male',
    weight_kg: 70,
    height_cm: 175,
    activity_level: 'moderate',
    fasting_state: 'fasted',
  });

  const [result, setResult] = useState<SimulationResponse | null>(initialResult);
  const [compareResult, setCompareResult] = useState<CompareResponse | null>(null);
  const [selectedSpecies, setSelectedSpecies] = useState<string>(model.primary_species);
  const [activeTab, setActiveTab] = useState<'timecourse' | 'fluxes' | 'docs'>('timecourse');
  const [running, setRunning] = useState<boolean>(false);
  const [comparing, setComparing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showBodyAtlas, setShowBodyAtlas] = useState<boolean>(true);
  const [playIdx, setPlayIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(Boolean(initialResult));
  const [playSpeed, setPlaySpeed] = useState<number>(1);

  const totalPoints = result?.time_min.length ?? 0;

  useEffect(() => {
    if (!isPlaying || totalPoints <= 1 || running || comparing) return;
    const stepMs = Math.max(25, Math.round(70 / playSpeed));
    const timer = window.setInterval(() => {
      setPlayIdx((prev) => {
        if (prev >= totalPoints - 1) {
          return 0; // loop smoothly so body circulation stays lively
        }
        return prev + 1;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, totalPoints, playSpeed, running, comparing]);

  const activeOrganActivity = useMemo(
    () => computeOrganActivityAtIndex(model.id, result, playIdx),
    [model.id, result, playIdx],
  );

  const atlasReadouts = useMemo<AtlasReadouts | undefined>(() => {
    if (!result || result.time_min.length === 0) return undefined;
    const safeIdx = Math.min(playIdx, result.time_min.length - 1);
    const primMeta = model.species.find((s) => s.id === model.primary_species);
    const primVal = result.species_series[model.primary_species]?.[safeIdx] ?? 0;
    const secMeta = model.secondary_species
      ? model.species.find((s) => s.id === model.secondary_species)
      : undefined;
    const secVal = secMeta ? result.species_series[secMeta.id]?.[safeIdx] ?? 0 : undefined;
    return {
      timeMin: result.time_min[safeIdx] ?? 0,
      horizonMin: result.time_min[result.time_min.length - 1] ?? horizonMin,
      primaryLabel: primMeta?.name ?? model.primary_species,
      primaryValue: `${primVal.toFixed(1)} ${primMeta?.unit ?? ''}`,
      secondaryLabel: secMeta?.name,
      secondaryValue: secMeta && secVal !== undefined ? `${secVal.toFixed(1)} ${secMeta.unit}` : undefined,
    };
  }, [result, playIdx, model, horizonMin]);

  const buildRequest = (overrideForm?: DosageForm): SimulationRequest => ({
    model_id: model.id,
    physiology,
    dosing: {
      dose_amount: doseAmount,
      dosage_form: overrideForm ?? dosageForm,
      regimen_type: regimenType,
      dose_count: regimenType === 'repeated' ? doseCount : 1,
      dose_interval_min: doseInterval,
      horizon_min: horizonMin,
      num_points: 180,
    },
    run_cohort: runCohort,
    cohort_size: 30,
    cohort_cv: 0.14,
    seed: 42,
    parameter_overrides: {},
  });

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    setCompareResult(null);
    setShowBodyAtlas(true);
    try {
      const res = await api.simulate(buildRequest());
      setResult(res);
      setPlayIdx(0);
      setIsPlaying(true);
      onRunSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Simulation failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleCompareForms = async () => {
    setComparing(true);
    setError(null);
    try {
      const cmp = await api.compare(
        model.id,
        'Liquid Drink (Fast)',
        'Solid Meal (Slow)',
        { ...buildRequest('liquid_drink'), run_cohort: false },
        { ...buildRequest('solid_meal'), run_cohort: false },
      );
      setCompareResult(cmp);
      setPlayIdx(0);
      setIsPlaying(true);
      setActiveTab('timecourse');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Comparison failed.');
    } finally {
      setComparing(false);
    }
  };

  const handleExportCsv = () => {
    if (!result) return;
    const spKeys = Object.keys(result.species_series);
    const header = ['time_min', ...spKeys].join(',');
    const rows = result.time_min.map((t, i) =>
      [t, ...spKeys.map((k) => result.species_series[k][i] ?? '')].join(','),
    );
    downloadBlob([header, ...rows].join('\n'), `${model.id}_simulation.csv`, 'text/csv;charset=utf-8');
  };

  const handleExportScript = async () => {
    try {
      const script = await api.exportScript(buildRequest());
      downloadBlob(script, `metabolix_${model.id}.py`, 'text/x-python;charset=utf-8');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Script export failed.');
    }
  };

  const activeSpeciesMeta = useMemo(
    () => model.species.find((s) => s.id === selectedSpecies) ?? model.species[0],
    [model.species, selectedSpecies],
  );

  // Main Time-Course Plotly Traces
  const timeCourseTraces = useMemo<Data[]>(() => {
    if (compareResult) {
      const tA = compareResult.scenario_a.time_min;
      const yA = compareResult.scenario_a.species_series[selectedSpecies] ?? [];
      const tB = compareResult.scenario_b.time_min;
      const yB = compareResult.scenario_b.species_series[selectedSpecies] ?? [];
      return [
        {
          x: tA,
          y: yA,
          type: 'scatter',
          mode: 'lines',
          name: `${compareResult.scenario_a_label}`,
          line: { color: '#12543b', width: 3 },
        },
        {
          x: tB,
          y: yB,
          type: 'scatter',
          mode: 'lines',
          name: `${compareResult.scenario_b_label}`,
          line: { color: '#c26d1f', width: 3, dash: 'dash' },
        },
      ];
    }

    if (!result) return [];
    const t = result.time_min;
    const y = result.species_series[selectedSpecies] ?? [];
    const traces: Data[] = [];
    const band = result.cohort_bands[selectedSpecies];

    if (band) {
      // 5th-95th outer envelope
      traces.push({
        x: t,
        y: band.p95,
        type: 'scatter',
        mode: 'lines',
        line: { width: 0 },
        hoverinfo: 'skip',
        showlegend: false,
      });
      traces.push({
        x: t,
        y: band.p05,
        type: 'scatter',
        mode: 'lines',
        fill: 'tonexty',
        fillcolor: 'rgba(37, 117, 78, 0.12)',
        line: { width: 0 },
        name: 'Virtual Cohort (5th–95th %ile)',
      });
      // 25th-75th inner envelope
      traces.push({
        x: t,
        y: band.p75,
        type: 'scatter',
        mode: 'lines',
        line: { width: 0 },
        hoverinfo: 'skip',
        showlegend: false,
      });
      traces.push({
        x: t,
        y: band.p25,
        type: 'scatter',
        mode: 'lines',
        fill: 'tonexty',
        fillcolor: 'rgba(18, 84, 59, 0.22)',
        line: { width: 0 },
        name: 'IQR (25th–75th %ile)',
      });
    }

    traces.push({
      x: t,
      y,
      type: 'scatter',
      mode: 'lines',
      name: `${activeSpeciesMeta.name} (Simulated)`,
      line: { color: '#12543b', width: 3 },
    });

    if (
      showBenchmark &&
      result.benchmark_comparison &&
      result.benchmark_comparison.species_id === selectedSpecies
    ) {
      traces.push({
        x: result.benchmark_comparison.time_min,
        y: result.benchmark_comparison.observed,
        type: 'scatter',
        mode: 'markers',
        name: `Published Benchmark (${result.benchmark_comparison.label})`,
        marker: {
          color: '#b45309',
          size: 8,
          symbol: 'diamond',
          line: { color: '#ffffff', width: 1.5 },
        },
      });
    }

    return traces;
  }, [result, compareResult, selectedSpecies, activeSpeciesMeta, showBenchmark]);

  const timeCourseLayout = useMemo<Partial<Layout>>(() => {
    const doseShapes = (result?.dose_times_min ?? [])
      .filter((dt) => dt > 0)
      .map((dt) => ({
        type: 'line' as const,
        x0: dt,
        x1: dt,
        y0: 0,
        y1: 1,
        yref: 'paper' as const,
        line: { color: '#5a7266', width: 1, dash: 'dot' as const },
      }));

    const currTime =
      result && result.time_min.length > 0
        ? result.time_min[Math.min(playIdx, result.time_min.length - 1)]
        : null;

    const cursorShape =
      currTime !== null && showBodyAtlas
        ? [
            {
              type: 'line' as const,
              x0: currTime,
              x1: currTime,
              y0: 0,
              y1: 1,
              yref: 'paper' as const,
              line: { color: '#f59e0b', width: 2, dash: 'solid' as const },
            },
          ]
        : [];

    return {
      title: {
        text: compareResult
          ? `${activeSpeciesMeta.name}: Dosage Form Comparison`
          : `${activeSpeciesMeta.name} Time-Course`,
        font: { family: 'Playfair Display, serif', size: 17, color: '#163b2c' },
      },
      xaxis: {
        title: { text: 'Time (minutes)' },
        gridcolor: '#e5efe6',
        zerolinecolor: '#c7decf',
      },
      yaxis: {
        title: { text: `${activeSpeciesMeta.name} (${activeSpeciesMeta.unit})` },
        gridcolor: '#e5efe6',
        zerolinecolor: '#c7decf',
      },
      legend: { orientation: 'h', y: -0.22 },
      shapes: [...doseShapes, ...cursorShape],
      margin: { t: 46, r: 24, b: 72, l: 64 },
    };
  }, [activeSpeciesMeta, compareResult, result, playIdx, showBodyAtlas]);

  // Reaction Flux Plotly Traces
  const fluxTraces = useMemo<Data[]>(() => {
    if (!result) return [];
    const palette = ['#12543b', '#2b8a62', '#c26d1f', '#3b6ea5', '#7c4d99', '#9b2c2c', '#4a6658', '#d97706'];
    return Object.entries(result.flux_series).map(([rid, vals], idx) => {
      const rmeta = model.reactions.find((r) => r.id === rid);
      return {
        x: result.time_min,
        y: vals,
        type: 'scatter',
        mode: 'lines',
        name: rmeta ? rmeta.name : rid,
        line: { color: palette[idx % palette.length], width: 2 },
      };
    });
  }, [result, model.reactions]);

  // Sensitivity Bar Chart
  const sensitivityTraces = useMemo<Data[]>(() => {
    if (!result || result.sensitivity.length === 0) return [];
    const items = [...result.sensitivity].reverse();
    return [
      {
        type: 'bar',
        orientation: 'h',
        y: items.map((s) => s.label),
        x: items.map((s) => s.normalized_sensitivity),
        marker: {
          color: items.map((s) =>
            s.normalized_sensitivity >= 0 ? '#12543b' : '#b45309',
          ),
        },
        hovertemplate: '%{y}<br>Normalized Sensitivity: %{x:.3f}<extra></extra>',
      },
    ];
  }, [result]);

  return (
    <div className="space-y-6">
      {/* Top breadcrumb bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-[#c7decf] text-xs font-semibold text-[#12543b] hover:bg-[#edf6ee] transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Catalog
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="pill-badge text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full">
                {model.domain}
              </span>
              {result?.metrics.validation_r2 !== null && result?.metrics.validation_r2 !== undefined && (
                <span className="text-[11px] font-semibold text-[#12543b] bg-[#d9eddb] px-2.5 py-0.5 rounded-full">
                  Benchmark Fit R² = {result.metrics.validation_r2.toFixed(3)}
                </span>
              )}
            </div>
            <h2 className="font-display text-2xl font-bold text-[#163b2c] mt-0.5">{model.name}</h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={api.getSbmlUrl(model.id)}
            download={`${model.id}.sbml.xml`}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-[#c7decf] text-xs font-semibold text-[#12543b] hover:bg-[#edf6ee] transition"
          >
            <Download className="w-3.5 h-3.5" />
            .SBML
          </a>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!result}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-[#c7decf] text-xs font-semibold text-[#12543b] hover:bg-[#edf6ee] transition disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={handleExportScript}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-[#c7decf] text-xs font-semibold text-[#12543b] hover:bg-[#edf6ee] transition cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" />
            Python (basico)
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-6 items-start">
        {/* LEFT CONTROL PANEL */}
        <aside className="card-surface rounded-2xl p-5 space-y-5">
          <div className="flex items-center gap-2 pb-3 border-b border-[#e5efe6]">
            <Sliders className="w-4 h-4 text-[#12543b]" />
            <h3 className="font-display text-lg font-bold text-[#163b2c]">Dosing &amp; Physiology</h3>
          </div>

          {/* Dose Slider */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-semibold text-[#163b2c]">
              <label htmlFor="dose-slider">Oral Dose Amount</label>
              <span className="font-mono text-[#12543b]">
                {doseAmount} {model.dose_unit}
              </span>
            </div>
            <input
              id="dose-slider"
              type="range"
              min={model.dose_min}
              max={model.dose_max}
              step={model.dose_step}
              value={doseAmount}
              onChange={(e) => setDoseAmount(Number(e.target.value))}
              className="w-full"
            />
            <div className="flex justify-between text-[10px] text-[#5a7266]">
              <span>{model.dose_min}</span>
              <span>Default: {model.default_dose}</span>
              <span>{model.dose_max}</span>
            </div>
          </div>

          {/* Dosage Form */}
          <div className="space-y-1.5">
            <label htmlFor="dosage-form" className="text-xs font-semibold text-[#163b2c]">
              Dosage Form / Food Matrix
            </label>
            <select
              id="dosage-form"
              value={dosageForm}
              onChange={(e) => setDosageForm(e.target.value as DosageForm)}
              className="w-full rounded-xl border border-[#c7decf] bg-[#fbfdf9] px-3 py-2 text-xs text-[#163b2c] focus:outline-none focus:border-[#12543b]"
            >
              {DOSAGE_FORM_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.hint})
                </option>
              ))}
            </select>
          </div>

          {/* Regimen */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-[#163b2c] block">Dosing Regimen</span>
            <div className="grid grid-cols-2 gap-2">
              {(['single', 'repeated'] as RegimenType[]).map((rt) => (
                <button
                  key={rt}
                  type="button"
                  onClick={() => setRegimenType(rt)}
                  className={`py-1.5 px-3 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    regimenType === rt
                      ? 'bg-[#12543b] text-white border-[#12543b]'
                      : 'bg-white text-[#163b2c] border-[#c7decf] hover:bg-[#edf6ee]'
                  }`}
                >
                  {rt === 'single' ? 'Single Bolus' : 'Repeated Doses'}
                </button>
              ))}
            </div>
            {regimenType === 'repeated' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="text-[10px] font-semibold text-[#5a7266]">Doses</label>
                  <input
                    type="number"
                    min={2}
                    max={6}
                    value={doseCount}
                    onChange={(e) => setDoseCount(Math.max(2, Math.min(6, Number(e.target.value))))}
                    className="w-full rounded-lg border border-[#c7decf] px-2.5 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-[#5a7266]">Interval (min)</label>
                  <input
                    type="number"
                    min={30}
                    max={720}
                    step={30}
                    value={doseInterval}
                    onChange={(e) => setDoseInterval(Math.max(30, Number(e.target.value)))}
                    className="w-full rounded-lg border border-[#c7decf] px-2.5 py-1 text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Horizon */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-semibold">
              <span>Simulation Horizon</span>
              <span className="font-mono text-[#12543b]">{horizonMin} min ({(horizonMin / 60).toFixed(1)} h)</span>
            </div>
            <input
              type="range"
              min={120}
              max={1440}
              step={60}
              value={horizonMin}
              onChange={(e) => setHorizonMin(Number(e.target.value))}
              className="w-full"
            />
          </div>

          {/* Human Physiology */}
          <div className="pt-3 border-t border-[#e5efe6] space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-[#397c55]">
              Human Physiological Priors
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-[#5a7266] font-medium">Age (yr)</label>
                <input
                  type="number"
                  min={18}
                  max={90}
                  value={physiology.age}
                  onChange={(e) => setPhysiology({ ...physiology, age: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#5a7266] font-medium">Biological Sex</label>
                <select
                  value={physiology.sex}
                  onChange={(e) => setPhysiology({ ...physiology, sex: e.target.value as SexType })}
                  className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-[#5a7266] font-medium">Weight (kg)</label>
                <input
                  type="number"
                  min={35}
                  max={200}
                  value={physiology.weight_kg}
                  onChange={(e) => setPhysiology({ ...physiology, weight_kg: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#5a7266] font-medium">Height (cm)</label>
                <input
                  type="number"
                  min={130}
                  max={220}
                  value={physiology.height_cm}
                  onChange={(e) => setPhysiology({ ...physiology, height_cm: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#5a7266] font-medium">Activity</label>
                <select
                  value={physiology.activity_level}
                  onChange={(e) =>
                    setPhysiology({ ...physiology, activity_level: e.target.value as ActivityLevel })
                  }
                  className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs"
                >
                  <option value="sedentary">Sedentary</option>
                  <option value="moderate">Moderate</option>
                  <option value="athletic">Athletic</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-[#5a7266] font-medium">State</label>
                <select
                  value={physiology.fasting_state}
                  onChange={(e) =>
                    setPhysiology({ ...physiology, fasting_state: e.target.value as FastingState })
                  }
                  className="w-full rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1.5 text-xs"
                >
                  <option value="fasted">Fasted</option>
                  <option value="fed">Fed</option>
                </select>
              </div>
            </div>
          </div>

          {/* Toggles */}
          <div className="flex flex-col gap-2 text-xs text-[#163b2c]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={runCohort}
                onChange={(e) => setRunCohort(e.target.checked)}
                className="accent-[#12543b]"
              />
              Monte Carlo Virtual Cohort (n=30, 5th–95th %ile)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showBenchmark}
                onChange={(e) => setShowBenchmark(e.target.checked)}
                className="accent-[#12543b]"
              />
              Overlay Published Clinical Benchmark
            </label>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={handleRun}
              disabled={running}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-full bg-[#12543b] hover:bg-[#0e422e] text-white text-sm font-semibold transition shadow-sm disabled:opacity-60 cursor-pointer"
            >
              {running ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Running COPASI...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  Run COPASI Simulation
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleCompareForms}
              disabled={comparing}
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-full bg-[#edf6ee] hover:bg-[#d9eddb] text-[#12543b] border border-[#c7decf] text-xs font-semibold transition disabled:opacity-60 cursor-pointer"
            >
              <GitCompare className="w-3.5 h-3.5" />
              {comparing ? 'Comparing...' : 'Compare Liquid Drink vs. Solid Meal'}
            </button>
          </div>

          {/* Live Derived Physiological Summary */}
          {result && (
            <div className="rounded-xl bg-[#f4f9f3] border border-[#dce8dd] p-3.5 space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#397c55]">
                Derived Scaling (Mifflin-St Jeor · Boer · Nadler)
              </p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-[#5a7266]">BMI</span>
                  <span className="font-semibold">{result.derived_physiology.bmi}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5a7266]">BMR</span>
                  <span className="font-semibold">{result.derived_physiology.bmr_kcal_day} kcal</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5a7266]">Lean Mass</span>
                  <span className="font-semibold">{result.derived_physiology.lean_body_mass_kg} kg</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5a7266]">Plasma Vol.</span>
                  <span className="font-semibold">{result.derived_physiology.plasma_volume_L} L</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5a7266]">Clearance α</span>
                  <span className="font-semibold text-[#12543b]">×{result.derived_physiology.clearance_factor}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5a7266]">Insulin α</span>
                  <span className="font-semibold text-[#12543b]">×{result.derived_physiology.insulin_sensitivity_factor}</span>
                </div>
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT VISUALIZATION STAGE */}
        <div className="space-y-5">
          {/* KPI Row */}
          {result && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              <div className="card-surface rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-[#5a7266] font-semibold">
                  Peak Cmax
                </p>
                <p className="font-display text-2xl font-bold text-[#12543b] mt-1">
                  {result.metrics.cmax}
                  <span className="text-xs font-sans font-normal text-[#5a7266] ml-1">
                    {result.metrics.primary_unit}
                  </span>
                </p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-[#5a7266] font-semibold">
                  Time to Peak (Tmax)
                </p>
                <p className="font-display text-2xl font-bold text-[#12543b] mt-1">
                  {result.metrics.tmax_min}
                  <span className="text-xs font-sans font-normal text-[#5a7266] ml-1">min</span>
                </p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-[#5a7266] font-semibold">
                  Incremental AUC
                </p>
                <p className="font-display text-2xl font-bold text-[#12543b] mt-1">
                  {Math.round(result.metrics.auc).toLocaleString()}
                  <span className="text-[10px] font-sans font-normal text-[#5a7266] ml-1">
                    {result.metrics.auc_unit}
                  </span>
                </p>
              </div>
              <div className="card-surface rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-[#5a7266] font-semibold">
                  Est. Half-Life (t½)
                </p>
                <p className="font-display text-2xl font-bold text-[#12543b] mt-1">
                  {result.metrics.half_life_est_min ?? '—'}
                  {result.metrics.half_life_est_min && (
                    <span className="text-xs font-sans font-normal text-[#5a7266] ml-1">min</span>
                  )}
                </p>
              </div>
            </div>
          )}

          {/* Stage Tabs */}
          <div className="card-surface rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-[#e5efe6]">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'timecourse', label: 'Time-Course & Cohort', icon: Activity },
                  { id: 'fluxes', label: 'Reaction Fluxes & Sensitivity', icon: Sliders },
                  { id: 'docs', label: 'Formulas, SBML & Citations', icon: BookOpen },
                ].map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as 'timecourse' | 'fluxes' | 'docs')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                        activeTab === tab.id
                          ? 'bg-[#12543b] text-white'
                          : 'bg-[#f4f9f3] text-[#163b2c] hover:bg-[#d9eddb]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {activeTab === 'timecourse' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBodyAtlas((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                      showBodyAtlas
                        ? 'bg-[#edf6ee] text-[#12543b] border-[#92c6a0]'
                        : 'bg-white text-[#5a7266] border-[#dce8dd]'
                    }`}
                  >
                    <HeartPulse className="w-3.5 h-3.5" />
                    Body Atlas
                  </button>
                  <span className="text-[11px] font-semibold text-[#5a7266]">Species:</span>
                  <select
                    value={selectedSpecies}
                    onChange={(e) => setSelectedSpecies(e.target.value)}
                    className="rounded-lg border border-[#c7decf] bg-[#fbfdf9] px-2.5 py-1 text-xs font-medium text-[#163b2c]"
                  >
                    {model.species.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.unit})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {activeTab === 'timecourse' && (
              <div className="space-y-4">
                {compareResult && (
                  <div className="flex items-center justify-between rounded-xl bg-[#edf6ee] border border-[#c7decf] px-4 py-2 text-xs text-[#12543b]">
                    <span>
                      Comparing <strong>{compareResult.scenario_a_label}</strong> (Cmax:{' '}
                      {compareResult.scenario_a.metrics.cmax} {compareResult.scenario_a.metrics.primary_unit}) vs.{' '}
                      <strong>{compareResult.scenario_b_label}</strong> (Cmax:{' '}
                      {compareResult.scenario_b.metrics.cmax} {compareResult.scenario_b.metrics.primary_unit})
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompareResult(null)}
                      className="underline font-semibold cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}

                <div
                  className={
                    showBodyAtlas
                      ? 'grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-4 items-stretch'
                      : ''
                  }
                >
                  <div className="min-w-0 flex flex-col justify-center">
                    <PlotlyChart
                      data={timeCourseTraces}
                      layout={timeCourseLayout}
                      className="w-full h-[430px]"
                    />
                  </div>
                  {showBodyAtlas && (
                    <HumanBodyAtlas
                      mode="simulation"
                      isSimulating={running || comparing}
                      organActivity={activeOrganActivity}
                      readouts={atlasReadouts}
                      isPlaying={isPlaying}
                      onTogglePlay={() => setIsPlaying((p) => !p)}
                      onReset={() => {
                        setPlayIdx(0);
                        setIsPlaying(true);
                      }}
                      progress={totalPoints > 1 ? playIdx / (totalPoints - 1) : 0}
                      onSeek={(p) => {
                        if (totalPoints > 1) {
                          setPlayIdx(Math.round(p * (totalPoints - 1)));
                        }
                      }}
                      speed={playSpeed}
                      onSpeedChange={setPlaySpeed}
                    />
                  )}
                </div>

                {result?.benchmark_comparison && !compareResult && (
                  <div className="rounded-xl bg-[#fbfdf9] border border-[#e0ede1] p-3.5 text-xs text-[#4a6658] flex flex-wrap justify-between gap-2">
                    <div>
                      <strong className="text-[#163b2c]">Reference Calibration:</strong>{' '}
                      {result.benchmark_comparison.citation}
                    </div>
                    <div className="font-mono text-[#12543b]">
                      R² = {result.benchmark_comparison.r2.toFixed(3)} · RMSE = {result.benchmark_comparison.rmse}{' '}
                      {result.benchmark_comparison.unit}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'fluxes' && result && (
              <div className="space-y-6">
                <div>
                  <h4 className="font-display text-lg font-bold text-[#163b2c] mb-1">
                    Dynamic Reaction Fluxes
                  </h4>
                  <p className="text-xs text-[#5a7266] mb-2">
                    Instantaneous rates computed directly by COPASI across the simulation horizon.
                  </p>
                  <PlotlyChart
                    data={fluxTraces}
                    layout={{
                      xaxis: { title: { text: 'Time (minutes)' }, gridcolor: '#e5efe6' },
                      yaxis: { title: { text: 'Reaction Flux (model units/min)' }, gridcolor: '#e5efe6' },
                      legend: { orientation: 'h', y: -0.26 },
                      margin: { t: 20, r: 20, b: 86, l: 64 },
                    }}
                    className="w-full h-[330px]"
                  />
                </div>

                <div className="pt-4 border-t border-[#e5efe6]">
                  <h4 className="font-display text-lg font-bold text-[#163b2c] mb-1">
                    Bottleneck &amp; Local Sensitivity Analysis (±5% Parameter Scan)
                  </h4>
                  <p className="text-xs text-[#5a7266] mb-2">
                    Normalized sensitivity of primary species iAUC: forest green bars increase systemic exposure;
                    amber bars reduce exposure (clearance/disposal bottlenecks).
                  </p>
                  <PlotlyChart
                    data={sensitivityTraces}
                    layout={{
                      xaxis: { title: { text: 'Normalized Sensitivity (ΔAUC/AUC) / (Δp/p)' }, gridcolor: '#e5efe6', zerolinecolor: '#163b2c' },
                      margin: { t: 16, r: 24, b: 48, l: 210 },
                    }}
                    className="w-full h-[280px]"
                  />
                </div>
              </div>
            )}

            {activeTab === 'docs' && (
              <div className="space-y-6 text-sm">
                <div>
                  <h4 className="font-display text-lg font-bold text-[#163b2c] mb-1">Biological Rationale</h4>
                  <p className="text-[#4a6658] leading-relaxed">{model.biological_rationale}</p>
                </div>

                <div className="rounded-xl bg-[#f4f9f3] border border-[#dce8dd] p-4 space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#397c55]">
                    Governing Differential Equations
                  </h4>
                  {model.latex_equations.map((eq, i) => (
                    <KatexBlock key={i} latex={eq} />
                  ))}
                </div>

                <div>
                  <h4 className="font-display text-lg font-bold text-[#163b2c] mb-2">
                    SBML Reaction Network &amp; Rate Laws
                  </h4>
                  <div className="overflow-x-auto rounded-xl border border-[#dce8dd]">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#edf6ee] text-[#12543b] uppercase tracking-wider text-[10px]">
                        <tr>
                          <th className="py-2.5 px-3">Reaction</th>
                          <th className="py-2.5 px-3">Stoichiometry</th>
                          <th className="py-2.5 px-3">Rate Law</th>
                          <th className="py-2.5 px-3">Unit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e5efe6]">
                        {model.reactions.map((rxn) => (
                          <tr key={rxn.id} className="bg-white">
                            <td className="py-2 px-3 font-semibold text-[#163b2c]">{rxn.name}</td>
                            <td className="py-2 px-3 font-mono text-[#4a6658]">{rxn.equation}</td>
                            <td className="py-2 px-3 font-mono text-[#12543b]">{rxn.rate_law}</td>
                            <td className="py-2 px-3 text-[#5a7266]">{rxn.unit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <h4 className="font-display text-lg font-bold text-[#163b2c] mb-2">References</h4>
                  <ul className="space-y-1.5 text-xs text-[#4a6658] list-disc pl-5">
                    {model.citations.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
