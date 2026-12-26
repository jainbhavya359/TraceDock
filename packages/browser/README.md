# @tracedock-dev/browser

Lightweight (`~2.7 KB` gzipped), zero-dependency browser telemetry SDK for [TraceDock](https://github.com/jainbhavya359/TraceDock). Tracks page views, SPA route changes, Core Web Vitals (`TTFB`, `LCP`, `INP`, `CLS`), JS errors, and correlated `fetch` calls using `navigator.sendBeacon`.

## Install

```bash
npm install @tracedock-dev/browser
```

## Next.js App Router (`TraceDockProvider`)

```tsx
"use client";
import { useEffect } from "react";
import { initTraceDock } from "@tracedock-dev/browser";

export function TraceDockProvider() {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_TRACEDOCK_KEY;
    if (!key) return;
    const td = initTraceDock({
      key,
      endpoint: process.env.NEXT_PUBLIC_TRACEDOCK_ENDPOINT // optional locally
    });
    return () => td.destroy();
  }, []);
  return null;
}
```

Render `<TraceDockProvider />` once inside your root `src/app/layout.tsx`.

## Plain HTML / Script Tag

```html
<script src="https://unpkg.com/@tracedock-dev/browser/dist/index.global.js"></script>
<script>
  TraceDock.initTraceDock({ key: "td_prj_your_project_key" });
</script>
```

## License

MIT
