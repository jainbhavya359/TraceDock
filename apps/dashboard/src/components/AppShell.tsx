"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  GitBranch,
  LayoutDashboard,
  Users
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/api-performance", label: "API Performance", icon: Activity },
  { href: "/errors", label: "Errors", icon: AlertTriangle },
  { href: "/retention", label: "Pages & Retention", icon: Users }
];

const RANGES = ["24h", "7d", "14d", "30d"] as const;

export function AppShell({
  services,
  children
}: {
  services: string[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  const currentRange = searchParams.get("range") ?? "7d";
  const currentService = searchParams.get("service") ?? "";

  const buildQuery = (updates: { range?: string; service?: string }) => {
    const next = new URLSearchParams(searchParams.toString());
    if (updates.range !== undefined) next.set("range", updates.range);
    if (updates.service !== undefined) {
      if (updates.service) next.set("service", updates.service);
      else next.delete("service");
    }
    return next.toString();
  };

  const linkWithFilters = (href: string) => {
    const qs = searchParams.toString();
    return qs ? `${href}?${qs}` : href;
  };

  return (
    <div className="flex min-h-screen bg-[#090d14] text-[#e6edf7]">
      {/* Fixed left navigation rail */}
      <aside className="hidden w-60 shrink-0 border-r border-[#1e2a3d] bg-[#0c121c] md:flex md:flex-col">
        <div className="flex h-16 items-center gap-2.5 border-b border-[#1e2a3d] px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <GitBranch className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">TraceDock</div>
            <div className="text-[11px] text-[#8b9bb4]">Observability</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/"
                ? pathname === "/"
                : pathname === href ||
                  pathname.startsWith(`${href}/`) ||
                  (href === "/api-performance" && pathname.startsWith("/traces/"));

            return (
              <Link
                key={href}
                href={linkWithFilters(href)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-sky-500/12 text-sky-300 ring-1 ring-sky-500/25"
                    : "text-[#9cb0cc] hover:bg-[#141e2e] hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[#1e2a3d] p-4 text-[11px] text-[#6d809c]">
          <div className="flex items-center gap-1.5 font-medium text-[#8b9bb4]">
            <BarChart3 className="h-3.5 w-3.5 text-emerald-400" />
            Local SQLite Store
          </div>
          <p className="mt-1 leading-relaxed">
            Ingest endpoint: <code className="text-sky-300/90">/api/v1/ingest</code>
          </p>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 flex-wrap items-center justify-between gap-3 border-b border-[#1e2a3d] bg-[#090d14]/90 px-6 backdrop-blur">
          <div className="flex items-center gap-2 md:hidden">
            <GitBranch className="h-4 w-4 text-sky-400" />
            <span className="text-sm font-semibold">TraceDock</span>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#8b9bb4]">
            <Clock className="h-3.5 w-3.5" />
            <span>Window:</span>
            <div className="inline-flex rounded-lg border border-[#1e2a3d] bg-[#0f1622] p-0.5">
              {RANGES.map((r) => {
                const selected = currentRange === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => router.push(`${pathname}?${buildQuery({ range: r })}`)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      selected
                        ? "bg-sky-500/20 text-sky-300"
                        : "text-[#8b9bb4] hover:text-white"
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="td-service-select" className="text-[#8b9bb4]">
              Service:
            </label>
            <select
              id="td-service-select"
              value={currentService}
              onChange={(e) =>
                router.push(`${pathname}?${buildQuery({ service: e.target.value })}`)
              }
              className="rounded-lg border border-[#1e2a3d] bg-[#0f1622] px-2.5 py-1.5 text-xs text-[#e6edf7] outline-none focus:border-sky-500/60"
            >
              <option value="">All services</option>
              {services.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-6">{children}</main>
      </div>
    </div>
  );
}
