import React, { useMemo, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

export interface OrganActivity {
  gut: number;
  liver: number;
  plasma: number;
  brain: number;
  muscle: number;
  kidney: number;
}

export interface AtlasReadouts {
  timeMin: number;
  horizonMin: number;
  primaryLabel: string;
  primaryValue: string;
  secondaryLabel?: string;
  secondaryValue?: string;
  doseFormLabel?: string;
}

interface HumanBodyAtlasProps {
  mode: 'hero' | 'simulation';
  isSimulating?: boolean;
  organActivity?: OrganActivity;
  readouts?: AtlasReadouts;
  isPlaying?: boolean;
  onTogglePlay?: () => void;
  onReset?: () => void;
  progress?: number;
  onSeek?: (progress: number) => void;
  speed?: number;
  onSpeedChange?: (speed: number) => void;
  className?: string;
}

const DEFAULT_ACTIVITY: OrganActivity = {
  gut: 0.55,
  liver: 0.45,
  plasma: 0.65,
  brain: 0.48,
  muscle: 0.42,
  kidney: 0.35,
};

// Full end-to-end anatomical vascular paths (viewBox 0 0 360 660)
const PATHS = {
  // Arterial (oxygenated / systemic compound delivery from heart)
  aortaToLegsL:
    'M 183 176 C 185 152, 181 146, 179 162 L 182 220 L 182 316 C 174 334, 160 356, 156 410 L 151 505 L 148 604',
  aortaToLegsR:
    'M 183 176 C 185 152, 181 146, 179 162 L 182 220 L 182 316 C 188 334, 200 356, 204 410 L 209 505 L 212 604',
  heartToBrainL: 'M 180 156 C 176 130, 173 108, 172 78 C 171 62, 166 52, 169 41',
  heartToBrainR: 'M 183 156 C 187 130, 189 108, 189 78 C 190 62, 195 52, 191 41',
  heartToArmL:
    'M 178 158 C 154 148, 126 146, 114 164 L 101 218 L 89 276 L 78 328',
  heartToArmR:
    'M 185 158 C 209 148, 234 146, 246 164 L 259 218 L 271 276 L 282 328',
  heartToLiver: 'M 182 214 C 170 218, 162 220, 154 226',
  heartToGut: 'M 182 238 C 192 246, 198 254, 202 264',
  heartToKidneyL: 'M 182 256 C 170 260, 162 266, 154 270',
  heartToKidneyR: 'M 182 256 C 192 260, 200 266, 206 270',

  // Venous return (deoxygenated return to right atrium at ~173, 174)
  veinLegsL:
    'M 143 604 L 146 505 L 150 408 C 154 358, 166 336, 174 316 L 174 174',
  veinLegsR:
    'M 217 604 L 214 505 L 210 408 C 205 358, 186 336, 174 316 L 174 174',
  veinBrainL: 'M 164 44 C 162 60, 166 86, 168 122 L 173 166',
  veinBrainR: 'M 196 44 C 198 60, 194 86, 191 122 L 175 166',
  veinArmL: 'M 73 326 L 84 274 L 96 216 L 109 162 C 122 142, 150 144, 173 164',
  veinArmR: 'M 287 326 L 276 274 L 264 216 L 251 162 C 238 142, 208 144, 175 164',
  // Hepatic portal vein (oral GI absorption -> Liver -> IVC -> Heart)
  giPortalToHeart:
    'M 198 274 C 198 258, 188 242, 174 236 C 164 232, 158 228, 155 224 C 162 214, 170 202, 174 188 L 174 174',
};

const ORGAN_LABELS: Record<keyof OrganActivity, { title: string; role: string }> = {
  brain: { title: 'Brain / CNS', role: 'Cerebral perfusion & receptor target' },
  plasma: { title: 'Heart & Arterial Tree', role: 'Systemic distribution & Cmax exposure' },
  liver: { title: 'Liver', role: 'First-pass metabolism, glycogen & urea' },
  gut: { title: 'Stomach & GI Tract', role: 'Dosage-form emptying & absorption' },
  muscle: { title: 'Skeletal Muscle', role: 'mTORC1 synthesis & GLUT4 uptake' },
  kidney: { title: 'Kidneys', role: 'Renal filtration & clearance' },
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

export const HumanBodyAtlas: React.FC<HumanBodyAtlasProps> = ({
  mode,
  isSimulating = false,
  organActivity,
  readouts,
  isPlaying = false,
  onTogglePlay,
  onReset,
  progress = 0,
  onSeek,
  speed = 1,
  onSpeedChange,
  className = '',
}) => {
  const [hoveredOrgan, setHoveredOrgan] = useState<keyof OrganActivity | null>(null);

  const act = useMemo<OrganActivity>(() => {
    const src = organActivity ?? DEFAULT_ACTIVITY;
    return {
      gut: clamp01(src.gut),
      liver: clamp01(src.liver),
      plasma: clamp01(src.plasma),
      brain: clamp01(src.brain),
      muscle: clamp01(src.muscle),
      kidney: clamp01(src.kidney),
    };
  }, [organActivity]);

  // Speed factor scales up noticeably during live COPASI solve
  const durScale = isSimulating ? 0.45 : mode === 'hero' ? 1.0 : 0.85 - 0.3 * act.plasma;
  const d = (baseSec: number) => `${(baseSec * durScale).toFixed(2)}s`;

  const statusText = isSimulating
    ? 'Simulating In Silico Kinetics...'
    : mode === 'hero'
      ? 'Live Whole-Body Circulation'
      : isPlaying
        ? 'Playing Kinetic Trajectory'
        : 'Trajectory Paused';

  const statusColor = isSimulating
    ? 'bg-amber-100 text-amber-900 border-amber-300'
    : 'bg-[#edf6ee] text-[#12543b] border-[#c7decf]';

  const activeDotColor = isSimulating ? 'bg-amber-500 animate-ping' : 'bg-[#1f8a57] animate-pulse';

  return (
    <div
      className={`rounded-2xl border border-[#d5e5d8] bg-gradient-to-b from-white via-[#f9fcf7] to-[#f1f8ef] p-4 flex flex-col ${className}`}
    >
      {/* Top Status Bar */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <span
          className={`inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${statusColor}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${activeDotColor}`} />
          {statusText}
        </span>
        {readouts && (
          <span className="font-mono text-[11px] font-semibold text-[#12543b] bg-white border border-[#dce8dd] px-2 py-0.5 rounded-full">
            t = {Math.round(readouts.timeMin)} / {Math.round(readouts.horizonMin)} min
          </span>
        )}
      </div>

      {/* Main Full-Body Circulatory SVG */}
      <div className="relative flex-1 flex items-center justify-center min-h-[340px]">
        <svg
          viewBox="0 0 360 660"
          className="w-full max-w-[290px] h-auto select-none drop-shadow-[0_12px_26px_rgba(18,84,59,0.08)]"
          role="img"
          aria-label="Animated full-body human circulatory and metabolic system"
        >
          <defs>
            <linearGradient id="bodyFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#eff7ee" />
              <stop offset="55%" stopColor="#e2f0e2" />
              <stop offset="100%" stopColor="#d3e6d6" />
            </linearGradient>
            <radialGradient id="plasmaAura" cx="50%" cy="30%" r="55%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.08 + act.plasma * 0.24} />
              <stop offset="55%" stopColor="#c94a38" stopOpacity={0.04 + act.plasma * 0.14} />
              <stop offset="100%" stopColor="#f8fbf5" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="glowAmber" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="glowBrain" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#e11d48" stopOpacity={0.2 + act.brain * 0.65} />
              <stop offset="100%" stopColor="#e11d48" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="glowLiver" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#b45309" stopOpacity={0.2 + act.liver * 0.6} />
              <stop offset="100%" stopColor="#b45309" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="glowGut" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#16a34a" stopOpacity={0.18 + act.gut * 0.62} />
              <stop offset="100%" stopColor="#16a34a" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="glowMuscle" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#0f766e" stopOpacity={0.12 + act.muscle * 0.52} />
              <stop offset="100%" stopColor="#0f766e" stopOpacity="0" />
            </radialGradient>
            <filter id="softGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle scientific halo rings */}
          <g className="atlas-halo-spin" opacity="0.45">
            <circle cx="180" cy="300" r="142" fill="none" stroke="#9ac7a6" strokeWidth="1" strokeDasharray="4 6" />
            <circle cx="180" cy="300" r="168" fill="none" stroke="#c3dec8" strokeWidth="0.8" />
          </g>
          <ellipse cx="180" cy="240" rx="132" ry="185" fill="url(#plasmaAura)" />

          {/* Full Human Body Silhouette */}
          <g fill="url(#bodyFill)" stroke="#7aa888" strokeWidth="1.5" strokeLinejoin="round">
            {/* Head */}
            <ellipse cx="180" cy="54" rx="28" ry="34" />
            {/* Neck + Torso + Arms + Legs single smooth anatomical contour */}
            <path d="
              M 164 84
              L 164 108
              C 146 116, 114 124, 102 142
              C 92 158, 86 196, 79 238
              L 68 294
              C 64 312, 62 328, 69 342
              C 74 352, 82 352, 85 338
              L 93 302
              L 106 238
              L 122 184
              L 128 242
              C 130 264, 134 276, 132 298
              C 128 320, 125 336, 128 366
              L 134 452
              L 138 548
              L 137 604
              C 126 616, 124 630, 140 632
              L 160 632
              C 168 630, 166 616, 162 602
              L 166 530
              L 172 440
              L 180 356
              L 188 440
              L 194 530
              L 198 602
              C 194 616, 192 630, 200 632
              L 220 632
              C 236 630, 234 616, 223 604
              L 222 548
              L 226 452
              L 232 366
              C 235 336, 232 320, 228 298
              C 226 276, 230 264, 232 242
              L 238 184
              L 254 238
              L 267 302
              L 275 338
              C 278 352, 286 352, 291 342
              C 298 328, 296 312, 292 294
              L 281 238
              C 274 196, 268 158, 258 142
              C 246 124, 214 116, 196 108
              L 196 84
              Z
            " />
          </g>

          {/* Subtle Skeletal Muscle Region Glows (Biceps, Quads, Calves) */}
          <g
            opacity={0.3 + act.muscle * 0.7}
            className="cursor-pointer transition-opacity duration-300"
            onMouseEnter={() => setHoveredOrgan('muscle')}
            onMouseLeave={() => setHoveredOrgan(null)}
          >
            <ellipse cx="105" cy="196" rx="9" ry="22" transform="rotate(14 105 196)" fill="url(#glowMuscle)" />
            <ellipse cx="255" cy="196" rx="9" ry="22" transform="rotate(-14 255 196)" fill="url(#glowMuscle)" />
            <ellipse cx="151" cy="404" rx="14" ry="38" fill="url(#glowMuscle)" />
            <ellipse cx="209" cy="404" rx="14" ry="38" fill="url(#glowMuscle)" />
            <ellipse cx="149" cy="518" rx="9" ry="28" fill="url(#glowMuscle)" />
            <ellipse cx="211" cy="518" rx="9" ry="28" fill="url(#glowMuscle)" />
          </g>

          {/* Lungs (subtle background parenchyma) */}
          <g opacity="0.38">
            <path
              d="M 171 146 C 154 142, 138 156, 137 182 C 136 198, 146 206, 162 204 C 169 202, 173 190, 173 176 Z"
              fill="#b9dbc4"
              stroke="#6c9e7e"
              strokeWidth="0.9"
            />
            <path
              d="M 189 146 C 206 142, 222 156, 223 182 C 224 198, 214 206, 198 204 C 191 202, 187 190, 187 176 Z"
              fill="#b9dbc4"
              stroke="#6c9e7e"
              strokeWidth="0.9"
            />
          </g>

          {/* ==================== VENOUS RETURN TREE (TEAL/BLUE) ==================== */}
          <g fill="none" stroke="#2a6f8e" strokeLinecap="round" strokeLinejoin="round" opacity="0.72">
            <path d={PATHS.veinLegsL} strokeWidth="2.4" />
            <path d={PATHS.veinLegsR} strokeWidth="2.4" />
            <path d={PATHS.veinBrainL} strokeWidth="2" />
            <path d={PATHS.veinBrainR} strokeWidth="2" />
            <path d={PATHS.veinArmL} strokeWidth="2" />
            <path d={PATHS.veinArmR} strokeWidth="2" />
            <path d={PATHS.giPortalToHeart} strokeWidth="2.6" stroke="#0e7490" />
          </g>
          {/* Animated Venous Dashes */}
          <g fill="none" stroke="#7dd3fc" strokeWidth="1.2" className="atlas-dash-venous" opacity="0.65">
            <path d={PATHS.veinLegsL} />
            <path d={PATHS.veinLegsR} />
            <path d={PATHS.veinArmL} />
            <path d={PATHS.veinArmR} />
            <path d={PATHS.veinBrainL} />
            <path d={PATHS.veinBrainR} />
          </g>

          {/* ==================== ARTERIAL SYSTEM (CRIMSON / AMBER) ==================== */}
          <g
            fill="none"
            stroke="#c94a38"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.78 + act.plasma * 0.22}
          >
            <path d={PATHS.aortaToLegsL} strokeWidth="2.8" />
            <path d={PATHS.aortaToLegsR} strokeWidth="2.8" />
            <path d={PATHS.heartToBrainL} strokeWidth="2.2" />
            <path d={PATHS.heartToBrainR} strokeWidth="2.2" />
            <path d={PATHS.heartToArmL} strokeWidth="2.1" />
            <path d={PATHS.heartToArmR} strokeWidth="2.1" />
            <path d={PATHS.heartToLiver} strokeWidth="1.8" />
            <path d={PATHS.heartToGut} strokeWidth="1.8" />
            <path d={PATHS.heartToKidneyL} strokeWidth="1.8" />
            <path d={PATHS.heartToKidneyR} strokeWidth="1.8" />
          </g>
          {/* Animated Arterial Flow Dashes */}
          <g fill="none" stroke="#fde68a" strokeWidth="1.2" className="atlas-dash-arterial" opacity={0.45 + act.plasma * 0.45}>
            <path d={PATHS.aortaToLegsL} />
            <path d={PATHS.aortaToLegsR} />
            <path d={PATHS.heartToArmL} />
            <path d={PATHS.heartToArmR} />
            <path d={PATHS.heartToBrainL} />
            <path d={PATHS.heartToBrainR} />
          </g>

          {/* ==================== ORGANS WITH LIVE ACTIVITY GLOW ==================== */}
          {/* Brain / CNS */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setHoveredOrgan('brain')}
            onMouseLeave={() => setHoveredOrgan(null)}
          >
            <circle cx="180" cy="42" r="26" fill="url(#glowBrain)" />
            <path
              d="M 164 46 C 159 38, 165 26, 178 27 C 180 27, 180 30, 180 30 C 180 30, 180 27, 182 27 C 195 26, 201 38, 196 46 C 195 54, 186 58, 180 54 C 174 58, 165 54, 164 46 Z"
              fill={act.brain > 0.55 ? '#f43f5e' : '#e07a84'}
              fillOpacity={0.55 + act.brain * 0.45}
              stroke="#9f1239"
              strokeWidth="1.1"
            />
          </g>

          {/* Liver */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setHoveredOrgan('liver')}
            onMouseLeave={() => setHoveredOrgan(null)}
          >
            <circle cx="155" cy="226" r="24" fill="url(#glowLiver)" />
            <path
              d="M 136 218 C 142 208, 168 206, 177 215 C 180 220, 168 232, 152 240 C 138 246, 132 230, 136 218 Z"
              fill="#b45309"
              fillOpacity={0.45 + act.liver * 0.52}
              stroke="#78350f"
              strokeWidth="1.1"
            />
          </g>

          {/* Stomach & GI Tract */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setHoveredOrgan('gut')}
            onMouseLeave={() => setHoveredOrgan(null)}
          >
            <circle cx="195" cy="256" r="28" fill="url(#glowGut)" />
            {/* Stomach J-shape */}
            <path
              d="M 183 220 C 198 214, 214 224, 212 238 C 210 248, 198 250, 192 244 C 188 240, 186 232, 183 220 Z"
              fill="#15803d"
              fillOpacity={0.35 + act.gut * 0.6}
              stroke="#14532d"
              strokeWidth="1.1"
            />
            {/* Coiled Intestine */}
            <path
              d="M 164 256 C 176 250, 206 250, 212 260 C 216 268, 164 268, 166 278 C 168 286, 212 284, 206 294 C 198 302, 170 298, 166 290"
              fill="none"
              stroke="#16a34a"
              strokeOpacity={0.4 + act.gut * 0.58}
              strokeWidth="7"
              strokeLinecap="round"
            />
          </g>

          {/* Kidneys */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setHoveredOrgan('kidney')}
            onMouseLeave={() => setHoveredOrgan(null)}
          >
            <ellipse
              cx="153"
              cy="272"
              rx="6.5"
              ry="10.5"
              transform="rotate(-10 153 272)"
              fill="#0d9488"
              fillOpacity={0.4 + act.kidney * 0.55}
              stroke="#115e59"
              strokeWidth="1"
            />
            <ellipse
              cx="207"
              cy="272"
              rx="6.5"
              ry="10.5"
              transform="rotate(10 207 272)"
              fill="#0d9488"
              fillOpacity={0.4 + act.kidney * 0.55}
              stroke="#115e59"
              strokeWidth="1"
            />
          </g>

          {/* Heart (Pulsing Lub-Dub) */}
          <g
            className={`cursor-pointer ${isSimulating ? 'atlas-heart-fast' : 'atlas-heart-pulse'}`}
            onMouseEnter={() => setHoveredOrgan('plasma')}
            onMouseLeave={() => setHoveredOrgan(null)}
          >
            <path
              d="M 183 190 C 170 181, 168 168, 177 166 C 181 165, 183 169, 183 169 C 183 169, 186 165, 190 166 C 199 168, 196 181, 183 190 Z"
              fill="#b91c1c"
              stroke="#7f1d1d"
              strokeWidth="1.2"
              filter="url(#softGlow)"
            />
          </g>

          {/* ==================== END-TO-END CIRCULATING PARTICLES ==================== */}
          <g filter="url(#softGlow)">
            {/* Oral GI -> Portal Vein -> Liver -> Heart (Amber Bioactive Compound) */}
            {[0, 0.5].map((frac, i) => (
              <circle key={`gi-${i}`} r="3.4" fill="#f59e0b" opacity={0.5 + act.gut * 0.5}>
                <animateMotion
                  path={PATHS.giPortalToHeart}
                  dur={d(2.6)}
                  begin={`-${(2.6 * frac).toFixed(2)}s`}
                  repeatCount="indefinite"
                />
              </circle>
            ))}

            {/* Arterial -> Brain */}
            <circle r="2.8" fill="#fef08a">
              <animateMotion path={PATHS.heartToBrainL} dur={d(1.7)} repeatCount="indefinite" />
            </circle>
            <circle r="2.8" fill="#fef08a">
              <animateMotion path={PATHS.heartToBrainR} dur={d(1.7)} begin="-0.85s" repeatCount="indefinite" />
            </circle>

            {/* Arterial -> Arms -> Hands */}
            <circle r="2.8" fill="#fbbf24">
              <animateMotion path={PATHS.heartToArmL} dur={d(2.5)} repeatCount="indefinite" />
            </circle>
            <circle r="2.8" fill="#fbbf24">
              <animateMotion path={PATHS.heartToArmR} dur={d(2.5)} begin="-1.1s" repeatCount="indefinite" />
            </circle>

            {/* Arterial -> Full Legs -> Feet */}
            {[0, 0.5].map((frac, i) => (
              <circle key={`legL-${i}`} r="3.0" fill="#fbbf24">
                <animateMotion
                  path={PATHS.aortaToLegsL}
                  dur={d(3.8)}
                  begin={`-${(3.8 * frac).toFixed(2)}s`}
                  repeatCount="indefinite"
                />
              </circle>
            ))}
            {[0.25, 0.75].map((frac, i) => (
              <circle key={`legR-${i}`} r="3.0" fill="#fbbf24">
                <animateMotion
                  path={PATHS.aortaToLegsR}
                  dur={d(3.8)}
                  begin={`-${(3.8 * frac).toFixed(2)}s`}
                  repeatCount="indefinite"
                />
              </circle>
            ))}

            {/* Venous Return -> Heart */}
            <circle r="2.4" fill="#38bdf8">
              <animateMotion path={PATHS.veinLegsL} dur={d(4.1)} begin="-0.6s" repeatCount="indefinite" />
            </circle>
            <circle r="2.4" fill="#38bdf8">
              <animateMotion path={PATHS.veinLegsR} dur={d(4.1)} begin="-2.3s" repeatCount="indefinite" />
            </circle>
            <circle r="2.2" fill="#7dd3fc">
              <animateMotion path={PATHS.veinArmL} dur={d(2.9)} begin="-0.8s" repeatCount="indefinite" />
            </circle>
            <circle r="2.2" fill="#7dd3fc">
              <animateMotion path={PATHS.veinArmR} dur={d(2.9)} begin="-1.9s" repeatCount="indefinite" />
            </circle>
            <circle r="2.2" fill="#7dd3fc">
              <animateMotion path={PATHS.veinBrainL} dur={d(2.0)} begin="-0.5s" repeatCount="indefinite" />
            </circle>
          </g>
        </svg>

        {/* Hover Organ Tooltip */}
        {hoveredOrgan && (
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-[#163b2c]/95 text-white text-[11px] px-3 py-1.5 rounded-xl shadow-md pointer-events-none whitespace-nowrap">
            <strong>{ORGAN_LABELS[hoveredOrgan].title}:</strong> {ORGAN_LABELS[hoveredOrgan].role}{' '}
            <span className="text-[#a7f3d0] font-mono ml-1">{Math.round(act[hoveredOrgan] * 100)}%</span>
          </div>
        )}
      </div>

      {/* Live Readout Pills */}
      {readouts && (
        <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-[#e5efe6] text-[11px]">
          <div className="rounded-lg bg-white border border-[#e0ede1] px-2.5 py-1.5">
            <p className="text-[10px] text-[#5a7266] truncate">{readouts.primaryLabel}</p>
            <p className="font-mono font-bold text-[#12543b] truncate">{readouts.primaryValue}</p>
          </div>
          {readouts.secondaryLabel && (
            <div className="rounded-lg bg-white border border-[#e0ede1] px-2.5 py-1.5">
              <p className="text-[10px] text-[#5a7266] truncate">{readouts.secondaryLabel}</p>
              <p className="font-mono font-bold text-[#12543b] truncate">{readouts.secondaryValue}</p>
            </div>
          )}
        </div>
      )}

      {/* Playback Scrubber Controls (Simulation Mode) */}
      {mode === 'simulation' && onTogglePlay && onSeek && (
        <div className="mt-3 pt-2.5 border-t border-[#e5efe6] space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              className="w-7 h-7 rounded-full bg-[#12543b] hover:bg-[#0e422e] text-white flex items-center justify-center transition cursor-pointer shrink-0"
              aria-label={isPlaying ? 'Pause simulation playback' : 'Play simulation playback'}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={onReset}
              className="w-7 h-7 rounded-full bg-white border border-[#c7decf] hover:bg-[#edf6ee] text-[#12543b] flex items-center justify-center transition cursor-pointer shrink-0"
              aria-label="Restart playback"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(progress * 100)}
              onChange={(e) => onSeek(Number(e.target.value) / 100)}
              className="flex-1"
              aria-label="Simulation timeline scrubber"
            />
            {onSpeedChange && (
              <button
                type="button"
                onClick={() => onSpeedChange(speed === 1 ? 2 : speed === 2 ? 0.5 : 1)}
                className="font-mono text-[10px] font-bold px-2 py-1 rounded-full bg-white border border-[#c7decf] text-[#12543b] cursor-pointer shrink-0"
              >
                {speed}×
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Legend */}
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 mt-2.5 pt-2 border-t border-[#e5efe6] text-[10px] text-[#5a7266]">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#c94a38]" /> Arterial Delivery
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#2a6f8e]" /> Venous Return
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#f59e0b]" /> Active Compound
        </span>
      </div>
    </div>
  );
};
