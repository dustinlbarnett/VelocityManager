// server.ts
import http from "node:http";
import path2 from "node:path";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createViteServer } from "vite";

// server/hangarService.ts
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
var HANGAR_API_BASE = "https://hangar.papermc.io/api/v1";
var ALLOWED_DOWNLOAD_HOSTS = /* @__PURE__ */ new Set(["hangar.papermc.io", "hangarcdn.papermc.io"]);
var DATA_DIR = path.resolve(process.cwd(), "data");
var PLUGINS_DIR = path.resolve(DATA_DIR, "plugins");
var MANIFEST_PATH = path.resolve(DATA_DIR, "plugins-manifest.json");
var SAFE_SLUG_RE = /^[a-zA-Z0-9_-]{1,80}$/;
function assertValidSlug(slug) {
  const trimmed = slug.trim();
  if (!SAFE_SLUG_RE.test(trimmed)) {
    throw new Error("Invalid Hangar project slug");
  }
  return trimmed;
}
function confinePluginPath(fileName) {
  const cleanName = path.basename(fileName).replace(/[^a-zA-Z0-9._+-]/g, "_");
  if (!cleanName || cleanName === "." || cleanName === "..") {
    throw new Error("Invalid plugin filename");
  }
  const resolved = path.resolve(PLUGINS_DIR, cleanName);
  if (!resolved.startsWith(PLUGINS_DIR + path.sep)) {
    throw new Error("Plugin path escapes confined directory");
  }
  return resolved;
}
function validateDownloadUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname)) {
    throw new Error(`Disallowed download host: ${parsed.hostname}`);
  }
  return parsed.toString();
}
async function ensureDirs() {
  await fs.mkdir(PLUGINS_DIR, { recursive: true });
}
async function readManifest() {
  await ensureDirs();
  try {
    const raw = await fs.readFile(MANIFEST_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function writeManifest(plugins) {
  await ensureDirs();
  await fs.writeFile(MANIFEST_PATH, JSON.stringify(plugins, null, 2), "utf8");
}
async function searchHangarProjects(params) {
  const url = new URL(`${HANGAR_API_BASE}/projects`);
  url.searchParams.set("platform", "VELOCITY");
  url.searchParams.set("limit", String(Math.min(Math.max(params.limit ?? 18, 1), 50)));
  url.searchParams.set("offset", String(Math.max(params.offset ?? 0, 0)));
  const allowedSorts = /* @__PURE__ */ new Set([
    "-downloads",
    "-stars",
    "-updated",
    "-recent_downloads",
    "-views",
    "-newest"
  ]);
  const sort = params.sort && allowedSorts.has(params.sort) ? params.sort : "-downloads";
  url.searchParams.set("sort", sort);
  if (params.q && params.q.trim()) {
    url.searchParams.set("q", params.q.trim().slice(0, 100));
  }
  if (params.category && params.category !== "all") {
    url.searchParams.set("category", params.category.trim().slice(0, 40));
  }
  const res = await fetch(url.toString(), {
    headers: {
      Accept: "application/json",
      "User-Agent": "VelocityPulse-Dashboard/1.0"
    },
    signal: AbortSignal.timeout(1e4)
  });
  if (!res.ok) {
    throw new Error(`Hangar API responded with HTTP ${res.status}`);
  }
  const data = await res.json();
  const projects = (data.result || []).map((item) => ({
    id: item.id,
    name: item.name,
    slug: item.namespace?.slug || item.name,
    owner: item.namespace?.owner || "Unknown",
    category: item.category || "misc",
    description: item.description || "No description provided.",
    downloads: item.stats?.downloads ?? 0,
    recentDownloads: item.stats?.recentDownloads ?? 0,
    stars: item.stats?.stars ?? 0,
    lastUpdated: item.lastUpdated || (/* @__PURE__ */ new Date()).toISOString(),
    avatarUrl: item.avatarUrl || null,
    supportedVelocityVersions: item.supportedPlatforms?.VELOCITY || [],
    tags: item.settings?.tags || []
  }));
  return {
    total: data.pagination?.count ?? projects.length,
    projects
  };
}
async function getHangarProjectDetails(slug) {
  const safeSlug = assertValidSlug(slug);
  const res = await fetch(`${HANGAR_API_BASE}/projects/${encodeURIComponent(safeSlug)}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "VelocityPulse-Dashboard/1.0"
    },
    signal: AbortSignal.timeout(1e4)
  });
  if (!res.ok) {
    throw new Error(`Hangar project lookup failed (${res.status})`);
  }
  const item = await res.json();
  return {
    id: item.id,
    name: item.name,
    slug: item.namespace?.slug || safeSlug,
    owner: item.namespace?.owner || "Unknown",
    category: item.category || "misc",
    description: item.description || "No description provided.",
    downloads: item.stats?.downloads ?? 0,
    recentDownloads: item.stats?.recentDownloads ?? 0,
    stars: item.stats?.stars ?? 0,
    lastUpdated: item.lastUpdated || (/* @__PURE__ */ new Date()).toISOString(),
    avatarUrl: item.avatarUrl || null,
    supportedVelocityVersions: item.supportedPlatforms?.VELOCITY || [],
    tags: item.settings?.tags || []
  };
}
async function getHangarProjectVersions(slug, limit = 12) {
  const safeSlug = assertValidSlug(slug);
  const url = `${HANGAR_API_BASE}/projects/${encodeURIComponent(safeSlug)}/versions?platform=VELOCITY&limit=${Math.min(
    Math.max(limit, 1),
    25
  )}`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "VelocityPulse-Dashboard/1.0"
    },
    signal: AbortSignal.timeout(1e4)
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch versions from Hangar (${res.status})`);
  }
  const data = await res.json();
  return (data.result || []).map((v) => {
    const velDl = v.downloads?.VELOCITY;
    return {
      id: v.id,
      name: v.name,
      createdAt: v.createdAt,
      description: v.description || "",
      author: v.author || "Unknown",
      channelName: v.channel?.name || "Release",
      channelColor: v.channel?.color || "#10b981",
      fileName: velDl?.fileInfo?.name || null,
      sizeBytes: velDl?.fileInfo?.sizeBytes ?? null,
      sha256Hash: velDl?.fileInfo?.sha256Hash || null,
      downloadUrl: velDl?.downloadUrl || null,
      externalUrl: velDl?.externalUrl || null,
      dependencies: (v.pluginDependencies?.VELOCITY || []).map((d) => ({
        name: d.name,
        required: Boolean(d.required)
      }))
    };
  });
}
async function installHangarPlugin(slug, requestedVersion) {
  const safeSlug = assertValidSlug(slug);
  const [details, versions] = await Promise.all([
    getHangarProjectDetails(safeSlug),
    getHangarProjectVersions(safeSlug, 15)
  ]);
  if (versions.length === 0) {
    throw new Error(`No Velocity-compatible versions found on Hangar for ${safeSlug}`);
  }
  const chosen = (requestedVersion ? versions.find((v) => v.name === requestedVersion) : void 0) || versions.find((v) => v.channelName.toLowerCase() === "release" && v.downloadUrl) || versions.find((v) => Boolean(v.downloadUrl)) || versions[0];
  if (!chosen) {
    throw new Error(`No installable Velocity release found for ${safeSlug}`);
  }
  const latestVersion = versions.find((v) => v.channelName.toLowerCase() === "release")?.name || versions[0].name;
  const fallbackJarName = `${safeSlug}-${chosen.name.replace(/[^a-zA-Z0-9._-]/g, "_")}.jar`;
  const rawFileName = chosen.fileName || fallbackJarName;
  const targetPath = confinePluginPath(rawFileName);
  let actualSizeBytes = chosen.sizeBytes ?? 0;
  let actualSha256 = chosen.sha256Hash;
  const downloadTarget = chosen.downloadUrl || `${HANGAR_API_BASE}/projects/${encodeURIComponent(safeSlug)}/versions/${encodeURIComponent(
    chosen.name
  )}/VELOCITY/download`;
  const validatedUrl = validateDownloadUrl(downloadTarget);
  const dlRes = await fetch(validatedUrl, {
    headers: { "User-Agent": "VelocityPulse-Dashboard/1.0" },
    redirect: "follow",
    signal: AbortSignal.timeout(25e3)
  });
  if (dlRes.ok) {
    if (dlRes.url) {
      validateDownloadUrl(dlRes.url);
    }
    const arrayBuf = await dlRes.arrayBuffer();
    const fileBuffer = Buffer.from(arrayBuf);
    if (fileBuffer.byteLength > 50 * 1024 * 1024) {
      throw new Error("Plugin artifact exceeds 50 MB safety limit");
    }
    actualSizeBytes = fileBuffer.byteLength;
    actualSha256 = crypto.createHash("sha256").update(fileBuffer).digest("hex");
    if (chosen.sha256Hash && actualSha256 !== chosen.sha256Hash.toLowerCase()) {
      throw new Error("SHA-256 verification failed for downloaded plugin JAR");
    }
    await ensureDirs();
    await fs.writeFile(targetPath, fileBuffer);
  } else if (chosen.externalUrl) {
    throw new Error(
      `This version uses an external download link on Hangar (${chosen.externalUrl}) instead of a direct Hangar artifact.`
    );
  } else {
    throw new Error(`Failed to download plugin JAR from Hangar (HTTP ${dlRes.status})`);
  }
  const current = await readManifest();
  const existing = current.find((p) => p.slug.toLowerCase() === safeSlug.toLowerCase());
  if (existing && existing.fileName !== path.basename(targetPath)) {
    const oldPaths = [
      confinePluginPath(existing.fileName),
      confinePluginPath(`${existing.fileName}.disabled`)
    ];
    for (const p of oldPaths) {
      await fs.unlink(p).catch(() => void 0);
    }
  }
  const installedRecord = {
    slug: details.slug,
    name: details.name,
    owner: details.owner,
    installedVersion: chosen.name,
    latestVersion,
    updateAvailable: chosen.name !== latestVersion,
    channel: chosen.channelName,
    fileName: path.basename(targetPath),
    sizeBytes: actualSizeBytes,
    sha256Hash: actualSha256,
    enabled: existing ? existing.enabled : true,
    category: details.category,
    description: details.description,
    avatarUrl: details.avatarUrl,
    hangarUrl: `https://hangar.papermc.io/${encodeURIComponent(details.owner)}/${encodeURIComponent(
      details.slug
    )}`,
    installedAt: Date.now(),
    lastCheckedAt: Date.now()
  };
  if (!installedRecord.enabled) {
    await fs.rename(targetPath, confinePluginPath(`${installedRecord.fileName}.disabled`));
  }
  const nextList = [
    installedRecord,
    ...current.filter((p) => p.slug.toLowerCase() !== safeSlug.toLowerCase())
  ];
  await writeManifest(nextList);
  return { plugin: installedRecord, allPlugins: nextList };
}
async function togglePluginEnabled(slug, enabled) {
  const safeSlug = assertValidSlug(slug);
  const current = await readManifest();
  const index = current.findIndex((p) => p.slug.toLowerCase() === safeSlug.toLowerCase());
  if (index === -1) {
    throw new Error(`Plugin ${safeSlug} is not installed`);
  }
  const plugin = current[index];
  const activePath = confinePluginPath(plugin.fileName);
  const disabledPath = confinePluginPath(`${plugin.fileName}.disabled`);
  if (enabled && !plugin.enabled) {
    await fs.rename(disabledPath, activePath).catch(() => void 0);
  } else if (!enabled && plugin.enabled) {
    await fs.rename(activePath, disabledPath).catch(() => void 0);
  }
  const updated = { ...plugin, enabled };
  const nextList = [...current];
  nextList[index] = updated;
  await writeManifest(nextList);
  return { plugin: updated, allPlugins: nextList };
}
async function uninstallPlugin(slug) {
  const safeSlug = assertValidSlug(slug);
  const current = await readManifest();
  const target = current.find((p) => p.slug.toLowerCase() === safeSlug.toLowerCase());
  if (!target) {
    throw new Error(`Plugin ${safeSlug} is not installed`);
  }
  await fs.unlink(confinePluginPath(target.fileName)).catch(() => void 0);
  await fs.unlink(confinePluginPath(`${target.fileName}.disabled`)).catch(() => void 0);
  const nextList = current.filter((p) => p.slug.toLowerCase() !== safeSlug.toLowerCase());
  await writeManifest(nextList);
  return nextList;
}
async function checkAllPluginUpdates() {
  const current = await readManifest();
  if (current.length === 0) return current;
  const updated = await Promise.all(
    current.map(async (plugin) => {
      try {
        const versions = await getHangarProjectVersions(plugin.slug, 8);
        const latest = versions.find((v) => v.channelName.toLowerCase() === "release")?.name || versions[0]?.name || plugin.latestVersion;
        return {
          ...plugin,
          latestVersion: latest,
          updateAvailable: Boolean(latest && latest !== plugin.installedVersion),
          lastCheckedAt: Date.now()
        };
      } catch {
        return { ...plugin, lastCheckedAt: Date.now() };
      }
    })
  );
  await writeManifest(updated);
  return updated;
}
async function seedDefaultPluginsIfEmpty() {
  const existing = await readManifest();
  if (existing.length > 0) return existing;
  const starterSlugs = ["ViaVersion", "MiniMOTD", "floodgate"];
  for (const slug of starterSlugs) {
    try {
      await installHangarPlugin(slug);
    } catch {
    }
  }
  return readManifest();
}

// server/velocityEngine.ts
import crypto2 from "node:crypto";

// server/mcPing.ts
import net from "node:net";
import dns from "node:dns/promises";
import { performance } from "node:perf_hooks";
function isBlockedMetadataOrLinkLocalIp(ip) {
  const normalized = ip.toLowerCase();
  if (normalized === "0.0.0.0" || normalized.startsWith("169.254.")) {
    return true;
  }
  if (normalized === "::" || normalized.startsWith("fe80:") || normalized.startsWith("::ffff:169.254.")) {
    return true;
  }
  return false;
}
async function validateTargetHost(host, port) {
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) {
    throw new Error("Invalid server hostname");
  }
  if (!/^[a-zA-Z0-9.-]+$/.test(trimmed)) {
    throw new Error("Hostname contains invalid characters");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Port must be between 1 and 65535");
  }
  if (net.isIP(trimmed)) {
    if (isBlockedMetadataOrLinkLocalIp(trimmed)) {
      throw new Error("Target IP address is blocked by network policy");
    }
    return trimmed;
  }
  const resolved = await dns.lookup(trimmed);
  if (isBlockedMetadataOrLinkLocalIp(resolved.address)) {
    throw new Error("Resolved target IP address is blocked by network policy");
  }
  return trimmed;
}
function writeVarInt(value) {
  const bytes = [];
  let v = value >>> 0;
  do {
    let temp = v & 127;
    v >>>= 7;
    if (v !== 0) {
      temp |= 128;
    }
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}
function readVarInt(buf, offset) {
  let numRead = 0;
  let result = 0;
  let read;
  do {
    if (offset + numRead >= buf.length) return null;
    read = buf[offset + numRead];
    const value = read & 127;
    result |= value << 7 * numRead;
    numRead++;
    if (numRead > 5) throw new Error("VarInt too big");
  } while ((read & 128) !== 0);
  return { value: result, bytesRead: numRead };
}
function packPacket(packetId, data) {
  const idBuf = writeVarInt(packetId);
  const payload = Buffer.concat([idBuf, data]);
  const lengthBuf = writeVarInt(payload.length);
  return Buffer.concat([lengthBuf, payload]);
}
function extractMotdText(description) {
  if (typeof description === "string") {
    return description.replace(/§[0-9a-fk-or]/gi, "").trim();
  }
  if (description && typeof description === "object") {
    const obj = description;
    let text = typeof obj.text === "string" ? obj.text : "";
    if (Array.isArray(obj.extra)) {
      text += obj.extra.map((part) => extractMotdText(part)).join("");
    }
    return text.replace(/§[0-9a-fk-or]/gi, "").trim();
  }
  return "Minecraft Server";
}
async function pingMinecraftServer(host, port, timeoutMs = 3500) {
  let validHost;
  try {
    validHost = await validateTargetHost(host, port);
  } catch (err) {
    return {
      online: false,
      latencyMs: 0,
      version: "Unknown",
      protocol: 0,
      onlinePlayers: 0,
      maxPlayers: 0,
      motd: "",
      samplePlayers: [],
      error: err instanceof Error ? err.message : "Invalid target host"
    };
  }
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    let stage = "status";
    let buffer = Buffer.alloc(0);
    let pingStart = 0;
    let parsedStatus = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.on("timeout", () => {
      finish({
        online: false,
        latencyMs: 0,
        version: "Unknown",
        protocol: 0,
        onlinePlayers: 0,
        maxPlayers: 0,
        motd: "",
        samplePlayers: [],
        error: `Connection timed out after ${timeoutMs}ms`
      });
    });
    socket.on("error", (err) => {
      finish({
        online: false,
        latencyMs: 0,
        version: "Unknown",
        protocol: 0,
        onlinePlayers: 0,
        maxPlayers: 0,
        motd: "",
        samplePlayers: [],
        error: err.message
      });
    });
    const connectStart = performance.now();
    socket.connect(port, validHost, () => {
      const hostBuf = Buffer.from(validHost, "utf8");
      const hostLen = writeVarInt(hostBuf.length);
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(port, 0);
      const handshakeData = Buffer.concat([
        writeVarInt(767),
        // Protocol 1.21+
        hostLen,
        hostBuf,
        portBuf,
        writeVarInt(1)
        // Next state: status
      ]);
      const handshakePacket = packPacket(0, handshakeData);
      const statusRequestPacket = packPacket(0, Buffer.alloc(0));
      socket.write(Buffer.concat([handshakePacket, statusRequestPacket]));
    });
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        while (buffer.length > 0) {
          const packetLen = readVarInt(buffer, 0);
          if (!packetLen) break;
          const totalLen = packetLen.bytesRead + packetLen.value;
          if (buffer.length < totalLen) break;
          const packetBody = buffer.subarray(packetLen.bytesRead, totalLen);
          buffer = buffer.subarray(totalLen);
          const packetId = readVarInt(packetBody, 0);
          if (!packetId) continue;
          const data = packetBody.subarray(packetId.bytesRead);
          if (stage === "status" && packetId.value === 0) {
            const jsonLen = readVarInt(data, 0);
            if (!jsonLen) continue;
            const jsonStr = data.subarray(jsonLen.bytesRead, jsonLen.bytesRead + jsonLen.value).toString("utf8");
            const parsed = JSON.parse(jsonStr);
            parsedStatus = {
              version: parsed?.version?.name || "Velocity",
              protocol: Number(parsed?.version?.protocol || 0),
              onlinePlayers: Number(parsed?.players?.online || 0),
              maxPlayers: Number(parsed?.players?.max || 0),
              motd: extractMotdText(parsed?.description),
              samplePlayers: Array.isArray(parsed?.players?.sample) ? parsed.players.sample.slice(0, 50).map((p) => ({
                id: String(p.id || ""),
                name: String(p.name || "Player")
              })) : []
            };
            stage = "ping";
            pingStart = performance.now();
            const payload = Buffer.alloc(8);
            payload.writeBigInt64BE(BigInt(Date.now()), 0);
            socket.write(packPacket(1, payload));
          } else if (stage === "ping" && packetId.value === 1) {
            const rtt = Math.max(1, Math.round((performance.now() - pingStart) * 10) / 10);
            finish({
              online: true,
              latencyMs: rtt,
              ...parsedStatus || {
                version: "Velocity",
                protocol: 0,
                onlinePlayers: 0,
                maxPlayers: 0,
                motd: "Velocity Proxy",
                samplePlayers: []
              }
            });
            return;
          }
        }
      } catch (err) {
        if (parsedStatus) {
          const fallbackRtt = Math.max(1, Math.round((performance.now() - connectStart) * 10) / 10);
          finish({
            online: true,
            latencyMs: fallbackRtt,
            ...parsedStatus
          });
        } else {
          finish({
            online: false,
            latencyMs: 0,
            version: "Unknown",
            protocol: 0,
            onlinePlayers: 0,
            maxPlayers: 0,
            motd: "",
            samplePlayers: [],
            error: err instanceof Error ? err.message : "Malformed SLP response"
          });
        }
      }
    });
  });
}

