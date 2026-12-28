import React from 'react';
import { Activity, ArrowRight, CheckCircle2, FlaskConical, Layers, Sparkles } from 'lucide-react';
import type { ModelMetadata } from '../types';
import { HumanBodyAtlas } from './HumanBodyAtlas';

interface CatalogViewProps {
  models: ModelMetadata[];
  loading: boolean;
  onSelectModel: (modelId: string, mode: 'preview' | 'simulate') => void;
  onOpenCustomLab: () => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  models,
  loading,
  onSelectModel,
  onOpenCustomLab,
}) => {
  return (
    <div className="space-y-8">
      {/* Hero Banner with Full-Body Circulatory Animation */}
      <section
        className="rounded-3xl border border-[#d5e5d8] p-7 md:p-9 relative overflow-hidden"
        style={{
          background:
            'radial-gradient(circle at 86% 24%, #d9eddb 0%, rgba(217,237,219,0) 48%), linear-gradient(125deg, #ffffff 0%, #f8fbf5 60%, #eef7ee 100%)',
        }}
      >
        <div className="grid grid-cols-1 lg:grid-cols-[1.12fr_0.88fr] gap-8 items-center">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 pill-badge rounded-full px-3.5 py-1 text-xs font-semibold tracking-wider uppercase">
              <Sparkles className="w-3.5 h-3.5" />
              SBML Level 3 · COPASI (basico) · In Silico Validation
            </div>
            <h2 className="text-3xl md:text-5xl font-bold tracking-tight text-[#163b2c] leading-[1.12]">
              Test doses, matrices &amp; human physiology <span className="text-[#25754e]">before the lab.</span>
            </h2>
            <p className="text-[#4a6658] text-base md:text-lg leading-relaxed">
              An open computational systems biology workbench coupling dosage-form absorption kinetics with
              SBML/COPASI metabolic networks, physiological priors (age, BMI, lean mass, activity), virtual
              population uncertainty bands, and local bottleneck sensitivity analysis.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              {models[0] && (
                <button
                  type="button"
                  onClick={() => onSelectModel(models[0].id, 'preview')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#12543b] hover:bg-[#0e422e] text-white text-sm font-semibold transition shadow-sm cursor-pointer"
                >
                  Preview Whey Protein Model
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onOpenCustomLab}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white hover:bg-[#edf6ee] text-[#12543b] border border-[#c7decf] text-sm font-semibold transition cursor-pointer"
              >
                <FlaskConical className="w-4 h-4" />
                Upload Your Own .SBML / .CPS
              </button>
            </div>

            {/* Highlights strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6 pt-6 border-t border-[#d5e5d8]/80">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-xl bg-[#d9eddb] text-[#12543b]">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#163b2c]">Two-Layer PBPK</p>
                  <p className="text-xs text-[#5a7266]">GI matrix to systemic SBML kinetics.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-xl bg-[#d9eddb] text-[#12543b]">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#163b2c]">Cohort Bands</p>
                  <p className="text-xs text-[#5a7266]">Monte Carlo 5th–95th %ile variability.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-xl bg-[#d9eddb] text-[#12543b]">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#163b2c]">Benchmark Fit</p>
                  <p className="text-xs text-[#5a7266]">Human curves with R² &amp; RMSE.</p>
                </div>
              </div>
            </div>
          </div>

          <HumanBodyAtlas mode="hero" className="shadow-sm" />
        </div>
      </section>

      {/* Catalog Grid */}
      <div>
        <div className="flex items-end justify-between mb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#397c55]">Curated Model Catalog</p>
            <h3 className="text-2xl font-bold text-[#163b2c] mt-1">Zero-Wait Precomputed &amp; Live Models</h3>
          </div>
          <span className="text-xs text-[#5a7266] font-medium">
            {models.length} SBML L3V1 models ready
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="card-surface rounded-2xl p-6 animate-pulse h-72" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {models.map((m) => (
              <article
                key={m.id}
                className="card-surface rounded-2xl p-6 flex flex-col justify-between hover:border-[#92c6a0] transition group"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="pill-badge text-[11px] font-semibold px-2.5 py-0.5 rounded-full">
                      {m.domain}
                    </span>
                    <span className="text-[11px] font-mono text-[#5a7266] bg-[#f4f8f3] border border-[#dce8dd] px-2 py-0.5 rounded-full">
                      SBML {m.sbml_level}
                    </span>
                  </div>

                  <h4 className="font-display text-xl font-bold text-[#163b2c] leading-snug group-hover:text-[#12543b]">
                    {m.name}
                  </h4>

                  <p className="text-sm text-[#526c5f] leading-relaxed">{m.tagline}</p>

                  <div className="grid grid-cols-3 gap-2 pt-2">
                    <div className="rounded-xl bg-[#f4f9f3] border border-[#e0ede1] px-2.5 py-2 text-center">
                      <p className="text-sm font-bold text-[#12543b]">{m.species.length}</p>
                      <p className="text-[10px] uppercase tracking-wider text-[#5a7266]">Species</p>
                    </div>
                    <div className="rounded-xl bg-[#f4f9f3] border border-[#e0ede1] px-2.5 py-2 text-center">
                      <p className="text-sm font-bold text-[#12543b]">{m.reactions.length}</p>
                      <p className="text-[10px] uppercase tracking-wider text-[#5a7266]">Reactions</p>
                    </div>
                    <div className="rounded-xl bg-[#edf6ee] border border-[#c7decf] px-2.5 py-2 text-center">
                      <p className="text-sm font-bold text-[#12543b]">
                        {m.validation_r2 !== null ? m.validation_r2.toFixed(2) : '—'}
                      </p>
                      <p className="text-[10px] uppercase tracking-wider text-[#397c55]">Fit R²</p>
                    </div>
                  </div>
                </div>

                <div className="pt-5 mt-5 border-t border-[#e5efe6] flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onSelectModel(m.id, 'preview')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#12543b] hover:bg-[#0e422e] text-white text-xs font-semibold transition cursor-pointer"
                  >
                    Instant Preview
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectModel(m.id, 'simulate')}
                    className="px-4 py-2 rounded-full bg-white hover:bg-[#edf6ee] text-[#12543b] border border-[#c7decf] text-xs font-semibold transition cursor-pointer"
                  >
                    Customize
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
