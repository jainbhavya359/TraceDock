/**
 * @tracedock-dev/browser — Zero-dependency Core Web Vitals collector.
 *
 * Uses native `PerformanceObserver` directly for LCP, INP, CLS, and TTFB so
 * we avoid adding the `web-vitals` package to our `<5KB` gzipped bundle.
 */

export type VitalName = "LCP" | "INP" | "CLS" | "TTFB";
export type VitalRating = "good" | "needs-improvement" | "poor";

export function rateVital(metric: VitalName, value: number): VitalRating {
  if (metric === "LCP") return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
  if (metric === "INP") return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
  if (metric === "CLS") return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
  return value <= 800 ? "good" : value <= 1800 ? "needs-improvement" : "poor";
}

export function observeWebVitals(
  onMetric: (metric: VitalName, value: number) => void,
  onEarlyFlush?: () => void
): () => void {
  if (typeof window === "undefined" || typeof PerformanceObserver === "undefined") {
    return () => {};
  }

  const observers: PerformanceObserver[] = [];
  let lcp = 0;
  let cls = 0;
  let inp = 0;
  let reportedFinal = false;
  let reportedEarlyTtfb = false;
  let reportedEarlyLcp = false;
  let earlyTimer: ReturnType<typeof setTimeout> | null = null;

  const observe = (type: string, cb: (list: PerformanceObserverEntryList) => void) => {
    try {
      const o = new PerformanceObserver(cb);
      o.observe({ type, buffered: true } as PerformanceObserverInit);
      observers.push(o);
    } catch {
      // Unsupported entry type in older browsers.
    }
  };

  const readTtfb = (): number => {
    try {
      const nav = performance.getEntriesByType?.("navigation")[0] as
        | (PerformanceEntry & { responseStart?: number })
        | undefined;
      if (nav?.responseStart && nav.responseStart > 0) {
        return Math.round(nav.responseStart);
      }
    } catch {
      // Ignore missing Navigation Timing API.
    }
    return 0;
  };

  observe("largest-contentful-paint", (list) => {
    const last = list.getEntries().at(-1);
    if (last) lcp = Math.round(last.startTime);
  });

  observe("layout-shift", (list) => {
    for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
      if (!entry.hadRecentInput && entry.value) cls += entry.value;
    }
  });

  observe("event", (list) => {
    for (const entry of list.getEntries()) {
      if (entry.duration > inp) inp = Math.round(entry.duration);
    }
  });

  // Send an early snapshot ~3.5s after mount so dashboards populate right away
  // without waiting for the user to close or switch tabs.
  earlyTimer = setTimeout(() => {
    if (reportedFinal) return;
    let emitted = false;
    const ttfb = readTtfb();
    if (ttfb > 0 && !reportedEarlyTtfb) {
      reportedEarlyTtfb = true;
      onMetric("TTFB", ttfb);
      emitted = true;
    }
    if (lcp > 0 && !reportedEarlyLcp) {
      reportedEarlyLcp = true;
      onMetric("LCP", lcp);
      emitted = true;
    }
    if (emitted && onEarlyFlush) onEarlyFlush();
  }, 3500);

  const emitFinal = () => {
    if (reportedFinal) return;
    reportedFinal = true;
    if (earlyTimer) {
      clearTimeout(earlyTimer);
      earlyTimer = null;
    }
    const ttfb = readTtfb();
    if (ttfb > 0 && !reportedEarlyTtfb) onMetric("TTFB", ttfb);
    if (lcp > 0 && !reportedEarlyLcp) onMetric("LCP", lcp);
    if (inp > 0) onMetric("INP", inp);
    if (cls > 0) onMetric("CLS", Math.round(cls * 1000) / 1000);
  };

  const onHide = () => {
    if (document.visibilityState === "hidden") emitFinal();
  };

  window.addEventListener("pagehide", emitFinal);
  document.addEventListener("visibilitychange", onHide);

  return () => {
    if (earlyTimer) clearTimeout(earlyTimer);
    window.removeEventListener("pagehide", emitFinal);
    document.removeEventListener("visibilitychange", onHide);
    for (const o of observers) o.disconnect();
  };
}
