export function KpiCard({
  label,
  value,
  sublabel,
  hint,
  tone = "default",
  inverted = false
}: {
  label: string;
  value: string;
  sublabel?: string;
  hint?: string;
  tone?: "default" | "good" | "warn" | "danger" | "accent";
  inverted?: boolean;
}) {
  const valueClass = inverted
    ? tone === "danger"
      ? "text-[#ff8f85]"
      : tone === "warn"
        ? "text-[#f7be6d]"
        : tone === "good"
          ? "text-[#6ed4b2]"
          : tone === "accent"
            ? "text-[#ff855e]"
            : "text-[#f4f1ea]"
    : tone === "danger"
      ? "text-[#b42318]"
      : tone === "warn"
        ? "text-[#a86408]"
        : tone === "good"
          ? "text-[#186a53]"
          : tone === "accent"
            ? "text-[#d9481e]"
            : "text-[#151618]";

  const wrapperClass = inverted
    ? "p-4 md:p-5 border-t border-white/10 lg:border-t-0 lg:border-l first:border-t-0 first:border-l-0"
    : "td-sheet p-5";

  return (
    <div className={wrapperClass}>
      <div className="flex items-center justify-between gap-2">
        <div
          className={`font-mono text-[10px] font-medium tracking-[0.1em] uppercase ${
            inverted ? "text-[#a6a29a]" : "text-[#6f6c63]"
          }`}
        >
          {label}
        </div>
        {hint ? (
          <span
            className={`font-mono text-[10px] ${
              inverted ? "text-[#7d7970]" : "text-[#8a867c]"
            }`}
          >
            {hint}
          </span>
        ) : null}
      </div>
      <div
        className={`mt-2 font-display text-[28px] leading-none font-semibold tracking-tight tabular-nums ${valueClass}`}
      >
        {value}
      </div>
      {sublabel ? (
        <div
          className={`mt-2 font-mono text-[11px] leading-snug ${
            inverted ? "text-[#b7b3aa]" : "text-[#6f6c63]"
          }`}
        >
          {sublabel}
        </div>
      ) : null}
    </div>
  );
}
