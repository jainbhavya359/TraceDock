/**
 * @tracedock-dev/demo — Standalone runnable demo app wired with real TraceDock SDKs.
 *
 * Shows a real host application sending live traces, N+1 DB bursts, slow
 * aggregations, external call spans, and redacted errors to TraceDock Dashboard
 * (`http://localhost:3001/api/v1/ingest`).
 *
 * Run:
 *   npm.cmd run demo
 * Then visit:
 *   http://localhost:3000
 */
import http from "node:http";
import type { BatchSender } from "@tracedock-dev/core";
import {
  NodeTelemetryClient,
  withSpan,
  runWithTrace,
  getActiveTrace,
  type TraceContext
} from "@tracedock-dev/node";
import { withTelemetry, createTracedFetch } from "@tracedock-dev/nextjs";

const DEMO_PORT = Number(process.env.DEMO_PORT ?? 3000);
const TRACEDOCK_ENDPOINT =
  process.env.TRACEDOCK_ENDPOINT ?? "http://localhost:3001/api/v1/ingest";
const TRACEDOCK_KEY = process.env.TRACEDOCK_SERVER_INGEST_KEY ?? "td_srv_change_me";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createDemoClient(senderOverride?: BatchSender) {
  return new NodeTelemetryClient({
    service: "tracedock-demo-app",
    endpoint: senderOverride ? undefined : TRACEDOCK_ENDPOINT,
    apiKey: senderOverride ? undefined : TRACEDOCK_KEY,
    batcher: { maxBatchSize: 20, flushIntervalMs: 1500 },
    ...(senderOverride ? { sender: senderOverride } : {})
  });
}

export function createDemoHandlers(client: NodeTelemetryClient) {
  const tracedFetch = createTracedFetch(
    async (_input, _init) => {
      await sleep(240);
      return new Response(JSON.stringify({ chargeId: "ch_demo_001" }), { status: 200 });
    },
    { client, propagateOrigins: ["https://billing.internal"] }
  );

  const orders = withTelemetry(
    async () => {
      await withSpan(
        { name: "db.find orders", kind: "db", dbSystem: "mongodb", dbCollection: "orders", dbOperation: "find", client },
        () => sleep(35)
      );
      return Response.json({ items: ["ord_101", "ord_102", "ord_103"] });
    },
    { client, route: "/api/orders" }
  );

  const customersNPlusOne = withTelemetry(
    async () => {
      const ids = Array.from({ length: 10 }, (_, i) => `cust_${i + 1}`);
      for (const id of ids) {
        await withSpan(
          {
            name: "db.findOne subscriptions",
            kind: "db",
            dbSystem: "mongodb",
            dbCollection: "subscriptions",
            dbOperation: "findOne",
            attributes: { customer_id: id },
            client
          },
          () => sleep(18)
        );
      }
      return Response.json({ count: ids.length, note: "Intentional N+1 staircase demo" });
    },
    { client, route: "/api/customers" }
  );

  const slowExport = withTelemetry(
    async () => {
      await withSpan(
        {
          name: "db.aggregate ledger_entries",
          kind: "db",
          dbSystem: "mongodb",
          dbCollection: "ledger_entries",
          dbOperation: "aggregate",
          client
        },
        () => sleep(620)
      );
      return Response.json({ exported: true, rows: 42_500 });
    },
    { client, route: "/api/reports/export" }
  );

  const failingCheckout = withTelemetry(
    async () => {
      await withSpan(
        { name: "db.findOne cart", kind: "db", dbSystem: "mongodb", dbCollection: "carts", dbOperation: "findOne", client },
        () => sleep(25)
      );
      await tracedFetch("https://billing.internal/v1/charge", { method: "POST" });
      throw new Error("Stripe charge failed for buyer@acme.example with sk_live_secretvalue12345");
    },
    { client, route: "/api/checkout" }
  );

  return { orders, customersNPlusOne, slowExport, failingCheckout };
}

function demoHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>TraceDock Demo App</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #090d14; color: #e6edf7; max-width: 720px; margin: 48px auto; padding: 0 20px; }
    h1 { font-size: 1.5rem; margin-bottom: 4px; }
    p { color: #8b9bb4; font-size: 0.9rem; }
    .grid { display: grid; gap: 12px; margin-top: 24px; }
    button { background: #0f1622; color: #e6edf7; border: 1px solid #1e2a3d; padding: 14px 16px; border-radius: 10px; text-align: left; cursor: pointer; font-size: 0.92rem; }
    button:hover { border-color: #38bdf8; }
    pre { background: #0f1622; border: 1px solid #1e2a3d; border-radius: 10px; padding: 14px; font-size: 0.82rem; overflow-x: auto; margin-top: 20px; }
    a { color: #38bdf8; }
  </style>
</head>
<body>
  <h1>TraceDock Demo App</h1>
  <p>Click any endpoint below to emit live correlated traces straight to your local dashboard at <a href="http://localhost:3001" target="_blank">localhost:3001</a>.</p>
  <div class="grid">
    <button onclick="call('/api/orders', 'GET')"><strong>GET /api/orders</strong> — Fast indexed query (~35ms)</button>
    <button onclick="call('/api/customers', 'GET')"><strong>GET /api/customers</strong> — Intentional N+1 staircase (10 DB spans)</button>
    <button onclick="call('/api/reports/export', 'POST')"><strong>POST /api/reports/export</strong> — Slow aggregation bottleneck (~620ms)</button>
    <button onclick="call('/api/checkout', 'POST')"><strong>POST /api/checkout</strong> — External fetch + redacted 500 error</button>
  </div>
  <pre id="out">Click a button to run a traced request...</pre>
  <script>
    async function call(url, method) {
      const out = document.getElementById('out');
      out.textContent = 'Running ' + method + ' ' + url + '...';
      const res = await fetch(url, { method, headers: { 'x-session-id': 'demo_session_1', 'x-visitor-id': 'demo_visitor_1' } });
      const traceId = res.headers.get('x-trace-id');
      const body = await res.json();
      out.innerHTML = 'Status: ' + res.status + '\\nTrace ID: ' + traceId +
        '  (<a href="http://localhost:3001/traces/' + traceId + '" target="_blank">Open Waterfall →</a>)\\n\\n' +
        JSON.stringify(body, null, 2);
    }
  </script>
</body>
</html>`;
}

// Start HTTP server only when executed directly.
const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));

if (isDirectRun) {
  const client = createDemoClient();
  const handlers = createDemoHandlers(client);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${DEMO_PORT}`);
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(demoHtml());
      return;
    }

    const webHeaders = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") webHeaders.set(k, v);
      else if (Array.isArray(v)) webHeaders.set(k, v.join(", "));
    }
    const webReq = new Request(url.href, { method: req.method ?? "GET", headers: webHeaders });

    let response: Response;
    if (url.pathname === "/api/orders") response = await handlers.orders(webReq);
    else if (url.pathname === "/api/customers") response = await handlers.customersNPlusOne(webReq);
    else if (url.pathname === "/api/reports/export") response = await handlers.slowExport(webReq);
    else if (url.pathname === "/api/checkout") response = await handlers.failingCheckout(webReq);
    else response = new Response("Not Found", { status: 404 });

    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(await response.text());
  });

  server.listen(DEMO_PORT, () => {
    console.warn(`TraceDock demo running at http://localhost:${DEMO_PORT}`);
    console.warn(`Sending telemetry to ${TRACEDOCK_ENDPOINT}`);
  });
}

// Re-export helpers for completeness
export { runWithTrace, getActiveTrace, type TraceContext };