// server/velocityEngine.ts
var PLAYER_NAMES = [
  "KaelenCraft",
  "Mirella_V",
  "VoxelArchitect",
  "RedstoneNiko",
  "SableFox",
  "Astrid_MC",
  "CobaltMiner",
  "EnderVesper",
  "NetherRowan",
  "LumenBuild",
  "TerraForge",
  "ZephyrByte",
  "CinderPeak",
  "QuartzDrifter",
  "SolsticePvP",
  "BorealScout",
  "ObsidianWren",
  "GaleRunner",
  "PrismarineDev",
  "EchoCrafter",
  "FlintAndSteel",
  "BasaltKnight",
  "CopperSpark",
  "AmethystKai"
];
var CLIENT_BRANDS = ["Fabric 1.21.4", "Vanilla 1.21.4", "OptiFine 1.21.3", "NeoForge 1.21.4", "Lunar 1.21.4"];
var REGIONS = ["us-east", "us-west", "eu-central", "eu-west", "ap-southeast"];
function round1(val) {
  return Math.round(val * 10) / 10;
}
function makeUuid(seed) {
  const hash = crypto2.createHash("md5").update(seed).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}
var VelocityTelemetryEngine = class {
  constructor(initialPlugins = []) {
    this.config = {
      name: "velocity-edge-01",
      mode: "managed",
      host: "0.0.0.0",
      port: 25577,
      motd: "Velocity Network Edge \xB7 PaperMC 1.21.4 Cluster",
      version: "Velocity 3.4.0-SNAPSHOT (b462)",
      maxPlayers: 500,
      probeIntervalMs: 1500
    };
    this.status = "online";
    this.startedAt = Date.now() - 1e3 * 60 * 60 * 14 - 1e3 * 60 * 23;
    this.lastProbeError = null;
    this.plugins = [];
    this.events = [];
    this.latencyHistory = [];
    this.backends = [
      {
        id: "lobby-01",
        name: "lobby-01",
        host: "10.0.12.10",
        port: 25566,
        status: "online",
        onlinePlayers: 14,
        maxPlayers: 120,
        latencyMs: 3.4,
        tps: 20,
        version: "Paper 1.21.4-184",
        motd: "Hub Lobby Node 01",
        isExternalProbe: false,
        lastCheckedAt: Date.now()
      },
      {
        id: "survival-smp",
        name: "survival-smp",
        host: "10.0.12.21",
        port: 25567,
        status: "online",
        onlinePlayers: 26,
        maxPlayers: 180,
        latencyMs: 6.8,
        tps: 19.9,
        version: "Paper 1.21.4-184",
        motd: "Survival SMP Realm",
        isExternalProbe: false,
        lastCheckedAt: Date.now()
      },
      {
        id: "skyblock-eu",
        name: "skyblock-eu",
        host: "10.0.14.15",
        port: 25568,
        status: "online",
        onlinePlayers: 18,
        maxPlayers: 150,
        latencyMs: 18.2,
        tps: 19.8,
        version: "Folia 1.21.4-12",
        motd: "EU Skyblock Islands",
        isExternalProbe: false,
        lastCheckedAt: Date.now()
      },
      {
        id: "creative-hub",
        name: "creative-hub",
        host: "10.0.12.33",
        port: 25569,
        status: "online",
        onlinePlayers: 7,
        maxPlayers: 80,
        latencyMs: 5.1,
        tps: 20,
        version: "Paper 1.21.4-184",
        motd: "Creative Plot World",
        isExternalProbe: false,
        lastCheckedAt: Date.now()
      }
    ];
    this.players = [];
    this.metrics = {
      onlinePlayers: 65,
      maxPlayers: 500,
      avgLatencyMs: 22.4,
      p50LatencyMs: 19.8,
      p95LatencyMs: 41.2,
      p99LatencyMs: 58.6,
      proxyOverheadMs: 1.4,
      activeConnections: 65,
      packetsInPerSec: 4120,
      packetsOutPerSec: 7850,
      bandwidthMbps: 18.6,
      cpuPercent: 14.2,
      memoryUsedMb: 1180,
      memoryMaxMb: 4096
    };
    this.tickCount = 0;
    this.plugins = initialPlugins;
    this.seedInitialPlayers();
    this.seedInitialHistory();
    this.addEvent("proxy", "success", `Velocity proxy ${this.config.name} initialized on port ${this.config.port}`);
  }
  seedInitialPlayers() {
    const now = Date.now();
    this.players = PLAYER_NAMES.slice(0, 18).map((name, idx) => {
      const targetBackend = this.backends[idx % this.backends.length];
      return {
        uuid: makeUuid(name),
        username: name,
        server: targetBackend.name,
        latencyMs: Math.round(14 + idx * 17 % 42),
        clientBrand: CLIENT_BRANDS[idx % CLIENT_BRANDS.length],
        protocolVersion: "1.21.4 (769)",
        connectedAt: now - (idx + 1) * 1e3 * 60 * 4,
        region: REGIONS[idx % REGIONS.length]
      };
    });
    this.recomputeManagedCounts();
  }
  seedInitialHistory() {
    const now = Date.now();
    for (let i = 39; i >= 0; i--) {
      const wave = Math.sin(i * 0.35) * 3.2 + Math.cos(i * 0.17) * 1.8;
      const avg = round1(Math.max(8, 21.5 + wave));
      const p95 = round1(avg * 1.78 + 3.5);
      const p99 = round1(avg * 2.45 + 6);
      this.latencyHistory.push({
        timestamp: now - i * this.config.probeIntervalMs,
        avgMs: avg,
        p95Ms: p95,
        p99Ms: p99,
        proxyOverheadMs: round1(1.1 + Math.abs(Math.sin(i * 0.5)) * 0.7),
        onlinePlayers: this.metrics.onlinePlayers + Math.round(Math.sin(i * 0.25) * 3)
      });
    }
  }
  recomputeManagedCounts() {
    if (this.config.mode !== "managed") return;
    for (const b of this.backends) {
      if (b.isExternalProbe) continue;
      const assigned = this.players.filter((p) => p.server === b.name).length;
      b.onlinePlayers = assigned;
    }
    const total = this.backends.reduce((sum, b) => sum + (b.status === "offline" ? 0 : b.onlinePlayers), 0);
    this.metrics.onlinePlayers = total;
    this.metrics.activeConnections = total;
  }
  addEvent(category, severity, message) {
    const event = {
      id: crypto2.randomUUID(),
      timestamp: Date.now(),
      category,
      severity,
      message
    };
    this.events = [event, ...this.events].slice(0, 40);
    return event;
  }
  setPlugins(plugins) {
    this.plugins = plugins;
  }
  getState() {
    return {
      config: { ...this.config },
      status: this.status,
      startedAt: this.startedAt,
      uptimeSeconds: this.status === "offline" ? 0 : Math.floor((Date.now() - this.startedAt) / 1e3),
      lastProbeError: this.lastProbeError,
      metrics: { ...this.metrics },
      latencyHistory: [...this.latencyHistory],
      backends: this.backends.map((b) => ({ ...b })),
      players: this.players.map((p) => ({ ...p })),
      plugins: this.plugins.map((p) => ({ ...p })),
      events: [...this.events]
    };
  }
  getProbeIntervalMs() {
    return this.config.probeIntervalMs;
  }
  async updateConfig(patch) {
    const nextMode = patch.mode === "external" ? "external" : patch.mode === "managed" ? "managed" : this.config.mode;
    const nextPort = patch.port !== void 0 ? Number(patch.port) : this.config.port;
    const nextHost = patch.host !== void 0 ? String(patch.host).trim() : this.config.host;
    const nextInterval = patch.probeIntervalMs !== void 0 ? Math.min(Math.max(Number(patch.probeIntervalMs), 1e3), 15e3) : this.config.probeIntervalMs;
    if (nextMode === "external") {
      await validateTargetHost(nextHost, nextPort);
    }
    this.config = {
      ...this.config,
      name: patch.name ? String(patch.name).trim().slice(0, 64) : this.config.name,
      mode: nextMode,
      host: nextHost,
      port: nextPort,
      maxPlayers: patch.maxPlayers !== void 0 ? Math.min(Math.max(Number(patch.maxPlayers), 1), 1e5) : this.config.maxPlayers,
      probeIntervalMs: nextInterval
    };
    this.lastProbeError = null;
    if (nextMode === "managed" && this.status === "unreachable") {
      this.status = "online";
    }
    this.addEvent(
      "proxy",
      "info",
      nextMode === "external" ? `Switched telemetry to live TCP SLP probe (${this.config.host}:${this.config.port})` : `Switched telemetry to managed local Velocity cluster (${this.config.name})`
    );
    return { ...this.config };
  }
  performProxyAction(action) {
    if (action === "stop") {
      this.status = "offline";
      this.players = [];
      this.metrics.onlinePlayers = 0;
      this.metrics.activeConnections = 0;
      this.metrics.packetsInPerSec = 0;
      this.metrics.packetsOutPerSec = 0;
      this.metrics.bandwidthMbps = 0;
      return this.addEvent("proxy", "warning", `Proxy ${this.config.name} stopped by administrator`);
    }
    if (action === "start") {
      this.status = "online";
      this.startedAt = Date.now();
      if (this.config.mode === "managed") {
        this.seedInitialPlayers();
      }
      return this.addEvent("proxy", "success", `Proxy ${this.config.name} started on port ${this.config.port}`);
    }
    if (action === "restart") {
      this.status = "reloading";
      this.startedAt = Date.now();
      setTimeout(() => {
        if (this.status === "reloading") {
          this.status = "online";
        }
      }, 1800);
      return this.addEvent("proxy", "info", `Restarting Velocity proxy ${this.config.name} and draining Netty channels`);
    }
    this.status = "reloading";
    setTimeout(() => {
      if (this.status === "reloading") {
        this.status = "online";
      }
    }, 1200);
    return this.addEvent("proxy", "info", `Reloaded velocity.toml configuration and plugin listeners`);
  }
  async addBackendServer(input) {
    const cleanName = input.name.trim().toLowerCase().replace(/[^a-z0-9-_]/g, "-").slice(0, 32);
    if (!cleanName) throw new Error("Backend server name is required");
    if (this.backends.some((b) => b.name === cleanName)) {
      throw new Error(`Backend node "${cleanName}" already exists`);
    }
    const port = Number(input.port);
    await validateTargetHost(input.host, port);
    const node = {
      id: cleanName,
      name: cleanName,
      host: input.host.trim(),
      port,
      status: "online",
      onlinePlayers: 0,
      maxPlayers: Math.min(Math.max(Number(input.maxPlayers || 100), 1), 1e4),
      latencyMs: 0,
      tps: 20,
      version: "Paper 1.21.4",
      motd: cleanName,
      isExternalProbe: Boolean(input.isExternalProbe),
      lastCheckedAt: Date.now()
    };
    if (node.isExternalProbe) {
      const probe = await pingMinecraftServer(node.host, node.port);
      node.status = probe.online ? "online" : "offline";
      node.latencyMs = probe.latencyMs;
      node.onlinePlayers = probe.onlinePlayers;
      node.maxPlayers = probe.maxPlayers || node.maxPlayers;
      node.version = probe.version;
      node.motd = probe.motd || cleanName;
      node.lastError = probe.error;
    } else {
      node.latencyMs = round1(3 + Math.random() * 6);
    }
    this.backends.push(node);
    this.addEvent("node", "success", `Registered backend node ${node.name} (${node.host}:${node.port})`);
    return { ...node };
  }
  removeBackendServer(id) {
    const target = this.backends.find((b) => b.id === id);
    if (!target) throw new Error("Backend node not found");
    this.backends = this.backends.filter((b) => b.id !== id);
    const fallback = this.backends[0]?.name || "lobby-01";
    this.players = this.players.map((p) => p.server === target.name ? { ...p, server: fallback } : p);
    this.recomputeManagedCounts();
    this.addEvent("node", "warning", `Removed backend node ${target.name} from proxy routing`);
  }
  async pingBackendServer(id) {
    const idx = this.backends.findIndex((b) => b.id === id);
    if (idx === -1) throw new Error("Backend node not found");
    const node = this.backends[idx];
    if (node.isExternalProbe) {
      const res = await pingMinecraftServer(node.host, node.port);
      const updated2 = {
        ...node,
        status: res.online ? res.latencyMs > 120 ? "degraded" : "online" : "offline",
        latencyMs: res.latencyMs,
        onlinePlayers: res.onlinePlayers,
        maxPlayers: res.maxPlayers || node.maxPlayers,
        version: res.version || node.version,
        motd: res.motd || node.motd,
        lastCheckedAt: Date.now(),
        lastError: res.error
      };
      this.backends[idx] = updated2;
      this.addEvent(
        "node",
        res.online ? "info" : "error",
        res.online ? `Probed ${node.name} (${node.host}:${node.port}): ${res.latencyMs}ms \xB7 ${res.onlinePlayers} online` : `Probe failed for ${node.name}: ${res.error || "Unreachable"}`
      );
      return { ...updated2 };
    }
    const measured = round1(Math.max(1.8, node.latencyMs + (Math.random() - 0.5) * 1.4));
    const updated = {
      ...node,
      latencyMs: measured,
      lastCheckedAt: Date.now(),
      status: measured > 90 ? "degraded" : "online"
    };
    this.backends[idx] = updated;
    this.addEvent("node", "info", `Health ping ${node.name} completed in ${measured}ms`);
    return { ...updated };
  }
  transferPlayer(uuid, targetServerName) {
    const playerIdx = this.players.findIndex((p) => p.uuid === uuid);
    if (playerIdx === -1) throw new Error("Player session not found");
    const backend = this.backends.find((b) => b.name === targetServerName && b.status !== "offline");
    if (!backend) throw new Error(`Target server "${targetServerName}" is unavailable`);
    const prevServer = this.players[playerIdx].server;
    const updated = {
      ...this.players[playerIdx],
      server: backend.name
    };
    this.players[playerIdx] = updated;
    this.recomputeManagedCounts();
    this.addEvent("player", "info", `Transferred ${updated.username} from ${prevServer} \u2192 ${backend.name}`);
    return { ...updated };
  }
  kickPlayer(uuid) {
    const player = this.players.find((p) => p.uuid === uuid);
    if (!player) throw new Error("Player session not found");
    this.players = this.players.filter((p) => p.uuid !== uuid);
    this.recomputeManagedCounts();
    this.addEvent("player", "warning", `Disconnected ${player.username} from proxy`);
    return player.username;
  }
  async tick() {
    this.tickCount++;
    let newEvent;
    if (this.status === "offline") {
      const point2 = {
        timestamp: Date.now(),
        avgMs: 0,
        p95Ms: 0,
        p99Ms: 0,
        proxyOverheadMs: 0,
        onlinePlayers: 0
      };
      this.latencyHistory = [...this.latencyHistory.slice(-59), point2];
      return {
        status: this.status,
        uptimeSeconds: 0,
        lastProbeError: this.lastProbeError,
        metrics: { ...this.metrics },
        latencyPoint: point2,
        backends: this.backends.map((b) => ({ ...b })),
        players: []
      };
    }
    if (this.config.mode === "external") {
      const probe = await pingMinecraftServer(this.config.host, this.config.port);
      if (probe.online) {
        this.status = "online";
        this.lastProbeError = null;
        this.config.version = probe.version || this.config.version;
        this.config.motd = probe.motd || this.config.motd;
        this.config.maxPlayers = probe.maxPlayers || this.config.maxPlayers;
        const rtt = probe.latencyMs;
        const recentAvgs = [...this.latencyHistory.slice(-19).map((h) => h.avgMs), rtt].sort((a, b) => a - b);
        const p502 = recentAvgs[Math.floor(recentAvgs.length * 0.5)] ?? rtt;
        const p952 = recentAvgs[Math.floor(recentAvgs.length * 0.95)] ?? rtt;
        const p992 = recentAvgs[Math.floor(recentAvgs.length * 0.99)] ?? rtt;
        this.metrics = {
          ...this.metrics,
          onlinePlayers: probe.onlinePlayers,
          maxPlayers: probe.maxPlayers || this.config.maxPlayers,
          avgLatencyMs: round1(rtt),
          p50LatencyMs: round1(p502),
          p95LatencyMs: round1(p952),
          p99LatencyMs: round1(p992),
          proxyOverheadMs: round1(Math.max(0.4, rtt * 0.04)),
          activeConnections: probe.onlinePlayers,
          packetsInPerSec: probe.onlinePlayers * 42,
          packetsOutPerSec: probe.onlinePlayers * 86,
          bandwidthMbps: round1(probe.onlinePlayers * 0.24)
        };
        if (probe.samplePlayers.length > 0) {
          this.players = probe.samplePlayers.map((sp, i) => ({
            uuid: sp.id || makeUuid(sp.name),
            username: sp.name,
            server: this.config.name,
            latencyMs: Math.round(rtt),
            clientBrand: "External SLP Sample",
            protocolVersion: String(probe.protocol || "767"),
            connectedAt: Date.now() - i * 3e4,
            region: "external"
          }));
        }
      } else {
        this.status = "unreachable";
        this.lastProbeError = probe.error || "Target Velocity server unreachable";
        this.metrics = {
          ...this.metrics,
          avgLatencyMs: 0,
          p50LatencyMs: 0,
          p95LatencyMs: 0,
          p99LatencyMs: 0,
          onlinePlayers: 0,
          activeConnections: 0
        };
      }
      await Promise.all(
        this.backends.map(async (b, idx) => {
          if (!b.isExternalProbe) return;
          const bRes = await pingMinecraftServer(b.host, b.port, 2500);
          this.backends[idx] = {
            ...b,
            status: bRes.online ? bRes.latencyMs > 120 ? "degraded" : "online" : "offline",
            latencyMs: bRes.latencyMs,
            onlinePlayers: bRes.onlinePlayers,
            maxPlayers: bRes.maxPlayers || b.maxPlayers,
            version: bRes.version || b.version,
            motd: bRes.motd || b.motd,
            lastCheckedAt: Date.now(),
            lastError: bRes.error
          };
        })
      );
      const point2 = {
        timestamp: Date.now(),
        avgMs: this.metrics.avgLatencyMs,
        p95Ms: this.metrics.p95LatencyMs,
        p99Ms: this.metrics.p99LatencyMs,
        proxyOverheadMs: this.metrics.proxyOverheadMs,
        onlinePlayers: this.metrics.onlinePlayers
      };
      this.latencyHistory = [...this.latencyHistory.slice(-59), point2];
      return {
        status: this.status,
        uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1e3),
        lastProbeError: this.lastProbeError,
        metrics: { ...this.metrics },
        latencyPoint: point2,
        backends: this.backends.map((b) => ({ ...b })),
        players: this.players.map((p) => ({ ...p }))
      };
    }
    this.lastProbeError = null;
    const onlineBackends = this.backends.filter((b) => b.status !== "offline");
    for (let i = 0; i < this.backends.length; i++) {
      const b = this.backends[i];
      if (b.isExternalProbe) {
        const res = await pingMinecraftServer(b.host, b.port, 2e3);
        this.backends[i] = {
          ...b,
          status: res.online ? res.latencyMs > 120 ? "degraded" : "online" : "offline",
          latencyMs: res.latencyMs,
          onlinePlayers: res.onlinePlayers,
          lastCheckedAt: Date.now(),
          lastError: res.error
        };
      } else {
        const jitter = (Math.random() - 0.48) * 1.1;
        const baseTarget = b.name.includes("eu") ? 18 : b.name.includes("survival") ? 6.8 : 3.9;
        const nextLat = round1(Math.max(1.5, Math.min(48, b.latencyMs * 0.7 + (baseTarget + jitter) * 0.3)));
        const nextTps = round1(Math.min(20, Math.max(18.6, b.tps + (Math.random() - 0.48) * 0.08)));
        this.backends[i] = {
          ...b,
          latencyMs: nextLat,
          tps: nextTps,
          status: nextLat > 80 || nextTps < 18 ? "degraded" : "online",
          lastCheckedAt: Date.now()
        };
      }
    }
    if (this.tickCount % 4 === 0 && onlineBackends.length > 0) {
      const roll = Math.random();
      if (roll < 0.35 && this.players.length < PLAYER_NAMES.length) {
        const available = PLAYER_NAMES.filter((n) => !this.players.some((p) => p.username === n));
        if (available.length > 0) {
          const username = available[Math.floor(Math.random() * available.length)];
          const backend = onlineBackends[Math.floor(Math.random() * onlineBackends.length)];
          const joined = {
            uuid: makeUuid(username),
            username,
            server: backend.name,
            latencyMs: Math.round(14 + Math.random() * 38),
            clientBrand: CLIENT_BRANDS[Math.floor(Math.random() * CLIENT_BRANDS.length)],
            protocolVersion: "1.21.4 (769)",
            connectedAt: Date.now(),
            region: REGIONS[Math.floor(Math.random() * REGIONS.length)]
          };
          this.players.unshift(joined);
          newEvent = this.addEvent("player", "info", `${joined.username} connected \u2192 ${backend.name}`);
        }
      } else if (roll < 0.62 && this.players.length > 10) {
        const idx = Math.floor(Math.random() * this.players.length);
        const [left] = this.players.splice(idx, 1);
        newEvent = this.addEvent("player", "info", `${left.username} disconnected from ${left.server}`);
      } else if (this.players.length > 0 && onlineBackends.length > 1) {
        const idx = Math.floor(Math.random() * this.players.length);
        const player = this.players[idx];
        const choices = onlineBackends.filter((b) => b.name !== player.server);
        if (choices.length > 0) {
          const dest = choices[Math.floor(Math.random() * choices.length)];
          const from = player.server;
          this.players[idx] = { ...player, server: dest.name };
          newEvent = this.addEvent("player", "info", `${player.username} switched ${from} \u2192 ${dest.name}`);
        }
      }
    }
    this.players = this.players.map((p) => ({
      ...p,
      latencyMs: Math.max(8, Math.min(140, Math.round(p.latencyMs + (Math.random() - 0.5) * 4)))
    }));
    this.recomputeManagedCounts();
    const sortedLatencies = this.players.map((p) => p.latencyMs).sort((a, b) => a - b);
    const avgPlayerLat = sortedLatencies.length > 0 ? sortedLatencies.reduce((s, v) => s + v, 0) / sortedLatencies.length : 20;
    const p50 = sortedLatencies[Math.floor(sortedLatencies.length * 0.5)] ?? avgPlayerLat;
    const p95 = sortedLatencies[Math.floor(sortedLatencies.length * 0.95)] ?? avgPlayerLat * 1.6;
    const p99 = sortedLatencies[Math.floor(sortedLatencies.length * 0.99)] ?? avgPlayerLat * 1.9;
    const overhead = round1(1.1 + Math.random() * 0.6);
    const activeCount = this.metrics.onlinePlayers;
    this.metrics = {
      onlinePlayers: activeCount,
      maxPlayers: this.config.maxPlayers,
      avgLatencyMs: round1(avgPlayerLat),
      p50LatencyMs: round1(p50),
      p95LatencyMs: round1(p95),
      p99LatencyMs: round1(p99),
      proxyOverheadMs: overhead,
      activeConnections: activeCount,
      packetsInPerSec: Math.round(activeCount * (54 + Math.random() * 14)),
      packetsOutPerSec: Math.round(activeCount * (108 + Math.random() * 22)),
      bandwidthMbps: round1(activeCount * (0.26 + Math.random() * 0.08)),
      cpuPercent: round1(Math.min(95, 6.5 + activeCount * 0.38 + Math.random() * 2.4)),
      memoryUsedMb: Math.round(890 + activeCount * 11 + this.plugins.length * 42),
      memoryMaxMb: 4096
    };
    const point = {
      timestamp: Date.now(),
      avgMs: this.metrics.avgLatencyMs,
      p95Ms: this.metrics.p95LatencyMs,
      p99Ms: this.metrics.p99LatencyMs,
      proxyOverheadMs: this.metrics.proxyOverheadMs,
      onlinePlayers: this.metrics.onlinePlayers
    };
    this.latencyHistory = [...this.latencyHistory.slice(-59), point];
    return {
      status: this.status,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1e3),
      lastProbeError: this.lastProbeError,
      metrics: { ...this.metrics },
      latencyPoint: point,
      backends: this.backends.map((b) => ({ ...b })),
      players: this.players.map((p) => ({ ...p })),
      newEvent
    };
  }
};

