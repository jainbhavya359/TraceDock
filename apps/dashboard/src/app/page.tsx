import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, ArrowRight, Bell, CheckCircle2, FolderKanban, ShieldCheck } from "lucide-react";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (user) redirect("/projects");

  return (
    <div className="min-h-screen bg-[#09090b] text-[#fafafa]">
      {/* Minimal top nav */}
      <header className="border-b border-[#1c1c23] bg-[#0c0c0f]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between px-5 md:px-8">
          <Link href="/" className="text-[17px] font-bold tracking-tight text-white">
            Trace<span className="text-[#5b9cf6]">Dock</span>
          </Link>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[#a1a1aa] transition-colors hover:text-white"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="td-btn-violet inline-flex items-center gap-1.5 px-4 py-1.5 text-[13px] font-semibold"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1160px] px-5 md:px-8">
        {/* Hero */}
        <section className="grid items-center gap-10 py-16 md:grid-cols-12 md:py-24">
          <div className="space-y-6 md:col-span-6">
            <span className="td-pill td-pill-violet">Local-first · Self-hostable · Zero bloat</span>

            <h1 className="text-[38px] leading-[1.08] font-bold tracking-tight text-white md:text-[50px]">
              Calm observability for every project you ship.
            </h1>

            <p className="max-w-lg text-[15px] leading-relaxed text-[#a1a1aa]">
              Connect Next.js, Node, or browser apps in 2 lines. Trace API waterfalls to MongoDB
              queries, group errors automatically, track Web Vitals, and get webhook alerts—all
              isolated per project.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/signup"
                className="td-btn-violet inline-flex items-center gap-2 px-5 py-2.5 text-[14px] font-semibold"
              >
                Create free account
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-full border border-[#2a2a36] bg-[#141419] px-5 py-2.5 text-[14px] font-medium text-[#e4e4e7] transition-colors hover:border-[#3e3e4d] hover:text-white"
              >
                Sign in
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-[12px] text-[#71717a]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#34d399]" />
                1-click sample project
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#34d399]" />
                PII redacted by default
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#34d399]" />
                SQLite &amp; Postgres ready
              </span>
            </div>
          </div>

          {/* 2-line setup + crisp miniature telemetry preview */}
          <div className="space-y-4 md:col-span-6">
            <div className="td-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#1f1f27] bg-[#0d0d11] px-4 py-2.5">
                <span className="font-mono text-[11px] text-[#93c5fd]">src/instrumentation.ts</span>
                <span className="font-mono text-[10px] text-[#686873]">2 lines</span>
              </div>
              <pre className="overflow-x-auto bg-[#0b0b0f] p-5 font-mono text-[12.5px] leading-relaxed text-[#e4e4e7]">
                <span className="text-[#93c5fd]">import</span> {"{ connectTraceDock }"}{" "}
                <span className="text-[#93c5fd]">from</span>{" "}
                <span className="text-[#6ee7b7]">&quot;@tracedock-dev/nextjs&quot;</span>;{"\n"}
                <span className="text-[#93c5fd]">export const</span> register = connectTraceDock(
                {"{"} key: process.env.TRACEDOCK_KEY! {"}"});
              </pre>
            </div>

            <div className="td-card grid grid-cols-3 gap-3 p-4">
              <div className="rounded-xl border border-[#1f1f27] bg-[#141419] p-3">
                <div className="text-[10px] text-[#71717a]">p95 Latency</div>
                <div className="mt-1 font-mono text-[19px] font-semibold text-white tabular-nums">
                  161ms
                </div>
                <div className="mt-1 font-mono text-[10px] text-[#34d399]">↓ 28% vs prev</div>
              </div>
              <div className="rounded-xl border border-[#1f1f27] bg-[#141419] p-3">
                <div className="text-[10px] text-[#71717a]">Error Rate</div>
                <div className="mt-1 font-mono text-[19px] font-semibold text-white tabular-nums">
                  0.0%
                </div>
                <div className="mt-1 font-mono text-[10px] text-[#5b9cf6]">0 active errors</div>
              </div>
              <div className="rounded-xl border border-[#1f1f27] bg-[#141419] p-3">
                <div className="text-[10px] text-[#71717a]">Status</div>
                <div className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#34d399]">
                  <span className="h-2 w-2 rounded-full bg-[#34d399]" />
                  Live
                </div>
                <div className="mt-1 font-mono text-[10px] text-[#71717a]">API + Web</div>
              </div>
            </div>
          </div>
        </section>

        {/* Core features */}
        <section className="grid gap-4 border-t border-[#1c1c23] py-14 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: FolderKanban,
              title: "Project Isolation",
              body: "Each account owns isolated projects with hashed keys, live connection checks, and origin rules."
            },
            {
              icon: Activity,
              title: "Trace Waterfalls",
              body: "See exact HTTP → DB → external spans, linear-interpolated p50/p95/p99, and N+1 query detection."
            },
            {
              icon: Bell,
              title: "Webhook Alerts",
              body: "Ping Slack, Discord, or any HTTPS hook when error rates or p95 latency breach your thresholds."
            },
            {
              icon: ShieldCheck,
              title: "Privacy by Default",
              body: "Secrets, tokens, cookies, emails, and card numbers are redacted in the SDK and again on ingest."
            }
          ].map(({ icon: Icon, title, body }) => (
            <div key={title} className="td-card p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#262630] bg-[#15151b] text-[#5b9cf6]">
                <Icon className="h-4.5 w-4.5" />
              </div>
              <h2 className="mt-4 text-[14px] font-semibold text-white">{title}</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#9c9ca8]">{body}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-[#1c1c23] py-6">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-2 px-5 font-mono text-[11px] text-[#686873] md:px-8">
          <span>TraceDock · Self-hostable Telemetry &amp; Observability</span>
          <span>Run locally with SQLite or deploy with Docker</span>
        </div>
      </footer>
    </div>
  );
}
