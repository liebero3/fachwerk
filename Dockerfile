# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/schema/package.json packages/schema/package.json
COPY packages/portal-paket/package.json packages/portal-paket/package.json
COPY packages/fach/package.json packages/fach/package.json
COPY packages/svws/package.json packages/svws/package.json
COPY apps/extraktor/package.json apps/extraktor/package.json
COPY apps/kern/package.json apps/kern/package.json
COPY apps/portal/package.json apps/portal/package.json
RUN npm ci --no-audit --no-fund

FROM deps AS builder
WORKDIR /app
COPY packages ./packages
COPY apps ./apps
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm -w @fachwerk/kern run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV FACHWERK_DB_PATH=/app/data/fachwerk.sqlite
ENV FACHWERK_BACKUP_DIR=/app/backups

# Hinweis: musterschule.json und der SVWS-Extraktor sind bewusst NICHT Teil des Produktiv-Images.
RUN mkdir -p /app/data /app/backups && chown -R node:node /app /app/data /app/backups

COPY --from=builder --chown=node:node /app/apps/kern/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/kern/.next/static ./apps/kern/.next/static
COPY --from=builder --chown=node:node /app/apps/kern/public ./apps/kern/public

USER node
EXPOSE 3000
CMD ["node", "apps/kern/server.js"]
