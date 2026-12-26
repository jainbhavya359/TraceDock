"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Home,
  Layers,
  Users
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Summary", icon: Home },
  { href: "/api-performance", label: "Traces", icon: Activity },
  { href: "/errors", label: "Errors", icon: AlertTriangle },
  { href: "/retention", label: "Retention", icon: Users }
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
    <div className="min-h-screen bg-[#ecebe4] text-[#141210]">
      {/* Quiet, airy top bar — inspired by limehealth & periwinkle banking headers */}
      <header className="sticky top-0 z-30 bg-[#ecebe4]/88 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-5 py-4 md:px-8">
          {/* Brand */}
          <Link href={linkWithFilters("/")} className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#141210] text-[#5b9cf6] shadow-sm">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-4.5 w-4.5"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="9" cy="12" r="4.5" stroke="#5b9cf6" />
                <circle cx="15" cy="12" r="4.5" stroke="#faf9f5" />
              </svg>
            </div>
            <div className="text-[19px] leading-none tracking-tight">
              <span className="font-extrabold text-[#141210]">trace</span>
              <span className="font-normal text-[#6d6960]">dock</span>
            </div>
          </Link>

          {/* Right pill controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Segmented Window Toggle (Image 1 Premium/Basic pill style) */}
            <div className="inline-flex items-center rounded-full bg-[#faf9f5] p-1 shadow-[0_1px_2px_rgba(20,18,16,0.04)]">
              {RANGES.map((r) => {
                const selected = currentRange === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => router.push(`${pathname}?${buildQuery({ range: r })}`)}
                    className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-all cursor-pointer ${
                      selected
                        ? "bg-[#141210] text-[#faf9f5]"
                        : "text-[#5c5952] hover:text-[#141210]"
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
            </div>

            {/* Service scope pill */}
            <div className="flex items-center gap-2 rounded-full bg-[#faf9f5] px-3.5 py-2 shadow-[0_1px_2px_rgba(20,18,16,0.04)]">
              <Layers className="h-3.5 w-3.5 text-[#6d6960]" />
              <label htmlFor="td-service-select" className="sr-only">
                Filter by service
              </label>
              <select
                id="td-service-select"
                value={currentService}
                onChange={(e) =>
                  router.push(`${pathname}?${buildQuery({ service: e.target.value })}`)
                }
                className="bg-transparent text-[12px] font-semibold text-[#141210] outline-none cursor-pointer pr-1"
              >
                <option value="">All services</option>
                {services.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </header>

      {/* Main canvas with generous breathing room above the floating dock */}
      <main className="mx-auto w-full max-w-[1280px] px-5 pt-2 pb-32 md:px-8">
        {children}
      </main>

      {/* Floating Obsidian Pill Bottom Navigation Dock (directly inspired by Image 2) */}
      <div className="pointer-events-none fixed right-0 bottom-5 left-0 z-40 flex justify-center px-4">
        <nav
          aria-label="Primary navigation"
          className="td-dock pointer-events-auto flex items-center gap-1.5 p-2"
        >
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
                aria-label={label}
                className={`flex items-center gap-2 rounded-full transition-all duration-200 ${
                  active
                    ? "bg-[#f6f4ee] px-4 py-2.5 text-[13px] font-bold text-[#141210]"
                    : "px-3.5 py-2.5 text-[#c8c4bc] hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={active ? 2.2 : 1.8} />
                {active ? <span className="whitespace-nowrap">{label}</span> : null}
              </Link>
            );
          })}

          {/* Subtle status dot accent inside dock */}
          <div
            className="mx-1 hidden h-6 w-px bg-white/12 sm:block"
            aria-hidden="true"
          />
          <div
            className="hidden items-center gap-1.5 rounded-full bg-white/8 px-3 py-2 font-mono text-[10px] text-[#dedad0] sm:flex"
            title="Ingestion endpoint: POST /api/v1/ingest"
          >
            <span className="h-2 w-2 rounded-full bg-[#5b9cf6]" />
            <span>SQLite</span>
          </div>
        </nav>
      </div>
    </div>
  );
}
