"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isSignup = mode === "signup";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = isSignup ? "/api/auth/signup" : "/api/auth/login";
      const payload = isSignup ? { name, email, password } : { email, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Something went wrong.");
        return;
      }
      router.push("/projects");
      router.refresh();
    } catch {
      setError("Network error. Is the dashboard server running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0a0a0c] px-5 py-12">
      <div className="grid w-full max-w-[920px] gap-5 lg:grid-cols-12">
        <div className="td-violet-card flex flex-col justify-between p-8 lg:col-span-5">
          <div>
            <div className="text-[20px] font-bold tracking-tight text-white">
              Trace<span className="text-[#5b9cf6]">Dock</span>
            </div>
            <h1 className="mt-8 text-[28px] leading-[1.15] font-semibold tracking-tight text-[#fafafa]">
              Clean observability for every project you build.
            </h1>
            <p className="mt-3 text-[13px] leading-relaxed text-[#a1a1aa]">
              Sign in, create a project, paste 2 lines into your app, and inspect isolated traces, latency, errors, and retention.
            </p>
          </div>
          <ul className="mt-8 space-y-2.5 text-[12px] font-medium text-[#d4d4d8]">
            {[
              "One key connects API & browser to one project",
              "Real-time Connected / Waiting verification",
              "Local-first SQLite with full data isolation"
            ].map((line) => (
              <li key={line} className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#5b9cf6]" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="td-card flex flex-col justify-center p-8 lg:col-span-7">
          <div className="text-[11px] font-semibold tracking-wider text-[#5b9cf6] uppercase">
            {isSignup ? "Create Account" : "Sign In"}
          </div>
          <h2 className="mt-1 text-[24px] font-semibold tracking-tight text-white">
            {isSignup ? "Start monitoring your projects" : "Welcome back"}
          </h2>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            {isSignup ? (
              <div>
                <label htmlFor="td-name" className="mb-1.5 block text-[12px] text-[#9c9ca8]">
                  Name
                </label>
                <input
                  id="td-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-xl border border-[#262630] bg-[#16161b] px-4 py-2.5 text-[13px] text-white placeholder-[#5c5c6a] outline-none focus:border-[#5b9cf6]"
                />
              </div>
            ) : null}

            <div>
              <label htmlFor="td-email" className="mb-1.5 block text-[12px] text-[#9c9ca8]">
                Email
              </label>
              <input
                id="td-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-[#262630] bg-[#16161b] px-4 py-2.5 text-[13px] text-white placeholder-[#5c5c6a] outline-none focus:border-[#5b9cf6]"
              />
            </div>

            <div>
              <label htmlFor="td-password" className="mb-1.5 block text-[12px] text-[#9c9ca8]">
                Password
              </label>
              <input
                id="td-password"
                type="password"
                required
                minLength={isSignup ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isSignup ? "At least 8 characters" : "Enter your password"}
                className="w-full rounded-xl border border-[#262630] bg-[#16161b] px-4 py-2.5 text-[13px] text-white placeholder-[#5c5c6a] outline-none focus:border-[#5b9cf6]"
              />
            </div>

            {error ? (
              <div className="rounded-xl border border-[#f87171]/40 bg-[#f87171]/12 px-3.5 py-2.5 text-[12px] text-[#fca5a5]">
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={loading}
              className="td-btn-violet inline-flex w-full items-center justify-center gap-2 py-3 text-[13px] font-semibold disabled:opacity-60 cursor-pointer"
            >
              <span>{loading ? "Please wait…" : isSignup ? "Create account" : "Sign in"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <p className="mt-6 text-center text-[12px] text-[#858594]">
            {isSignup ? "Already have an account? " : "New to TraceDock? "}
            <Link
              href={isSignup ? "/login" : "/signup"}
              className="font-semibold text-[#5b9cf6] hover:underline"
            >
              {isSignup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
