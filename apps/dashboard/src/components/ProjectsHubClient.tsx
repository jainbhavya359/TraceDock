"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, Check, Copy, Download, LogOut, Plus, Settings, Sparkles, X } from "lucide-react";
import { formatMs, formatPercent, formatRelative } from "@/lib/params";
import type { ProjectConnectionState } from "@/lib/storage/types";

export interface HubProjectCard {
  id: string;
  name: string;
  slug: string;
  keyPrefix: string;
  connection: {
    state: ProjectConnectionState;
    lastEventAtMs: number | null;
    serverConnected: boolean;
    browserConnected: boolean;
    totalEvents: number;
  };
  overview: {
    totalRequests: number;
    errorRate: number;
    p95LatencyMs: number;
    errorCount: number;
    pageViews: number;
  };
}

function statusPill(state: ProjectConnectionState) {
  if (state === "connected") return { label: "Live", cls: "td-pill td-pill-lime" };
  if (state === "idle") return { label: "Idle", cls: "td-pill td-pill-orange" };
  return { label: "Waiting", cls: "td-pill td-pill-muted" };
}

export function ProjectsHubClient({
  user,
  initialProjects,
  legacyEventCount,
  legacyServices
}: {
  user: { id: string; name: string; email: string };
  initialProjects: HubProjectCard[];
  legacyEventCount: number;
  legacyServices: string[];
}) {
  const router = useRouter();
  const [projects, setProjects] = useState(initialProjects);
  const [showCreate, setShowCreate] = useState(initialProjects.length === 0);
  const [name, setName] = useState("");
  const [origins, setOrigins] = useState("http://localhost:3000");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdKey, setCreatedKey] = useState<{
    projectId: string;
    projectName: string;
    key: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [importing, setImporting] = useState(false);
  const [creatingSample, setCreatingSample] = useState(false);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, allowedOrigins: origins })
      });
      const data = (await res.json()) as {
        error?: string;
        project?: { id: string; name: string; slug: string; keyPrefix: string };
        projectKey?: string;
      };
      if (!res.ok || !data.project || !data.projectKey) {
        setCreateError(data.error ?? "Failed to create project.");
        return;
      }
      setCreatedKey({
        projectId: data.project.id,
        projectName: data.project.name,
        key: data.projectKey
      });
      setProjects((prev) => [
        {
          id: data.project!.id,
          name: data.project!.name,
          slug: data.project!.slug,
          keyPrefix: data.project!.keyPrefix,
          connection: {
            state: "waiting",
            lastEventAtMs: null,
            serverConnected: false,
            browserConnected: false,
            totalEvents: 0
          },
          overview: { totalRequests: 0, errorRate: 0, p95LatencyMs: 0, errorCount: 0, pageViews: 0 }
        },
        ...prev
      ]);
      setName("");
      router.refresh();
    } catch {
      setCreateError("Network error while creating project.");
    } finally {
      setCreating(false);
    }
  }

  async function onCreateSample() {
    setCreatingSample(true);
    try {
      const res = await fetch("/api/projects/create-sample", { method: "POST" });
      if (res.ok) {
        const data = (await res.json()) as { projectId: string };
        router.push(`/projects/${data.projectId}`);
        router.refresh();
      }
    } finally {
      setCreatingSample(false);
    }
  }

  async function onImportLegacy() {
    setImporting(true);
    try {
      const res = await fetch("/api/projects/import-legacy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Imported Local Data" })
      });
      if (res.ok) {
        const data = (await res.json()) as { projectId: string };
        router.push(`/projects/${data.projectId}`);
        router.refresh();
      }
    } finally {
      setImporting(false);
    }
  }

  async function onSignOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const snippet2Lines = createdKey
    ? `// src/instrumentation.ts (2 lines — Next.js App Router)\nimport { connectTraceDock } from "@tracedock-dev/nextjs";\nexport const register = connectTraceDock({ key: "${createdKey.key}" });`
    : "";

  return (
    <div className="min-h-screen bg-[#0a0a0c] text-[#f4f4f6]">
      <header className="border-b border-[#1c1c23] bg-[#0d0d10]">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-5 md:px-7">
          <div className="text-[18px] font-bold tracking-tight text-white">
            Trace<span className="text-[#5b9cf6]">Dock</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onCreateSample}
              disabled={creatingSample}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2a36] bg-[#15151a] px-3.5 py-2 text-[12px] font-medium text-[#e4e4e7] hover:border-[#5b9cf6] hover:text-white disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#5b9cf6]" />
              {creatingSample ? "Creating…" : "Try sample project"}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatedKey(null);
                setShowCreate(true);
              }}
              className="td-btn-violet inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              New project
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#262630] bg-[#15151a] px-3 py-1.5 text-[12px] font-medium text-[#b4b4c0] hover:text-white cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{user.name.split(" ")[0]}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] space-y-6 px-5 py-7 md:px-7">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-white">
              Projects <span className="font-normal text-[#656572]">({projects.length})</span>
            </h1>
            <p className="mt-0.5 text-[13px] text-[#858594]">
              Select a project to inspect only its routes, traces, errors, and users.
            </p>
          </div>
        </div>

        {legacyEventCount > 0 ? (
          <div className="td-card flex flex-wrap items-center justify-between gap-4 border-[#5b9cf6]/30 bg-[#0f141e] px-5 py-4">
            <div>
              <div className="text-[13px] font-semibold text-white">
                {legacyEventCount.toLocaleString()} unassigned local events found
              </div>
              <p className="mt-0.5 text-[12px] text-[#9c9ca8]">
                Services: {legacyServices.join(", ")} — optionally import them into a separate project.
              </p>
            </div>
            <button
              type="button"
              disabled={importing}
              onClick={onImportLegacy}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#23395b] bg-[#121824] px-4 py-2 text-[12px] font-medium text-[#5b9cf6] hover:bg-[#172030] disabled:opacity-60 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {importing ? "Importing…" : "Import as project"}
            </button>
          </div>
        ) : null}

        {showCreate ? (
          <section className="td-card border-[#5b9cf6]/35 bg-[#0f141e] p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold text-white">
                  {createdKey ? `${createdKey.projectName} created` : "Create project"}
                </h2>
                <p className="mt-0.5 text-[12px] text-[#9c9ca8]">
                  {createdKey
                    ? "Copy your key once and paste these 2 lines into your app."
                    : "One project key connects both backend API and browser tracking."}
                </p>
              </div>
              {projects.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    setCreatedKey(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[#2a2a36] text-[#9c9ca8] hover:text-white cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>

            {createdKey ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border border-[#252532] bg-[#0c0c10] p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[11px] text-[#5b9cf6]">2-line Next.js setup</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(snippet2Lines);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-[#1e1e28] px-3 py-1 text-[11px] font-medium text-white cursor-pointer"
                    >
                      {copied ? <Check className="h-3 w-3 text-[#34d399]" /> : <Copy className="h-3 w-3" />}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-[12px] leading-relaxed text-[#e4e4ea]">
                    {snippet2Lines}
                  </pre>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <Link
                    href={`/projects/${createdKey.projectId}/setup`}
                    className="td-btn-violet inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold"
                  >
                    Verify connection <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                  <Link
                    href={`/projects/${createdKey.projectId}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2a36] px-4 py-2 text-[12px] font-medium text-[#e4e4ea] hover:bg-[#1a1a22]"
                  >
                    Open dashboard
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={onCreate} className="mt-4 grid gap-3 md:grid-cols-12">
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Project name (e.g. CodeDev)"
                  className="rounded-xl border border-[#262630] bg-[#16161c] px-4 py-2.5 text-[13px] text-white placeholder-[#656572] outline-none focus:border-[#5b9cf6] md:col-span-5"
                />
                <input
                  value={origins}
                  onChange={(e) => setOrigins(e.target.value)}
                  placeholder="Allowed origin (e.g. http://localhost:3000)"
                  className="rounded-xl border border-[#262630] bg-[#16161c] px-4 py-2.5 font-mono text-[12px] text-white placeholder-[#656572] outline-none focus:border-[#5b9cf6] md:col-span-5"
                />
                <button
                  type="submit"
                  disabled={creating}
                  className="td-btn-violet py-2.5 text-[12px] font-semibold disabled:opacity-60 cursor-pointer md:col-span-2"
                >
                  {creating ? "Creating…" : "Create"}
                </button>
                {createError ? (
                  <p className="text-[12px] text-[#fca5a5] md:col-span-12">{createError}</p>
                ) : null}
              </form>
            )}
          </section>
        ) : null}

        {projects.length > 0 ? (
          <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const st = statusPill(p.connection.state);
              return (
                <article key={p.id} className="td-card-interactive flex flex-col justify-between p-5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={st.cls}>{st.label}</span>
                      <span className="font-mono text-[10px] text-[#656572]">
                        {p.keyPrefix}…
                      </span>
                    </div>

                    <h2 className="mt-3.5 text-[19px] font-semibold text-white">{p.name}</h2>
                    <p className="mt-0.5 text-[12px] text-[#787886]">
                      {p.connection.lastEventAtMs
                        ? `Active ${formatRelative(p.connection.lastEventAtMs)}`
                        : "Waiting for first event"}
                    </p>

                    <div className="mt-3 flex gap-1.5">
                      <span className={`td-pill text-[10px] ${p.connection.serverConnected ? "td-pill-violet" : "td-pill-muted"}`}>
                        API {p.connection.serverConnected ? "✓" : "—"}
                      </span>
                      <span className={`td-pill text-[10px] ${p.connection.browserConnected ? "td-pill-violet" : "td-pill-muted"}`}>
                        Web {p.connection.browserConnected ? "✓" : "—"}
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-[#1f1f28] bg-[#15151a] p-3 text-center font-mono tabular-nums">
                      <div>
                        <div className="text-[10px] text-[#656572]">Req</div>
                        <div className="mt-0.5 text-[13px] font-semibold text-white">
                          {p.overview.totalRequests}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#656572]">Err</div>
                        <div className={`mt-0.5 text-[13px] font-semibold ${p.overview.errorRate > 0 ? "text-[#fca5a5]" : "text-[#34d399]"}`}>
                          {p.overview.totalRequests > 0 ? formatPercent(p.overview.errorRate) : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#656572]">p95</div>
                        <div className="mt-0.5 text-[13px] font-semibold text-white">
                          {p.overview.totalRequests > 0 ? formatMs(p.overview.p95LatencyMs) : "—"}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-2">
                    <Link
                      href={`/projects/${p.id}`}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#f4f4f6] py-2 text-[12px] font-semibold text-[#0d0d10] hover:bg-white"
                    >
                      Open <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href={`/projects/${p.id}/setup`}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#2a2a36] text-[#9c9ca8] hover:border-[#5b9cf6] hover:text-[#5b9cf6]"
                      title="Setup & key"
                    >
                      <Settings className="h-4 w-4" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </section>
        ) : null}
      </main>
    </div>
  );
}
