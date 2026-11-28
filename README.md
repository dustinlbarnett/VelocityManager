# VelocityManager

> [!WARNING]
> **Disclaimer:** This application is **vibe coded** and provided as-is. Please review the code, security posture, and deployment settings carefully—and test in a non-production environment—before running it against production Minecraft/Velocity infrastructure.

Real-time **Velocity Minecraft proxy** monitoring dashboard, live WebSocket latency telemetry console, and **PaperMC Hangar** plugin manager.

**Repository:** [github.com/dustinlbarnett/VelocityManager](https://github.com/dustinlbarnett/VelocityManager)

VelocityManager monitors proxy health, player counts, and P50/P95/P99 latency metrics without page reloads, connects to live Velocity or Minecraft servers over TCP Server List Ping (SLP), checks Velocity and plugin update availability against official PaperMC APIs, and manages Velocity plugins directly from [hangar.papermc.io](https://hangar.papermc.io/).

---

## Features

- **Real-Time WebSocket Telemetry** — Pushes proxy operating status, player counts, throughput, memory/CPU metrics, and live latency time-series (`Avg`, `P95`, `P99`) over `/ws` with automatic reconnect and stale-socket heartbeat pruning.
- **Velocity & Plugin Update Tracking** — Queries the **PaperMC Fill v3 API** (`fill.papermc.io`) and **Hangar API v1** to surface outdated Velocity builds or plugins right on the Overview screen, with one-click check and update actions.
- **PaperMC Hangar Plugin Manager** — Browse, filter, and search Velocity-compatible plugins on Hangar, inspect Release/Snapshot versions, stream `.jar` downloads directly into `data/plugins/` with SHA-256 verification, toggle enable/disable (`.jar` ↔ `.jar.disabled`), and uninstall cleanly.
- **Backend Server Matrix & Live TCP SLP Probing** — Monitor backend Paper/Folia/Velocity nodes, run live Minecraft TCP SLP pings (respecting a safe cooldown to avoid throttling monitored servers), and add/remove backend routes.
- **Stabilized Player Roster** — Alphabetically sorted player directory synced on a calm 10-second cadence so usernames stay readable without jumping around the table, with quick server transfer and kick actions.
- **Interactive Console Terminal** — Live-streaming Velocity console log viewer with command history and built-in proxy commands (`glist`, `send`, `kick`, `alert`, `ping`, `velocity info`, `velocity plugins`, `velocity reload`, `start`, `stop`, `restart`, `clear`).

---

## Quick Start

### Option 1: Docker Compose (Recommended — Pre-Built GHCR Image)

Requires Docker Engine with the Compose plugin. Pulls the multi-arch (`linux/amd64` and `linux/arm64`) image directly from **GitHub Container Registry** (`ghcr.io`) without cloning or compiling locally:

```bash
curl -fsSLO https://raw.githubusercontent.com/dustinlbarnett/VelocityManager/main/compose.yaml
docker compose up -d
```

Open `http://localhost:3000` in your browser. Downloaded Hangar plugins and manifests persist in the `velocitymanager_data` Docker volume (`/app/data`).

Example `compose.yaml` (included in the repository):

```yaml
services:
  velocitymanager:
    image: ghcr.io/dustinlbarnett/velocitymanager:${VELOCITYMANAGER_TAG:-latest}
    container_name: velocitymanager
    restart: unless-stopped
    ports:
      - "${VELOCITYMANAGER_PORT:-3000}:3000"
    environment:
      NODE_ENV: production
      PORT: 3000
    volumes:
      - velocitymanager_data:/app/data
      # Optional: mount a host Velocity plugins directory directly (ensure UID 1000 write access)
      # - /opt/velocity/plugins:/app/data/plugins
    extra_hosts:
      - "host.docker.internal:host-gateway"
    healthcheck:
      test:
        [
          "CMD",
          "node",
          "-e",
          "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
        ]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 15s

volumes:
  velocitymanager_data:
```

To upgrade later, run `docker compose pull && docker compose up -d`. See **[DOCKER.md](./DOCKER.md)** for version pinning, custom ports, host Velocity `plugins/` bind mounts, `host.docker.internal` networking, and building locally from source.

---

### Option 2: Local Node.js Setup

Requires **Node.js 20+** (Node.js 22 LTS recommended).

#### Development Mode

```bash
npm install
npm run dev
```

Starts the Express API/WebSocket server with Vite middleware on `http://localhost:3000`.

#### Production Build

```bash
npm install
npm run build
npm start
```

Compiles the React frontend into `dist/`, bundles the server into `server.js`, and starts the production Node server on port `3000`.

---

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP and WebSocket server listening port |
| `NODE_ENV` | `development` | Set to `production` to serve static `dist/` assets instead of Vite middleware |

Refer to `.env.example` for optional environment variable scaffolding.

---

## Monitoring a Live Velocity Proxy

1. Open **Proxy Target** in the dashboard sidebar.
2. Select **External Velocity Proxy (Live TCP SLP)**.
3. Enter the reachable proxy hostname/IP and port (default Velocity port `25577`, or `host.docker.internal` when running in Docker alongside a host Velocity process).
4. Click **Save & Apply Target**.

> **Protection for Monitored Servers:** Automated background external SLP polling enforces a minimum **5-second** proxy interval (and **10-second** cooldown for external backend nodes) with cached DNS resolution so monitored Velocity and Paper instances do not hit connection throttling.

---

## Console Commands

In the **Terminal** tab, you can execute Velocity-style operational commands directly:

| Command | Description |
| --- | --- |
| `help` | List all supported console commands |
| `glist` | Show online player counts and rosters grouped by backend node |
| `send <player> <server>` | Transfer an online player to another backend node |
| `kick <player> [reason]` | Disconnect a player session from the proxy |
| `alert <message>` | Emit a network-wide broadcast event |
| `ping [node]` | Probe one or all backend servers for RTT latency |
| `velocity info` | Display proxy version, mode, uptime, heap usage, and average RTT |
| `velocity plugins` | List installed Hangar plugins and enabled/disabled state |
| `velocity reload` | Reload proxy configuration state |
| `start` / `stop` / `restart` | Control proxy lifecycle state |
| `clear` | Clear console log buffer |

---

## Available Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `npm run dev` | `tsx server.ts` | Start full-stack dev server on port 3000 |
| `npm run build` | `vite build && esbuild server.ts ...` | Build production frontend (`dist/`) and server (`server.js`) |
| `npm start` | `NODE_ENV=production node server.js` | Run compiled production server |
| `npm run lint` | `tsc --noEmit` | Run TypeScript type checks |
| `npm run clean` | `rm -rf dist server.js` | Remove build artifacts |

---

## Security & Safeguards

- **Confined Plugin Storage & Integrity** — Hangar plugin downloads are restricted to official `hangar.papermc.io` / `hangarcdn.papermc.io` HTTPS endpoints, streamed with a 50 MB size cap, verified against SHA-256 checksums, and strictly confined inside `data/plugins/`.
- **Target Validation** — TCP SLP probes block cloud metadata and link-local IP ranges (`169.254.0.0/16`, `fe80::/10`, `0.0.0.0`, `::`) prior to opening sockets and enforce hard timeouts and response size caps.
- **Non-Root Container** — The production Docker image runs under the unprivileged `node` user (`UID 1000`).

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend:** Node.js, Express 4, `ws` WebSockets, Minecraft Java TCP SLP prober
- **Integrations:** PaperMC Hangar API v1, PaperMC Fill API v3
