export function KpiCard({
  label,
  value,
  sublabel,
  tone = "default"
}: {
  label: string;
  value: string;
  sublabel?: string;
  tone?: "default" | "good" | "warn" | "danger" | "accent";
}) {
  const valueClass =
    tone === "danger"
      ? "text-rose-400"
      : tone === "warn"
        ? "text-amber-400"
        : tone === "good"
          ? "text-emerald-400"
          : tone === "accent"
            ? "text-sky-400"
            : "text-white";

  return (
    <div className="td-card p-5">
      <div className="text-xs font-medium tracking-wide text-[#8b9bb4] uppercase">{label}</div>
      <div className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${valueClass}`}>
        {value}
      </div>
      {sublabel ? <div className="mt-1.5 text-xs text-[#7387a4]">{sublabel}</div> : null}
    </div>
  );
}
