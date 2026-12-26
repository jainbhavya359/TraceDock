/**
 * @tracedock/dashboard — Root layout.
 *
 * Loads distinct services once on the server so the header service selector
 * stays hydrated without leaking any read API key to client code.
 */
import type { Metadata } from "next";
import { IBM_Plex_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { getRuntime } from "@/lib/runtime";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta"
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-mono"
});

export const metadata: Metadata = {
  title: "TraceDock — Observability",
  description:
    "Systematic observability for API performance, trace waterfalls, grouped errors, Web Vitals, and retention impact."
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
    <html lang="en" className={`${plusJakarta.variable} ${ibmPlexMono.variable}`}>
      <body className="min-h-screen bg-[#ecebe4] text-[#141210] antialiased selection:bg-[#f5ec2b] selection:text-[#141210]">
        <Suspense fallback={<div className="min-h-screen bg-[#ecebe4]" />}>
          <AppShell services={services}>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
