# Production container for TraceDock Dashboard + Ingestion API (Node 22)
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY packages/node/package.json ./packages/node/
COPY packages/nextjs/package.json ./packages/nextjs/
COPY packages/browser/package.json ./packages/browser/
COPY apps/dashboard/package.json ./apps/dashboard/
COPY apps/demo/package.json ./apps/demo/
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build --workspace=@tracedock-dev/core \
 && npm run build --workspace=@tracedock-dev/dashboard

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
ENV TRACEDOCK_DB_PATH=/data/tracedock.db

RUN mkdir -p /data && chown -R node:node /data
USER node

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/core ./packages/core
COPY --from=builder --chown=node:node /app/apps/dashboard ./apps/dashboard

VOLUME ["/data"]
EXPOSE 3001
CMD ["npm", "run", "start", "--workspace=@tracedock-dev/dashboard"]
