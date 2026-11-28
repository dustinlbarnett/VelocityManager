# VelocityManager — Docker Installation & Operations Guide

VelocityManager ships with a multi-stage **Debian `bookworm-slim`** (`node:22-bookworm-slim`) image that compiles the React dashboard and Express/WebSocket server into a lean production container running as the non-root `node` user (UID/GID `1000`).

---

## Quick Start (Docker Compose — Recommended)

From the project root directory, build and launch the container in the background:

```bash
docker compose up -d --build
```

Verify the container is running and healthy:

```bash
docker compose ps
docker compose logs -f velocitymanager
```

Open the dashboard at `http://<server-ip>:3000` (or `http://localhost:3000` locally).

To expose the dashboard on a different host port (for example `8080`), set `VELOCITYMANAGER_PORT` when starting:

```bash
VELOCITYMANAGER_PORT=8080 docker compose up -d --build
```

---

## Manual Docker Build & Run (Without Compose)

Build the image:

```bash
docker build -t velocitymanager:latest .
```

Create a named volume for downloaded Hangar plugins and run the container:

```bash
docker volume create velocitymanager_data

docker run -d \
  --name velocitymanager \
  --restart unless-stopped \
  -p 3000:3000 \
  --add-host=host.docker.internal:host-gateway \
  -v velocitymanager_data:/app/data \
  velocitymanager:latest
```

---

## Persistent Plugin Storage (`/app/data`)

VelocityManager stores installed Hangar plugin JARs and metadata inside `/app/data`:

- `/app/data/plugins/` — Active `.jar` and disabled `.jar.disabled` plugin files
- `/app/data/plugins-manifest.json` — Installed plugin metadata, SHA-256 hashes, and update state

Using the named Docker volume `velocitymanager_data` keeps all installed plugins intact across image rebuilds and container replacements.

### Sharing a Host Velocity `plugins/` Directory (Optional)

If your Velocity proxy runs directly on the Debian host and you want VelocityManager to manage its live `plugins/` folder directly, bind-mount that directory into `/app/data/plugins` and ensure UID `1000` (`node` inside the container) has write access:

```bash
sudo chown -R 1000:1000 /opt/velocity/plugins
```

Then mount it in `compose.yaml` (or pass `-v /opt/velocity/plugins:/app/data/plugins` to `docker run`).

---

## Connecting to a Velocity Proxy

In the dashboard under **Proxy Settings**:

- **Remote Velocity Proxy**: Choose **External Velocity Proxy (Live TCP SLP)** and enter the proxy's reachable hostname/IP and port (for example `25577`).
- **Velocity Running on the Same Debian Host**: Use `host.docker.internal` as the host and port `25577` (enabled by `host.docker.internal:host-gateway` in `compose.yaml` and the `docker run` example above).
- **Local Managed Mode**: Runs out of the box with no external proxy required.

*(Note: External SLP polling enforces a minimum 5-second interval to prevent connection throttling on monitored Velocity servers.)*

---

## Upgrading & Maintenance

### Upgrade to a Newer Version (Zero Data Loss)

Pull or update the source repository, then rebuild and recreate the container while keeping the `velocitymanager_data` volume intact:

```bash
docker compose up -d --build
```

### Stop or Remove

```bash
# Stop container while keeping plugins volume intact
docker compose down

# Stop container AND permanently delete downloaded plugins/manifest
docker compose down -v
```
