import type { Metadata } from "next";
import { IBM_Plex_Mono, Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter"
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-mono"
});

export const metadata: Metadata = {
  title: "TraceDock — Observability",
  description:
    "Project-isolated telemetry dashboard for API performance, trace waterfalls, grouped errors, and user retention."
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${ibmPlexMono.variable} dark`}>
      <body className="min-h-screen bg-[#09090b] text-[#fafafa] antialiased selection:bg-[#5b9cf6]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
