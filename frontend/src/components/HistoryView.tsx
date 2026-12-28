import React, { useEffect, useState } from 'react';
import { Clock, Database, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { RunsResponse } from '../types';

interface HistoryViewProps {
  refreshTrigger: number;
  onInspectRun: (runId: number) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ refreshTrigger, onInspectRun }) => {
  const [data, setData] = useState<RunsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.listRuns());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshTrigger]);

  const usedMb = data ? (data.storage_used_bytes / (1024 * 1024)).toFixed(2) : '0.00';
  const quotaMb = data ? (data.storage_quota_bytes / (1024 * 1024)).toFixed(0) : '50';
  const pct = data
    ? Math.min(100, (data.storage_used_bytes / Math.max(1, data.storage_quota_bytes)) * 100)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#397c55]">
            Reproducible Workspace
          </p>
          <h2 className="font-display text-3xl font-bold text-[#163b2c] mt-1">
            Simulation History &amp; Storage Quota
          </h2>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white border border-[#c7decf] text-xs font-semibold text-[#12543b] hover:bg-[#edf6ee] transition cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Quota Card */}
      <div className="card-surface rounded-2xl p-5 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-[#163b2c]">
          <span className="inline-flex items-center gap-2">
            <Database className="w-4 h-4 text-[#12543b]" />
            Workspace Upload Quota
          </span>
          <span className="font-mono text-[#12543b]">
            {usedMb} MB / {quotaMb} MB
          </span>
        </div>
        <div className="h-2.5 rounded-full bg-[#edf6ee] overflow-hidden border border-[#dce8dd]">
          <div
            className="h-full bg-[#12543b] transition-all"
            style={{ width: `${Math.max(pct, 1)}%` }}
          />
        </div>
      </div>

      {/* History Table */}
      <div className="card-surface rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <Clock className="w-4 h-4 text-[#12543b]" />
          <h3 className="font-display text-lg font-bold text-[#163b2c]">Recent COPASI Runs</h3>
        </div>

        {loading ? (
          <p className="text-sm text-[#5a7266] py-6">Loading workspace history...</p>
        ) : !data || data.runs.length === 0 ? (
          <p className="text-sm text-[#5a7266] py-6">
            No saved simulation runs yet. Run any curated model to log parameters, Cmax, Tmax, and AUC here.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#dce8dd]">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#edf6ee] text-[#12543b] text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3">Run #</th>
                  <th className="py-2.5 px-3">Model</th>
                  <th className="py-2.5 px-3">Dose &amp; Form</th>
                  <th className="py-2.5 px-3">Cmax</th>
                  <th className="py-2.5 px-3">Tmax</th>
                  <th className="py-2.5 px-3">iAUC</th>
                  <th className="py-2.5 px-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e5efe6]">
                {data.runs.map((r) => (
                  <tr key={r.id} className="bg-white hover:bg-[#fbfdf9]">
                    <td className="py-2.5 px-3 font-mono text-[#5a7266]">#{r.id}</td>
                    <td className="py-2.5 px-3 font-semibold text-[#163b2c]">{r.model_name}</td>
                    <td className="py-2.5 px-3 text-[#4a6658]">
                      {r.dose_amount} · {r.dosage_form.replace('_', ' ')} ({r.regimen_type})
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#12543b]">
                      {r.cmax} {r.dose_unit}
                    </td>
                    <td className="py-2.5 px-3 font-mono">{r.tmax_min} min</td>
                    <td className="py-2.5 px-3 font-mono">{Math.round(r.auc).toLocaleString()}</td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => onInspectRun(r.id)}
                        className="text-[#12543b] hover:underline font-semibold cursor-pointer"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