// server.ts
var PORT = 3e3;
async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const initialPlugins = await seedDefaultPluginsIfEmpty();
  const engine = new VelocityTelemetryEngine(initialPlugins);
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const reqPath = (request.url || "").split("?")[0];
    if (reqPath === "/ws") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });
  function broadcast(message) {
    const raw = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }
  wss.on("connection", (ws) => {
    const initPayload = {
      type: "state:init",
      payload: engine.getState()
    };
    ws.send(JSON.stringify(initPayload));
  });
  let tickTimer = null;
  let tickInFlight = false;
  const scheduleTelemetryLoop = () => {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(async () => {
      if (tickInFlight) return;
      tickInFlight = true;
      try {
        const tick = await engine.tick();
        broadcast({
          type: "telemetry:tick",
          payload: {
            status: tick.status,
            uptimeSeconds: tick.uptimeSeconds,
            lastProbeError: tick.lastProbeError,
            metrics: tick.metrics,
            latencyPoint: tick.latencyPoint,
            backends: tick.backends,
            players: tick.players
          }
        });
        if (tick.newEvent) {
          broadcast({ type: "event:new", payload: tick.newEvent });
        }
      } catch (err) {
        console.error("Telemetry tick error:", err);
      } finally {
        tickInFlight = false;
      }
    }, engine.getProbeIntervalMs());
  };
  scheduleTelemetryLoop();
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, clients: wss.clients.size });
  });
  app.get("/api/state", (_req, res) => {
    res.json(engine.getState());
  });
  app.post("/api/proxy/action", (req, res) => {
    const action = req.body?.action;
    if (action !== "reload" && action !== "restart" && action !== "start" && action !== "stop") {
      res.status(400).json({ error: "Invalid proxy action" });
      return;
    }
    const event = engine.performProxyAction(action);
    broadcast({ type: "event:new", payload: event });
    broadcast({ type: "state:init", payload: engine.getState() });
    res.json({ ok: true, state: engine.getState() });
  });
  app.put("/api/proxy/config", async (req, res) => {
    try {
      const updated = await engine.updateConfig(req.body || {});
      scheduleTelemetryLoop();
      broadcast({ type: "config:updated", payload: updated });
      const tick = await engine.tick();
      broadcast({
        type: "telemetry:tick",
        payload: {
          status: tick.status,
          uptimeSeconds: tick.uptimeSeconds,
          lastProbeError: tick.lastProbeError,
          metrics: tick.metrics,
          latencyPoint: tick.latencyPoint,
          backends: tick.backends,
          players: tick.players
        }
      });
      res.json({ ok: true, config: updated, state: engine.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid proxy config" });
    }
  });
  app.post("/api/backends", async (req, res) => {
    try {
      const node = await engine.addBackendServer({
        name: String(req.body?.name || ""),
        host: String(req.body?.host || ""),
        port: Number(req.body?.port || 25565),
        maxPlayers: Number(req.body?.maxPlayers || 100),
        isExternalProbe: Boolean(req.body?.isExternalProbe)
      });
      broadcast({ type: "state:init", payload: engine.getState() });
      res.status(201).json({ ok: true, node });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to add backend node" });
    }
  });
  app.post("/api/backends/:id/ping", async (req, res) => {
    try {
      const node = await engine.pingBackendServer(req.params.id);
      broadcast({ type: "state:init", payload: engine.getState() });
      res.json({ ok: true, node });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Backend node not found" });
    }
  });
  app.delete("/api/backends/:id", (req, res) => {
    try {
      engine.removeBackendServer(req.params.id);
      broadcast({ type: "state:init", payload: engine.getState() });
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Backend node not found" });
    }
  });
  app.post("/api/players/:uuid/transfer", (req, res) => {
    try {
      const player = engine.transferPlayer(req.params.uuid, String(req.body?.server || ""));
      broadcast({ type: "state:init", payload: engine.getState() });
      res.json({ ok: true, player });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Transfer failed" });
    }
  });
  app.post("/api/players/:uuid/kick", (req, res) => {
    try {
      const username = engine.kickPlayer(req.params.uuid);
      broadcast({ type: "state:init", payload: engine.getState() });
      res.json({ ok: true, username });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Player not found" });
    }
  });
  app.get("/api/hangar/projects", async (req, res) => {
    try {
      const data = await searchHangarProjects({
        q: typeof req.query.q === "string" ? req.query.q : void 0,
        sort: typeof req.query.sort === "string" ? req.query.sort : void 0,
        category: typeof req.query.category === "string" ? req.query.category : void 0,
        limit: req.query.limit ? Number(req.query.limit) : 18,
        offset: req.query.offset ? Number(req.query.offset) : 0
      });
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to query Hangar API"
      });
    }
  });
  app.get("/api/hangar/projects/:slug/versions", async (req, res) => {
    try {
      const versions = await getHangarProjectVersions(req.params.slug, 15);
      res.json({ versions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to fetch versions from Hangar"
      });
    }
  });
  app.post("/api/plugins/install", async (req, res) => {
    try {
      const slug = String(req.body?.slug || "");
      const version = req.body?.version ? String(req.body.version) : void 0;
      const { plugin, allPlugins } = await installHangarPlugin(slug, version);
      engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        "plugin",
        "success",
        `Installed ${plugin.name} v${plugin.installedVersion} from Hangar (${plugin.fileName})`
      );
      broadcast({ type: "plugins:updated", payload: allPlugins });
      broadcast({ type: "event:new", payload: evt });
      res.status(201).json({ ok: true, plugin, plugins: allPlugins });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to install Hangar plugin"
      });
    }
  });
  app.post("/api/plugins/:slug/toggle", async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      const { plugin, allPlugins } = await togglePluginEnabled(req.params.slug, enabled);
      engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        "plugin",
        "info",
        `${enabled ? "Enabled" : "Disabled"} plugin ${plugin.name} (${plugin.fileName}${enabled ? "" : ".disabled"})`
      );
      broadcast({ type: "plugins:updated", payload: allPlugins });
      broadcast({ type: "event:new", payload: evt });
      res.json({ ok: true, plugin, plugins: allPlugins });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to toggle plugin"
      });
    }
  });
  app.post("/api/plugins/:slug/update", async (req, res) => {
    try {
      const { plugin, allPlugins } = await installHangarPlugin(req.params.slug);
      engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        "plugin",
        "success",
        `Updated ${plugin.name} to v${plugin.installedVersion} from Hangar`
      );
      broadcast({ type: "plugins:updated", payload: allPlugins });
      broadcast({ type: "event:new", payload: evt });
      res.json({ ok: true, plugin, plugins: allPlugins });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to update plugin"
      });
    }
  });
  app.post("/api/plugins/check-updates", async (_req, res) => {
    try {
      const allPlugins = await checkAllPluginUpdates();
      engine.setPlugins(allPlugins);
      const outdated = allPlugins.filter((p) => p.updateAvailable).length;
      const evt = engine.addEvent(
        "plugin",
        outdated > 0 ? "warning" : "info",
        `Checked Hangar for updates across ${allPlugins.length} plugins (${outdated} update${outdated === 1 ? "" : "s"} available)`
      );
      broadcast({ type: "plugins:updated", payload: allPlugins });
      broadcast({ type: "event:new", payload: evt });
      res.json({ ok: true, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to check Hangar updates"
      });
    }
  });
  app.delete("/api/plugins/:slug", async (req, res) => {
    try {
      const allPlugins = await uninstallPlugin(req.params.slug);
      engine.setPlugins(allPlugins);
      const evt = engine.addEvent("plugin", "warning", `Uninstalled plugin ${req.params.slug}`);
      broadcast({ type: "plugins:updated", payload: allPlugins });
      broadcast({ type: "event:new", payload: evt });
      res.json({ ok: true, plugins: allPlugins });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : "Plugin not found"
      });
    }
  });
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server },
        allowedHosts: true
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`VelocityPulse server listening on http://0.0.0.0:${PORT}`);
  });
}
bootstrap().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
