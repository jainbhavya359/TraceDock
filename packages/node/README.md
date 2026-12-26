# @tracedock-dev/node

Node.js telemetry SDK for [TraceDock](https://github.com/jainbhavya359/TraceDock) with `AsyncLocalStorage` trace propagation, **zero-wrapper automatic HTTP tracing** (uses Node 22's `process.getBuiltinModule("node:http")` so it stays Edge-bundler safe), Express middleware, and graceful shutdown flushing.

**Requires:** Node.js `>= 22.0.0`.

## Install

```bash
npm install @tracedock-dev/node
```

## Quick Start (2 lines)

```ts
import { connectTraceDock } from "@tracedock-dev/node";

// Auto-traces all incoming HTTP requests and sends a boot heartbeat.
connectTraceDock({
  key: process.env.TRACEDOCK_KEY!,
  endpoint: process.env.TRACEDOCK_ENDPOINT // defaults to http://localhost:3001/api/v1/ingest
});
```

Opt out of automatic HTTP patching with `autoTrace: false`, or customize with `autoTrace: { pathPrefix: "/api/" }`.

## License

MIT
