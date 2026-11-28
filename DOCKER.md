# VelocityManager — Docker Installation & Operations Guide

VelocityManager publishes multi-architecture (`linux/amd64` and `linux/arm64`) images built from a multi-stage **Debian `bookworm-slim`** (`node:22-bookworm-slim`) Dockerfile to **GitHub Container Registry (GHCR)** (`ghcr.io/dustinlbarnett/velocitymanager`). The container runs as the non-root `node` user (UID/GID `1000`).

---

## Quick Start (Docker Compose — Pull from GHCR)

You do not need to clone the repository or build locally. Download `compose.yaml` and start the container:

```bash
curl -fsSLO https://raw.githubusercontent.com/dustinlbarnett/VelocityManager/main/compose.yaml
docker compose up -d
```

Verify the container is running and healthy:

```bash
docker compose ps
docker compose logs -f velocitymanager
```

Open the dashboard at `http://<server-ip>:3000` (or `http://localhost:3000` locally).

### Custom Port or Version Tag

To expose the dashboard on a different host port (for example `8080`) or pin a specific release tag:

```bash
VELOCITYMANAGER_PORT=8080 VELOCITYMANAGER_TAG=latest docker compose up -d
```

> **Note for Repository Maintainers:** After the first GitHub Actions `Publish Docker Image to GHCR` run completes, check your repository's **Packages** page on GitHub and set the `velocitymanager` package visibility to **Public** if you want hosts to run `docker compose pull` without authenticating via `docker login ghcr.io`.

---

## Running Without Compose (`docker run`)

Create a named volume for downloaded Hangar plugins and run the GHCR image directly:

```bash
docker volume create velocitymanager_data

docker run -d \
  --name velocitymanager \
  --restart unless-stopped \
  -p 3000:3000 \
  --add-host=host.docker.internal:host-gateway \
  -v velocitymanager_data:/app/data \
  ghcr.io/dustinlbarnett/velocitymanager:latest
```

---

## Building Locally from Source (Optional)

If you want to build your own local image from a cloned repository instead of pulling from GHCR:

```bash
git clone https://github.com/dustinlbarnett/VelocityManager.git
cd VelocityManager
docker build -t velocitymanager:local .
```

Then run `velocitymanager:local` using the `docker run` command above (substituting `velocitymanager:local` for the image name).

---

## Persistent Plugin Storage (`/app/data`)

VelocityManager stores installed Hangar plugin JARs and metadata inside `/app/data`:

- `/app/data/plugins/` — Active `.jar` and disabled `.jar.disabled` plugin files
- `/app/data/plugins-manifest.json` — Installed plugin metadata, SHA-256 hashes, and update state

Using the named Docker volume `velocitymanager_data` keeps all installed plugins intact across image updates and container replacements.

### Sharing a Host Velocity `plugins/` Directory (Optional)

If your Velocity proxy runs directly on the Debian host and you want VelocityManager to manage its live `plugins/` folder directly, bind-mount that directory into `/app/data/plugins` and ensure UID `1000` (`node` inside the container) has write access:

```bash
sudo chown -R 1000:1000 /opt/velocity/plugins
```

Then uncomment the host bind mount in `compose.yaml` (or pass `-v /opt/velocity/plugins:/app/data/plugins` to `docker run`).

---

## Connecting to a Velocity Proxy

In the dashboard under **Proxy Target**:

- **Remote Velocity Proxy**: Choose **External Velocity Proxy (Live TCP SLP)** and enter the proxy's reachable hostname/IP and port (default Velocity port `25577`).
- **Velocity Running on the Same Debian Host**: Use `host.docker.internal` as the host and port `25577` (enabled by `host.docker.internal:host-gateway` in `compose.yaml` and the `docker run` example above).
- **Local Managed Mode**: Runs out of the box with no external proxy required.

*(Note: External SLP polling enforces a minimum 5-second interval to prevent connection throttling on monitored Velocity servers.)*

---

## Upgrading & Maintenance

### Upgrade to the Latest Image (Zero Data Loss)

Pull the newest multi-arch image from GHCR and recreate the container while keeping the `velocitymanager_data` volume intact:

```bash
docker compose pull
docker compose up -d
```

### Stop or Remove

```bash
# Stop container while keeping plugins volume intact
docker compose down

# Stop container AND permanently delete downloaded plugins/manifest
docker compose down -v
```
