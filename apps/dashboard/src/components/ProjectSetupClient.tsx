"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  RefreshCw,
  Send,
  Trash2
} from "lucide-react";
import { formatRelative } from "@/lib/params";
import type { ProjectConnectionStatus } from "@/lib/storage/types";

export function ProjectSetupClient({
  project,
  initialConnection,
  initialServices,
  ingestEndpoint
}: {
  project: {
    id: string;
    name: string;
    slug: string;
    keyPrefix: string;
    allowedOrigins: string[];
    alertEnabled: boolean;
    alertWebhookUrl: string | null;
    alertErrorRateThreshold: number;
    alertP95ThresholdMs: number;
  };
  initialConnection: ProjectConnectionStatus;
  initialServices: string[];
  ingestEndpoint: string;
}) {
  const router = useRouter();
  const [connection, setConnection] = useState(initialConnection);
  const [services, setServices] = useState(initialServices);
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<"nextjs" | "node" | "browser">("nextjs");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [originsText, setOriginsText] = useState(project.allowedOrigins.join("\n"));
  const [savingOrigins, setSavingOrigins] = useState(false);
  const [originsSaved, setOriginsSaved] = useState(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [alertEnabled, setAlertEnabled] = useState(project.alertEnabled);
  const [webhookUrl, setWebhookUrl] = useState(project.alertWebhookUrl ?? "");
  const [errThreshold, setErrThreshold] = useState(String(project.alertErrorRateThreshold));
  const [p95Threshold, setP95Threshold] = useState(String(project.alertP95ThresholdMs));
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [alertMessage, setAlertMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingAlert, setTestingAlert] = useState(false);

  const keyDisplay = freshKey ?? `${project.keyPrefix}••••••••••••`;

  const snippets = {
    nextjs: `// 1) src/instrumentation.ts — auto-traces /api/* on Node servers (local, Docker, Railway)
import { connectTraceDock } from "@tracedock-dev/nextjs";
export const register = connectTraceDock({
  key: process.env.TRACEDOCK_KEY!,
  endpoint: process.env.TRACEDOCK_ENDPOINT,
  service: "my-next-app"
});
export { onRequestError } from "@tracedock-dev/nextjs";

// 2) On Vercel Serverless: wrap API routes with withTelemetry so spans flush via after()
import { withTelemetry } from "@tracedock-dev/nextjs";
export const GET = withTelemetry(async (req) => {
  return Response.json({ ok: true });
}, { route: "/api/example" });`,
    node: `// server.ts — zero-wrapper HTTP auto-tracing is enabled by default!
import { connectTraceDock } from "@tracedock-dev/node";
connectTraceDock({ key: process.env.TRACEDOCK_KEY! });`,
    browser: `// Any client layout / component (2 lines)
import { initTraceDock } from "@tracedock-dev/browser";
initTraceDock({ key: process.env.NEXT_PUBLIC_TRACEDOCK_KEY! });`
  };

  const envSnippet = `TRACEDOCK_KEY=${freshKey ?? "<your_project_key>"}\nNEXT_PUBLIC_TRACEDOCK_KEY=${freshKey ?? "<your_project_key>"}\nTRACEDOCK_ENDPOINT=${ingestEndpoint}`;

  const checkConnection = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/status`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          connection: ProjectConnectionStatus;
          services: string[];
        };
        setConnection(data.connection);
        setServices(data.services);
      }
    } finally {
      setChecking(false);
    }
  }, [project.id]);

  // Auto-poll every 4s while either API or Browser is still waiting, pausing on hidden tabs.
  const waitingForPart = !connection.serverConnected || !connection.browserConnected;
  useEffect(() => {
    if (!waitingForPart) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkConnection();
      }
    }, 4000);
    return () => window.clearInterval(id);
  }, [waitingForPart, checkConnection]);

  async function saveOrigins() {
    setSavingOrigins(true);
    setOriginsSaved(false);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ allowedOrigins: originsText })
      });
      if (res.ok) {
        setOriginsSaved(true);
        setTimeout(() => setOriginsSaved(false), 2000);
      }
    } finally {
      setSavingOrigins(false);
    }
  }

  async function rotateKey() {
    setRotating(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/rotate-key`, { method: "POST" });
      if (res.ok) {
        const data = (await res.json()) as { projectKey: string };
        setFreshKey(data.projectKey);
      }
    } finally {
      setRotating(false);
    }
  }

  async function saveAlerts() {
    setSavingAlerts(true);
    setAlertMessage(null);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alertEnabled,
          alertWebhookUrl: webhookUrl.trim() || null,
          alertErrorRateThreshold: Number(errThreshold) || 5,
          alertP95ThresholdMs: Number(p95Threshold) || 1000
        })
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) setAlertMessage({ ok: false, text: data.error ?? "Failed to save alerts." });
      else setAlertMessage({ ok: true, text: "Alert settings saved." });
    } catch {
      setAlertMessage({ ok: false, text: "Network error while saving alerts." });
    } finally {
      setSavingAlerts(false);
    }
  }

  async function testAlert() {
    setTestingAlert(true);
    setAlertMessage(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/alerts/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ webhookUrl: webhookUrl.trim() })
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) setAlertMessage({ ok: false, text: data.error ?? "Test webhook failed." });
      else setAlertMessage({ ok: true, text: "Test notification sent!" });
    } catch {
      setAlertMessage({ ok: false, text: "Network error sending test webhook." });
    } finally {
      setTestingAlert(false);
    }
  }

  async function deleteProject() {
    if (!window.confirm(`Delete "${project.name}" and all its telemetry data?`)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/projects/${project.id}`, { method: "DELETE" });
      if (res.ok) {
        router.push("/projects");
        router.refresh();
      }
    } finally {
      setDeleting(false);
    }
  }

  function copy(id: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-white">
            {project.name} Setup
          </h1>
          <p className="text-[13px] text-[#858594]">
            2-line integration, live connection status, and project key controls.
          </p>
        </div>
      </div>

      {/* Live Status Card */}
      <section className="td-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  connection.state === "connected"
                    ? "bg-[#34d399] shadow-[0_0_10px_#34d399]"
                    : connection.state === "idle"
                      ? "bg-[#f59e0b]"
                      : "bg-[#52525e]"
                }`}
              />
              <h2 className="text-[17px] font-semibold text-white">
                {connection.state === "connected"
                  ? "Project is connected"
                  : connection.state === "idle"
                    ? "Connected earlier (idle)"
                    : "Waiting for your first event"}
              </h2>
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#9c9ca8]">
              <span>
                {connection.totalEvents.toLocaleString()} events recorded
                {connection.lastEventAtMs
                  ? ` · Last seen ${formatRelative(connection.lastEventAtMs)}`
                  : ""}
              </span>
              {waitingForPart ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2a35] bg-[#15151b] px-2 py-0.5 text-[10px] text-[#a1a1aa]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#5b9cf6]" />
                  Auto-checking every 4s
                </span>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {connection.totalEvents > 0 ? (
              <Link
                href={`/projects/${project.id}`}
                className="td-btn-violet inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold"
              >
                Open overview <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={checkConnection}
              disabled={checking}
              className="inline-flex items-center gap-2 rounded-full border border-[#2a2a36] bg-[#16161c] px-4 py-2 text-[12px] font-medium text-white hover:border-[#3e3e50] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Checking…" : "Check connection"}
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-xl border border-[#23232c] bg-[#16161b] p-4">
            {connection.serverConnected ? (
              <CheckCircle2 className="h-5 w-5 text-[#34d399]" />
            ) : (
              <Clock className="h-5 w-5 text-[#656572]" />
            )}
            <div>
              <div className="text-[13px] font-semibold text-white">Server API</div>
              <div className="text-[11px] text-[#858594]">
                {connection.lastServerEventAtMs
                  ? `Active ${formatRelative(connection.lastServerEventAtMs)}`
                  : "Waiting for server ping or route span"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#23232c] bg-[#16161b] p-4">
            {connection.browserConnected ? (
              <CheckCircle2 className="h-5 w-5 text-[#5b9cf6]" />
            ) : (
              <Clock className="h-5 w-5 text-[#656572]" />
            )}
            <div>
              <div className="text-[13px] font-semibold text-white">Browser Web</div>
              <div className="text-[11px] text-[#858594]">
                {connection.lastBrowserEventAtMs
                  ? `Active ${formatRelative(connection.lastBrowserEventAtMs)}`
                  : "Waiting for page view or vital"}
              </div>
            </div>
          </div>
        </div>

        {connection.lastError ? (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#f87171]/30 bg-[#f87171]/10 p-4 text-[12px]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#fca5a5]" />
            <div>
              <div className="font-semibold text-[#fca5a5]">
                Last rejected request (HTTP {connection.lastError.status}) ·{" "}
                {formatRelative(connection.lastError.atMs)}
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-[#fecaca]">
                {connection.lastError.message}
              </p>
              {connection.lastError.status === 403 ? (
                <p className="mt-1 text-[11px] text-[#d4d4d8]">
                  Add that exact origin under <strong>Allowed browser origins</strong> below and save.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {services.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-[#858594]">
            <span>Reporting services:</span>
            {services.map((s) => (
              <span key={s} className="td-pill td-pill-violet font-mono text-[10px]">
                {s}
              </span>
            ))}
          </div>
        ) : null}
      </section>

      {/* Snippets Card */}
      <section className="td-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-white">Add TraceDock in 2 lines</h2>
            <p className="text-[12px] text-[#858594]">
              One key connects both backend and frontend to {project.name}.
            </p>
          </div>
          <div className="inline-flex rounded-full border border-[#23232c] bg-[#16161b] p-1">
            {(["nextjs", "node", "browser"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer ${
                  tab === t ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]" : "text-[#9c9ca8]"
                }`}
              >
                {t === "nextjs" ? "Next.js" : t === "node" ? "Node / Express" : "Browser"}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#23232c] bg-[#0b0b0f] p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[11px] text-[#5b9cf6]">Code snippet</span>
            <button
              type="button"
              onClick={() => copy("code", snippets[tab])}
              className="inline-flex items-center gap-1 rounded-full border border-[#2a2a36] bg-[#16161c] px-2.5 py-1 text-[11px] text-white cursor-pointer"
            >
              {copiedKey === "code" ? <Check className="h-3 w-3 text-[#34d399]" /> : <Copy className="h-3 w-3" />}
              {copiedKey === "code" ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="overflow-x-auto font-mono text-[12px] leading-relaxed text-[#e4e4ea]">
            {snippets[tab]}
          </pre>
        </div>

        <div className="rounded-xl border border-[#23232c] bg-[#16161b] p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[11px] text-[#b4b4c0]">.env.local variables</span>
            <button
              type="button"
              onClick={() => copy("env", envSnippet)}
              className="inline-flex items-center gap-1 rounded-full border border-[#2a2a36] bg-[#0d0d10] px-2.5 py-1 text-[11px] text-white cursor-pointer"
            >
              {copiedKey === "env" ? <Check className="h-3 w-3 text-[#34d399]" /> : <Copy className="h-3 w-3" />}
              {copiedKey === "env" ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="overflow-x-auto font-mono text-[12px] text-[#c4c4d0]">{envSnippet}</pre>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="td-card space-y-3 p-6">
          <h3 className="text-[14px] font-semibold text-white">Project key</h3>
          <p className="text-[12px] text-[#858594]">Stored hashed in SQLite. Rotate anytime to reveal a fresh key.</p>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#23232c] bg-[#0c0c10] px-3.5 py-2.5 font-mono text-[12px] text-[#e4e4ea]">
            <span className="truncate">{keyDisplay}</span>
            {freshKey ? (
              <button
                type="button"
                onClick={() => copy("raw-key", freshKey)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fafafa] px-2.5 py-1 text-[10px] font-semibold text-[#09090b] cursor-pointer"
              >
                {copiedKey === "raw-key" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedKey === "raw-key" ? "Copied" : "Copy"}
              </button>
            ) : null}
          </div>
          {freshKey ? (
            <p className="rounded-lg border border-[#34d399]/30 bg-[#34d399]/10 px-3 py-2 text-[11px] text-[#6ee7b7]">
              Save this key now — it won&apos;t be shown again after leaving this page.
            </p>
          ) : null}
          <button
            type="button"
            onClick={rotateKey}
            disabled={rotating}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2a36] bg-[#16161c] px-4 py-2 text-[12px] font-medium text-white hover:border-[#5b9cf6] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${rotating ? "animate-spin" : ""}`} />
            {rotating ? "Rotating…" : "Rotate key"}
          </button>
        </div>

        <div className="td-card space-y-3 p-6">
          <h3 className="text-[14px] font-semibold text-white">Allowed browser origins</h3>
          <p className="text-[12px] text-[#858594]">One origin per line (e.g. http://localhost:3000).</p>
          <textarea
            rows={3}
            value={originsText}
            onChange={(e) => setOriginsText(e.target.value)}
            className="w-full rounded-xl border border-[#23232c] bg-[#0c0c10] p-3 font-mono text-[12px] text-white outline-none focus:border-[#5b9cf6]"
          />
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={saveOrigins}
              disabled={savingOrigins}
              className="rounded-full bg-[#f4f4f6] px-4 py-1.5 text-[12px] font-semibold text-[#0d0d10] cursor-pointer"
            >
              {savingOrigins ? "Saving…" : "Save origins"}
            </button>
            {originsSaved ? <span className="text-[12px] text-[#34d399]">Saved</span> : null}
          </div>
        </div>
      </section>

      {/* Webhook Alerts Card */}
      <section className="td-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-[#5b9cf6]" />
            <div>
              <h3 className="text-[14px] font-semibold text-white">Webhook Alerts</h3>
              <p className="text-[12px] text-[#858594]">
                Notify Slack, Discord, or any HTTPS endpoint when errors or latency spike (15-min cooldown).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAlertEnabled((v) => !v)}
            className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              alertEnabled
                ? "border-[#34d399]/35 bg-[#34d399]/12 text-[#6ee7b7]"
                : "border-[#2a2a36] bg-[#16161c] text-[#9c9ca8]"
            }`}
          >
            {alertEnabled ? "Enabled" : "Disabled"}
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-6">
            <label className="mb-1 block text-[11px] text-[#858594]">Webhook URL</label>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/..."
              className="w-full rounded-xl border border-[#23232c] bg-[#0c0c10] px-3 py-2 font-mono text-[12px] text-white placeholder-[#52525e] outline-none focus:border-[#5b9cf6]"
            />
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-[11px] text-[#858594]">Error rate ≥ (%)</label>
            <input
              type="number"
              min="0.1"
              max="100"
              step="0.5"
              value={errThreshold}
              onChange={(e) => setErrThreshold(e.target.value)}
              className="w-full rounded-xl border border-[#23232c] bg-[#0c0c10] px-3 py-2 font-mono text-[12px] text-white outline-none focus:border-[#5b9cf6]"
            />
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-[11px] text-[#858594]">p95 latency ≥ (ms)</label>
            <input
              type="number"
              min="50"
              max="60000"
              step="50"
              value={p95Threshold}
              onChange={(e) => setP95Threshold(e.target.value)}
              className="w-full rounded-xl border border-[#23232c] bg-[#0c0c10] px-3 py-2 font-mono text-[12px] text-white outline-none focus:border-[#5b9cf6]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={saveAlerts}
            disabled={savingAlerts}
            className="rounded-full bg-[#fafafa] px-4 py-1.5 text-[12px] font-semibold text-[#09090b] cursor-pointer disabled:opacity-60"
          >
            {savingAlerts ? "Saving…" : "Save alert rule"}
          </button>
          <button
            type="button"
            onClick={testAlert}
            disabled={testingAlert || !webhookUrl.trim()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2a36] bg-[#16161c] px-3.5 py-1.5 text-[12px] font-medium text-white hover:border-[#5b9cf6] disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-3 w-3" />
            {testingAlert ? "Sending…" : "Send test"}
          </button>
          {alertMessage ? (
            <span className={`text-[12px] ${alertMessage.ok ? "text-[#6ee7b7]" : "text-[#fca5a5]"}`}>
              {alertMessage.text}
            </span>
          ) : null}
        </div>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#f87171]/30 bg-[#f87171]/8 p-5">
        <div>
          <h3 className="text-[14px] font-semibold text-[#fca5a5]">Delete project</h3>
          <p className="text-[12px] text-[#9c9ca8]">
            Permanently removes {project.name} and all its telemetry data.
          </p>
        </div>
        <button
          type="button"
          onClick={deleteProject}
          disabled={deleting}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#f87171] px-4 py-2 text-[12px] font-semibold text-white cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {deleting ? "Deleting…" : "Delete"}
        </button>
      </section>
    </div>
  );
}
