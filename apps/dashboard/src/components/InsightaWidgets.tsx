import Link from "next/link";
import { ArrowUpRight, Lightbulb, Sparkles } from "lucide-react";

/** Top-row Insighta KPI tile */
export function KpiTile({
  label,
  value,
  badge,
  badgeTone = "lime",
  href,
  icon
}: {
  label: string;
  value: string;
  badge?: string;
  badgeTone?: "lime" | "orange" | "violet" | "muted";
  href: string;
  icon: React.ReactNode;
}) {
  const pillClass =
    badgeTone === "lime"
      ? "td-pill td-pill-lime"
      : badgeTone === "orange"
        ? "td-pill td-pill-orange"
        : badgeTone === "violet"
          ? "td-pill td-pill-violet"
          : "td-pill td-pill-muted";

  return (
    <Link href={href} className="td-card-interactive flex flex-col justify-between p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-medium text-[#9c9ca8]">
          <span className="text-[#787886]">{icon}</span>
          <span>{label}</span>
        </div>
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-[#2a2a35] text-[#9c9ca8]">
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <span className="text-[32px] leading-none font-semibold tracking-tight text-white tabular-nums">
          {value}
        </span>
        {badge ? <span className={pillClass}>{badge}</span> : null}
      </div>
    </Link>
  );
}

/** Stacked LED-bar comparison widget (Insighta "AI-derived Comparison") */
export function LedComparisonCard({
  title,
  leftLabel,
  leftValue,
  rightLabel,
  rightValue,
  note
}: {
  title: string;
  leftLabel: string;
  leftValue: number; // 0-100
  rightLabel: string;
  rightValue: number; // 0-100
  note: string;
}) {
  const slots = 7;
  const leftLit = Math.round((Math.max(0, Math.min(100, leftValue)) / 100) * slots);
  const rightLit = Math.round((Math.max(0, Math.min(100, rightValue)) / 100) * slots);

  return (
    <div className="td-card flex h-full flex-col justify-between p-5">
      <div>
        <div className="text-[13px] font-medium text-[#d4d4dc]">{title}</div>
        <div className="mt-4 grid grid-cols-2 gap-4">
          <div>
            <div className="text-[28px] leading-none font-semibold text-white tabular-nums">
              {Math.round(leftValue)}
            </div>
            <div className="mt-1 text-[11px] text-[#858594]">{leftLabel}</div>
            <div className="mt-4 flex flex-col-reverse gap-1.5">
              {Array.from({ length: slots }).map((_, i) => (
                <div
                  key={i}
                  className={`h-2.5 w-full rounded-[3px] ${
                    i < leftLit
                      ? "bg-[#34d399] shadow-[0_0_8px_rgba(52, 211, 153,0.22)]"
                      : "bg-[#1c1c23]"
                  }`}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="text-[28px] leading-none font-semibold text-white tabular-nums">
              {Math.round(rightValue)}
            </div>
            <div className="mt-1 text-[11px] text-[#858594]">{rightLabel}</div>
            <div className="mt-4 flex flex-col-reverse gap-1.5">
              {Array.from({ length: slots }).map((_, i) => (
                <div
                  key={i}
                  className={`h-2.5 w-full rounded-[3px] ${
                    i < rightLit
                      ? "bg-[#f87171] shadow-[0_0_8px_rgba(248, 113, 113,0.25)]"
                      : "bg-[#1c1c23]"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-start gap-2 border-t border-[#1e1e26] pt-3 text-[11px] leading-relaxed text-[#9c9ca8]">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5b9cf6]" />
        <span>{note}</span>
      </div>
    </div>
  );
}

/** Segmented curved block gauge (Insighta "Quality Score") */
export function QualityScoreArc({
  score,
  label,
  href
}: {
  score: number | null;
  label: string;
  href: string;
}) {
  const segments = 16;
  const cx = 130;
  const cy = 122;
  const rInner = 74;
  const rOuter = 104;
  const startDeg = 186;
  const totalSweep = 168;
  const gapDeg = 3.2;
  const segSweep = (totalSweep - gapDeg * (segments - 1)) / segments;
  const lit = score !== null ? Math.round((Math.max(0, Math.min(100, score)) / 100) * segments) : 0;

  const arcPath = (a1Deg: number, a2Deg: number) => {
    const a1 = (a1Deg * Math.PI) / 180;
    const a2 = (a2Deg * Math.PI) / 180;
    const x1o = cx + rOuter * Math.cos(a1);
    const y1o = cy + rOuter * Math.sin(a1);
    const x2o = cx + rOuter * Math.cos(a2);
    const y2o = cy + rOuter * Math.sin(a2);
    const x2i = cx + rInner * Math.cos(a2);
    const y2i = cy + rInner * Math.sin(a2);
    const x1i = cx + rInner * Math.cos(a1);
    const y1i = cy + rInner * Math.sin(a1);
    return `M ${x1o} ${y1o} A ${rOuter} ${rOuter} 0 0 1 ${x2o} ${y2o} L ${x2i} ${y2i} A ${rInner} ${rInner} 0 0 0 ${x1i} ${y1i} Z`;
  };

  return (
    <div className="td-card flex h-full flex-col justify-between p-5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-[#d4d4dc]">Health Score</span>
        <Link
          href={href}
          className="flex h-7 w-7 items-center justify-center rounded-full border border-[#2a2a35] text-[#9c9ca8] hover:border-[#5b9cf6] hover:text-[#5b9cf6]"
        >
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="relative mx-auto mt-2 w-full max-w-[260px]">
        <svg viewBox="0 0 260 140" className="w-full" aria-hidden="true">
          {Array.from({ length: segments }).map((_, i) => {
            const a1 = startDeg + i * (segSweep + gapDeg);
            const a2 = a1 + segSweep;
            const active = i < lit;
            const color = active
              ? i / segments < 0.45
                ? "#2563eb"
                : i / segments < 0.75
                  ? "#5b9cf6"
                  : "#93c5fd"
              : "#1e1e26";
            return (
              <path
                key={i}
                d={arcPath(a1, a2)}
                fill={color}
                stroke={active ? color : "#2b2b36"}
                strokeWidth="0.6"
              />
            );
          })}
        </svg>

        <div className="pointer-events-none absolute right-0 bottom-2 left-0 text-center">
          <div className="text-[36px] leading-none font-bold tracking-tight text-white tabular-nums">
            {score !== null ? `${score}%` : "—"}
          </div>
          <div className="mt-1 text-[11px] text-[#858594]">{label}</div>
        </div>
      </div>
    </div>
  );
}

/** Signature glowing violet Insights card */
export function VioletInsightCard({
  headline,
  pill,
  href,
  progressRatio
}: {
  headline: string;
  pill?: string;
  href: string;
  progressRatio: number; // 0..1
}) {
  const blocks = 10;
  const lit = Math.max(1, Math.min(blocks, Math.round(progressRatio * blocks)));

  return (
    <Link
      href={href}
      className="td-violet-card flex h-full flex-col justify-between p-5 transition-transform hover:-translate-y-0.5"
    >
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#5b9cf6]/30 bg-[#5b9cf6]/12 px-2.5 py-1 text-[11px] font-medium text-[#93c5fd]">
          <Lightbulb className="h-3.5 w-3.5" />
          Insights
        </span>
        <p className="mt-4 text-[17px] leading-[1.4] font-medium tracking-tight text-[#fafafa]">
          {headline}
        </p>
        {pill ? (
          <span className="mt-3 inline-flex items-center rounded-full border border-[#5b9cf6]/30 bg-[#5b9cf6]/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#bfdbfe]">
            {pill}
          </span>
        ) : null}
      </div>

      <div className="mt-5 grid grid-cols-10 gap-1.5">
        {Array.from({ length: blocks }).map((_, i) => (
          <div
            key={i}
            className={`h-2.5 rounded-[3px] ${i < lit ? "bg-[#5b9cf6]" : "bg-[#1e2636]"}`}
          />
        ))}
      </div>
    </Link>
  );
}

/** Segmented Ring / Donut Card (Insighta "Audience" card) */
export function BreakdownDonutCard({
  title,
  centerValue,
  centerLabel,
  items,
  note
}: {
  title: string;
  centerValue: string;
  centerLabel: string;
  items: Array<{ label: string; pct: number; color: string }>;
  note: string;
}) {
  const r = 46;
  const c = 2 * Math.PI * r;
  let offsetAcc = 0;

  return (
    <div className="td-card flex h-full flex-col justify-between p-5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-[#d4d4dc]">{title}</span>
        <span className="rounded-full border border-[#2a2a35] px-2.5 py-0.5 text-[10px] text-[#858594]">
          By share
        </span>
      </div>

      <div className="my-4 grid grid-cols-12 items-center gap-4">
        <div className="relative col-span-5 mx-auto w-[124px]">
          <svg viewBox="0 0 120 120" className="w-full -rotate-90" aria-hidden="true">
            <circle cx="60" cy="60" r={r} fill="none" stroke="#22222b" strokeWidth="14" />
            {items.map((item) => {
              const dash = Math.max(0, (item.pct / 100) * c);
              const el = (
                <circle
                  key={item.label}
                  cx="60"
                  cy="60"
                  r={r}
                  fill="none"
                  stroke={item.color}
                  strokeWidth="14"
                  strokeDasharray={`${dash} ${c}`}
                  strokeDashoffset={-offsetAcc}
                />
              );
              offsetAcc += dash;
              return el;
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <div className="text-[20px] leading-none font-bold text-white tabular-nums">
              {centerValue}
            </div>
            <div className="mt-1 text-[10px] text-[#858594]">{centerLabel}</div>
          </div>
        </div>

        <ul className="col-span-7 space-y-2 text-[11px]">
          {items.length === 0 ? (
            <li className="text-[#656572]">No layer data yet.</li>
          ) : (
            items.map((item) => (
              <li key={item.label} className="flex items-center gap-2">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                <span className="truncate text-[#b8b8c4]">{item.label}</span>
                <span className="flex-1 border-b border-dotted border-[#2d2d39]" />
                <span className="font-mono font-medium text-white tabular-nums">
                  {Math.round(item.pct)}%
                </span>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="flex items-start gap-2 border-t border-[#1e1e26] pt-3 text-[11px] leading-relaxed text-[#9c9ca8]">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5b9cf6]" />
        <span>{note}</span>
      </div>
    </div>
  );
}
