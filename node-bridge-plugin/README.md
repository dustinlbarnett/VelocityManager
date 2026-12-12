# VelocityManagerNodeBridge

Lightweight Paper / Spigot / Purpur / Folia companion plugin that streams full live console logs and enables remote console command execution for each backend server inside the VelocityManager **Console** tab.

## What It Does

- Captures full live server console logs (`INFO`, `WARN`, `ERROR`, player chat, plugin output, and stack traces) via a Log4j2 appender
- Connects **outbound** over WireGuard or LAN to VelocityManager (`/node-bridge`) using a unique per-node secret token—no inbound ports needed on the game server
- Executes console commands dispatched from the VelocityManager **Console** tab using the server console sender and streams output back live
- Auto-reconnects with exponential backoff if the network or VelocityManager restarts

## Installation

1. Build from this directory with Java 17+ and Maven (or use a prebuilt `velocitymanager-node-bridge.jar` if provided):
   ```bash
   mvn clean package
   ```
   The compiled plugin JAR will be at `target/velocitymanager-node-bridge.jar`.
2. Copy `velocitymanager-node-bridge.jar` into your backend server's `plugins/` directory.
3. Place the downloaded `config.yml` at `plugins/VelocityManagerNodeBridge/config.yml` (or start the server once to generate it, then paste your `bridge-url` and `node-token` from VelocityManager -> **Backend Servers** -> **Node Bridge**).
4. Restart the backend server. In VelocityManager -> **Console**, select the server from the server selector to view live logs and run commands.
