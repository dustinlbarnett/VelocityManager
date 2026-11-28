# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package*.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

LABEL org.opencontainers.image.title="VelocityManager" \
      org.opencontainers.image.description="Real-time Velocity Minecraft proxy monitoring dashboard and Hangar plugin manager" \
      org.opencontainers.image.source="https://github.com/dustinlbarnett/VelocityManager"

ENV NODE_ENV=production \
    PORT=3000

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund && \
    npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.js ./server.js

# Pre-create persistent plugin storage owned by non-root user 'node' (UID 1000)
# so Docker named volumes inherit writable ownership on first mount.
RUN mkdir -p /app/data/plugins && \
    chown -R node:node /app

USER node

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
