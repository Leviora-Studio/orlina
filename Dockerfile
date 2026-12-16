# syntax=docker/dockerfile:1

# Basis-Image per Digest gepinnt (Tag als Lesehilfe); Dependabot schlägt Updates vor.
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base

# ---- Dependencies (inkl. Build-Tools für native Module) ----
FROM base AS deps
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

# ---- Build ----
FROM base AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Nicht-sensitive Platzhalter gelten nur für diesen Build-Schritt. Die Runtime
# erhält ihre echten Werte ausschließlich beim Containerstart aus der Umgebung.
RUN AUTH_SECRET="build-time-placeholder-secret-please-override-xxxx" \
    ENCRYPTION_KEY="0000000000000000000000000000000000000000000000000000000000000000" \
    OIDC_ISSUER="http://localhost:3000" \
    OIDC_CLIENT_ID="build-placeholder" \
    OIDC_CLIENT_SECRET="build-placeholder" \
    npm run build

# ---- Runtime (schlank) ----
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Zeitzone Europe/Berlin (für Logs/rohe Date-Nutzung; Anzeige nutzt zusätzlich
# explizit Intl mit timeZone). tzdata, damit TZ auf Debian-slim auflöst.
ENV TZ=Europe/Berlin
# PDF-Reports: Chromium (Debian) für die HTML→PDF-Erzeugung; Templates sind
# skript- und netzwerkfrei, daher ohne Namespace-Sandbox im Container.
ENV PDF_CHROMIUM_PATH=/usr/bin/chromium
ENV PDF_CHROMIUM_NO_SANDBOX=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends tzdata chromium \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 1001 nodejs && useradd -u 1001 -g nodejs -m nextjs

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/drizzle ./drizzle

# App-Code bleibt root-eigen und für den Laufzeitnutzer nur lesbar. Beschreibbar
# sind ausschließlich das Upload-Verzeichnis (Volume; DB liegt im
# Postgres-Container) und der Next.js-Laufzeitcache.
RUN mkdir -p /app/uploads /app/.next/cache \
  && chown nextjs:nodejs /app/uploads /app/.next/cache

USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
