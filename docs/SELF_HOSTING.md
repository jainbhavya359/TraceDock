# Self-Hosting & Production Checklist

TraceDock runs out of the box with local SQLite (`node:sqlite`, WAL mode) and ships a Docker image for persistent single-node hosting (Railway, Render, Fly.io, AWS ECS/EC2, or a VPS).

> **Important:** Do not deploy the SQLite backend to ephemeral serverless hosts (such as Vercel serverless functions) where the filesystem resets on cold starts. Attach a persistent volume at `/data`—or migrate to PostgreSQL using [`postgres-schema.sql`](../apps/dashboard/src/lib/storage/postgres-schema.sql).

## 1. Docker Deployment (Quickest Production Setup)

```bash
docker build -t tracedock .
docker run -d \
  --name tracedock \
  -p 3001:3001 \
  -v tracedock_data:/data \
  -e TRACEDOCK_DB_PATH=/data/tracedock.db \
  -e TRACEDOCK_RETENTION_DAYS=30 \
  -e TRACEDOCK_CRON_SECRET="$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")" \
  -e TRACEDOCK_ALLOWED_ORIGINS="https://your-app.vercel.app" \
  tracedock
```

Put TraceDock behind HTTPS (Caddy, Nginx, Cloudflare, or platform TLS). The `td_session` cookie automatically sets `Secure` when `x-forwarded-proto: https` is present.

## 2. Connect Deployed Apps (Vercel / AWS / etc.)

In your deployed app's environment variables:

```env
TRACEDOCK_KEY=td_prj_your_project_key
NEXT_PUBLIC_TRACEDOCK_KEY=td_prj_your_project_key
TRACEDOCK_ENDPOINT=https://obs.yourdomain.com/api/v1/ingest
NEXT_PUBLIC_TRACEDOCK_ENDPOINT=https://obs.yourdomain.com/api/v1/ingest
```

In your Next.js app's `next.config.ts`, keep the Node SDKs external so chunks share one global singleton:
```ts
const nextConfig = {
  serverExternalPackages: ["@tracedock-dev/core", "@tracedock-dev/node", "@tracedock-dev/nextjs"]
};
export default nextConfig;
```

Add `https://your-app.vercel.app` (exact origin, no trailing slash) under **Allowed browser origins** on the project's **Setup** tab.

## 3. Daily Retention & Session Cleanup

Schedule a daily HTTP POST (GitHub Actions, Railway cron, or system cron):

```bash
curl -X POST https://obs.yourdomain.com/api/admin/prune \
  -H "Authorization: Bearer $TRACEDOCK_CRON_SECRET"
```

This deletes telemetry older than `TRACEDOCK_RETENTION_DAYS` and removes expired rows from `auth_sessions`.

## 4. Security Measures Built In

- **Passwords:** Salted `crypto.scryptSync` (64-byte key), verified via `crypto.timingSafeEqual`.
- **Anti-enumeration:** Login runs a dummy `scrypt` check when an email does not exist so timing stays constant.
- **Sessions:** Opaque 256-bit random token in an `HttpOnly`, `SameSite=Lax`, HTTPS-`Secure` cookie (`td_session`); only the SHA-256 hash is stored in `auth_sessions`.
- **Rate limiting:** In-memory token buckets on `/api/auth/login` (10/min per IP+email), `/api/auth/signup` (5/min per IP), and `/api/v1/ingest` (`TRACEDOCK_RATE_LIMIT_PER_MIN`).
- **CSRF guard:** `isSameOriginRequest()` rejects cross-origin `POST` requests to `/api/auth/*`.
- **Project isolation:** Every `/projects/[id]/**` page and `/api/projects/**` endpoint verifies `owner_id === session.user.id`, and every telemetry/error-sample query filters strictly by `project_id`.
- **Project ingest keys:** Stored strictly as SHA-256 hashes; browser requests enforce each project's `allowedOrigins`.

## 5. Moving to PostgreSQL (Multi-Instance Scale)

1. Provision PostgreSQL (Neon, Supabase, RDS, or Railway Postgres).
2. Apply [`apps/dashboard/src/lib/storage/postgres-schema.sql`](../apps/dashboard/src/lib/storage/postgres-schema.sql).
3. Add a `PostgresTelemetryStore` implementing `TelemetryStore` and swap it inside `apps/dashboard/src/lib/runtime.ts`.
   *(All SQLite queries are currently synchronous—converting `TelemetryStore` methods to `Promise<...>` is the one interface step required for `pg`.)*
