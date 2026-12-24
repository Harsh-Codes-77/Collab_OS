# Multi-stage Dockerfile for CollabOS
FROM node:22-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ENV NODE_OPTIONS=--max-old-space-size=4096
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app/backend

# Install build tools for better-sqlite3 native build and poppler-utils (pdftotext).
# Code execution runs via an external RUNNER_URL sandbox service (no Docker daemon in container).
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    poppler-utils \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY backend/package*.json ./
RUN npm ci --omit=dev --maxsockets=2 --fetch-retries=10 --fetch-retry-mintimeout=5000 --fetch-retry-maxtimeout=60000 --fetch-timeout=600000

COPY backend/ ./
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

ENV NODE_ENV=production
ENV PORT=5000
ENV DB_PATH=/data/collabos.db
ENV TRANSFORMERS_CACHE=/app/.transformers-cache

ARG PRELOAD_MODEL=1
RUN mkdir -p /data /app/.transformers-cache && if [ "$PRELOAD_MODEL" = "1" ]; then node scripts/download-model.js; fi && chown -R node:node /data /app /app/.transformers-cache
USER node

EXPOSE 5000
CMD ["node", "server.js"]
