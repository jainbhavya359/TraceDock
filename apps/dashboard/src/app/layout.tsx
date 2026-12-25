/**
 * @tracedock/dashboard — Root layout.
 *
 * Loads distinct services once on the server so the sidebar/header service
 * selector stays hydrated without leaking any read API key to client code.
 */
import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { getRuntime } from "@/lib/runtime";
import "./globals.css";

export const metadata: Metadata = {
  title: "TraceDock — Telemetry & Observability Dashboard",
  description:
    "Traces, API bottlenecks, grouped errors, Web Vitals, and user retention correlation."
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  let services: string[] = [];
  try {
    services = getRuntime().store.getServices();
  } catch {
    services = [];
  }

  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased selection:bg-sky-500/30">
        <Suspense fallback={<div className="min-h-screen bg-[#090d14]" />}>
          <AppShell services={services}>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
