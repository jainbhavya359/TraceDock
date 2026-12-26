import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

/**
 * Semicircular radial tick gauge directly inspired by the obsidian health
 * tracker hero card — displays the real computed 0–100 telemetry health score.
 */
export function HealthGaugeCard({
  score,
  tier,
  statusLabel,
  successRate,
  windowLabel,
  summaryText,
  apiHref,
  errorsHref
}: {
  score: number | null;
  tier: string;
  statusLabel: string;
  successRate: number;
  windowLabel: string;
  summaryText: string;
  apiHref: string;
  errorsHref: string;
}) {
  const totalTicks = 48;
  const cx = 140;
  const cy = 128;
  const innerR = 86;
  const outerR = 99;
  const startDeg = 188;
  const sweepDeg = 164; // Semicircle slightly raised

  const activeFraction = score !== null ? Math.max(0, Math.min(1, score / 100)) : 0;
  const activeCount = Math.round(activeFraction * totalTicks);
  // Subtle harmonic peak around the active edge matching the tactile reference gauge
  const accentColor =
    score === null
      ? "#8a867e"
      : score >= 80
        ? "#f0b0a1"
        : score >= 55
          ? "#5b9cf6"
          : "#ff7a6b";

  return (
    <div className="td-obsidian-card flex h-full flex-col justify-between p-6 md:p-7">
      {/* Header row with floating circular cream arrow button */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[19px] font-semibold tracking-tight text-[#f7f5f0]">
            Health tracker score
          </h2>
          <p className="mt-1 text-[12px] text-[#a6a098]">
            Based on {windowLabel} telemetry · {statusLabel}
          </p>
        </div>

        <Link
          href={apiHref}
          aria-label="Open API & Traces"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f5f3ee] text-[#141210] transition-transform hover:scale-105"
        >
          <ArrowUpRight className="h-4.5 w-4.5" strokeWidth={2.2} />
        </Link>
      </div>

      {/* Radial tick arc + big centered score */}
      <div className="relative mx-auto my-2 flex w-full max-w-[300px] flex-col items-center">
        <svg viewBox="0 0 280 156" className="w-full overflow-visible" aria-hidden="true">
          <defs>
            <radialGradient id="tdGaugeGlow" cx="50%" cy="62%" r="48%">
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx={cx} cy={cy - 18} r={96} fill="url(#tdGaugeGlow)" />

          {Array.from({ length: totalTicks }).map((_, i) => {
            const t = i / (totalTicks - 1);
            const deg = startDeg + t * sweepDeg;
            const rad = (deg * Math.PI) / 180;
            const isActive = i < activeCount;

            // Gentle waveform lift in the middle active zone like the reference
            const centerWave =
              isActive && i >= Math.max(0, activeCount - 16)
                ? 4 + ((i * 7) % 10)
                : 0;
            const r1 = innerR;
            const r2 = outerR + centerWave;

            const x1 = cx + r1 * Math.cos(rad);
            const y1 = cy + r1 * Math.sin(rad);
            const x2 = cx + r2 * Math.cos(rad);
            const y2 = cy + r2 * Math.sin(rad);

            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isActive ? accentColor : "rgba(255,255,255,0.2)"}
                strokeWidth={isActive ? 2.8 : 1.5}
                strokeLinecap="round"
                opacity={isActive ? 0.95 : 0.6}
              />
            );
          })}
        </svg>

        <div className="pointer-events-none absolute top-[54%] flex -translate-y-1/2 flex-col items-center">
          <span
            className="text-[12px] font-semibold tracking-wide"
            style={{ color: accentColor }}
          >
            {statusLabel}
          </span>
          <div className="mt-0.5 flex items-baseline gap-1 tabular-nums">
            <span className="text-[52px] leading-none font-bold tracking-tight text-[#f7f5f0]">
              {score !== null ? score : "—"}
            </span>
            {score !== null ? (
              <span className="text-[15px] font-medium text-[#b5afa7]">pts</span>
            ) : null}
          </div>
        </div>
      </div>

      <p className="mx-auto mb-5 max-w-md text-center text-[12px] leading-relaxed text-[#b7b1a8]">
        {summaryText}
      </p>

      {/* Dual dark pill buttons inside hero card (exact Image 2 rhythm) */}
      <div className="grid grid-cols-2 gap-3">
        <Link
          href={apiHref}
          className="rounded-full bg-white/10 py-3 text-center text-[13px] font-semibold text-[#f7f5f0] backdrop-blur transition-colors hover:bg-white/18"
        >
          Inspect API
        </Link>
        <Link
          href={errorsHref}
          className="rounded-full bg-white/10 py-3 text-center text-[13px] font-semibold text-[#f7f5f0] backdrop-blur transition-colors hover:bg-white/18"
        >
          Triage errors
        </Link>
      </div>

      {/* Slim bottom progress tier bar */}
      <div className="mt-5 flex items-center gap-3">
        <span className="shrink-0 text-[11px] font-semibold text-[#e6e2da]">{tier}</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/12">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${score !== null ? Math.max(4, score) : 0}%`,
              backgroundColor: accentColor
            }}
          />
        </div>
        <span className="shrink-0 font-mono text-[11px] text-[#b7b1a8] tabular-nums">
          {score !== null ? `${successRate.toFixed(1)}% ok` : "no data"}
        </span>
      </div>
    </div>
  );
}
