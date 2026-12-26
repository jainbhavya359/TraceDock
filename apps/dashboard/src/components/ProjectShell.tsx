"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  LayoutGrid,
  LogOut,
  Settings,
  Users
} from "lucide-react";
import type { ProjectConnectionState } from "@/lib/storage/types";

export interface ShellProjectOption {
  id: string;
  name: string;
  state: ProjectConnectionState;
}

const RANGES = ["24h", "7d", "14d", "30d"] as const;

function statusDot(state: ProjectConnectionState): string {
  if (state === "connected") return "bg-[#34d399]";
  if (state === "idle") return "bg-[#f59e0b]";
  return "bg-[#52525e]";
}

export function ProjectShell({
  project,
  allProjects,
  userName,
  children
}: {
  project: ShellProjectOption;
  allProjects: ShellProjectOption[];
  userName: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentRange = searchParams.get("range") ?? "7d";
  const base = `/projects/${project.id}`;

  const [menuOpen, setMenuOpen] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (rangeRef.current && !rangeRef.current.contains(e.target as Node)) {
        setRangeOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const navItems = [
    { href: base, label: "Overview", icon: LayoutGrid, exact: true },
    { href: `${base}/traces`, label: "Traces", icon: Activity, exact: false },
    { href: `${base}/errors`, label: "Errors", icon: AlertTriangle, exact: false },
    { href: `${base}/retention`, label: "Users", icon: Users, exact: false },
    { href: `${base}/setup`, label: "Setup", icon: Settings, exact: false }
  ];

  const withRange = (href: string) =>
    currentRange && currentRange !== "7d" ? `${href}?range=${currentRange}` : href;

  function switchProject(nextId: string) {
    setMenuOpen(false);
    const sub = pathname.startsWith(`${base}/setup`)
      ? "/setup"
      : pathname.startsWith(`${base}/traces`)
        ? "/traces"
        : pathname.startsWith(`${base}/errors`)
          ? "/errors"
          : pathname.startsWith(`${base}/retention`)
            ? "/retention"
            : "";
    router.push(withRange(`/projects/${nextId}${sub}`));
  }

  async function onSignOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const initials = userName
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen bg-[#0a0a0c] text-[#f4f4f6]">
      {/* Clean single horizontal Insighta-style top navbar */}
      <header className="sticky top-0 z-30 border-b border-[#1c1c23] bg-[#0d0d10]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-4 px-5 md:px-7">
          {/* Left: Brand + Custom dark Project Switcher */}
          <div className="flex items-center gap-3">
            <Link
              href="/projects"
              className="text-[17px] font-bold tracking-tight text-white hover:opacity-90"
            >
              Trace<span className="text-[#5b9cf6]">Dock</span>
            </Link>

            <span className="hidden h-4 w-px bg-[#26262f] sm:block" />

            {/* Custom styled dark popover (replaces ugly native blue <select>) */}
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-full border border-[#262630] bg-[#15151a] px-3 py-1.5 text-[12px] font-medium text-[#f4f4f6] transition-colors hover:border-[#383847] cursor-pointer"
              >
                <span className={`h-2 w-2 rounded-full ${statusDot(project.state)}`} />
                <span className="max-w-[140px] truncate">{project.name}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#858594] transition-transform ${
                    menuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {menuOpen ? (
                <div className="absolute top-full left-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl border border-[#282834] bg-[#131318] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.65)]">
                  <div className="px-2.5 py-1.5 text-[10px] font-semibold tracking-wider text-[#656572] uppercase">
                    Switch Project
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-0.5">
                    {allProjects.map((p) => {
                      const active = p.id === project.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => switchProject(p.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                            active
                              ? "bg-[#5b9cf6]/14 text-[#5b9cf6]"
                              : "text-[#c4c4d0] hover:bg-[#1e1e26] hover:text-white"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot(p.state)}`} />
                            <span className="truncate font-medium">{p.name}</span>
                          </span>
                          {active ? <Check className="h-3.5 w-3.5 shrink-0 text-[#5b9cf6]" /> : null}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-1 border-t border-[#23232c] pt-1">
                    <Link
                      href="/projects"
                      onClick={() => setMenuOpen(false)}
                      className="block rounded-xl px-2.5 py-2 text-[12px] font-medium text-[#9c9ca8] hover:bg-[#1e1e26] hover:text-white"
                    >
                      All projects →
                    </Link>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* Center: Insighta Segmented Pill Nav (solid WHITE active pill) */}
          <nav
            aria-label="Project sections"
            className="hidden items-center gap-1 rounded-full border border-[#23232a] bg-[#15151a] p-1 md:flex"
          >
            {navItems.map(({ href, label, icon: Icon, exact }) => {
              const active = exact ? pathname === href : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={withRange(href)}
                  className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-all ${
                    active
                      ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]"
                      : "text-[#9c9ca8] hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right: Range Selector + Sign out avatar */}
          <div className="flex items-center gap-2">
            <div ref={rangeRef} className="relative">
              <button
                type="button"
                onClick={() => setRangeOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-full border border-[#262630] bg-[#15151a] px-3 py-1.5 font-mono text-[11px] font-medium text-[#e4e4ea] hover:border-[#383847] cursor-pointer"
              >
                <span>Last {currentRange}</span>
                <ChevronDown className="h-3 w-3 text-[#858594]" />
              </button>

              {rangeOpen ? (
                <div className="absolute top-full right-0 z-50 mt-2 w-32 overflow-hidden rounded-xl border border-[#282834] bg-[#131318] p-1 shadow-[0_18px_36px_rgba(0,0,0,0.65)]">
                  {RANGES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setRangeOpen(false);
                        router.push(`${pathname}?range=${r}`);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 font-mono text-[11px] cursor-pointer ${
                        currentRange === r
                          ? "bg-[#5b9cf6]/16 text-[#5b9cf6]"
                          : "text-[#a1a1ad] hover:bg-[#1e1e26] hover:text-white"
                      }`}
                    >
                      <span>Last {r}</span>
                      {currentRange === r ? <Check className="h-3 w-3 text-[#5b9cf6]" /> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={onSignOut}
              title={`Sign out (${userName})`}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1e293b] border border-[#334155] text-[11px] font-semibold text-[#e2e8f0] transition-transform hover:scale-105 cursor-pointer"
            >
              <span className="sr-only">Sign out</span>
              {initials || <LogOut className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Compact mobile tab strip */}
        <nav className="flex items-center gap-1 overflow-x-auto border-t border-[#1c1c23] px-4 py-2 md:hidden">
          {navItems.map(({ href, label, icon: Icon, exact }) => {
            const active = exact ? pathname === href : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={withRange(href)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium ${
                  active ? "bg-[#f4f4f6] text-[#0d0d10]" : "text-[#9c9ca8]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-[1380px] px-5 py-6 md:px-7">{children}</main>
    </div>
  );
}
