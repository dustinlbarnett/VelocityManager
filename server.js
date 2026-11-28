// server.ts
import http from "node:http";
import path2 from "node:path";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";

// server/hangarService.ts
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
var HANGAR_API_BASE = "https://hangar.papermc.io/api/v1";
var ALLOWED_DOWNLOAD_HOSTS = /* @__PURE__ */ new Set(["hangar.papermc.io", "hangarcdn.papermc.io"]);
var DATA_DIR = path.resolve(process.cwd(), "data");
var PLUGINS_DIR = path.resolve(DATA_DIR, "plugins");
var MANIFEST_PATH = path.resolve(DATA_DIR, "plugins-manifest.json");
var MAX_PLUGIN_JAR_BYTES = 50 * 1024 * 1024;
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
      "User-Agent": "VelocityManager-Dashboard/1.0"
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
      "User-Agent": "VelocityManager-Dashboard/1.0"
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
      "User-Agent": "VelocityManager-Dashboard/1.0"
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
    headers: { "User-Agent": "VelocityManager-Dashboard/1.0" },
    redirect: "follow",
    signal: AbortSignal.timeout(25e3)
  });
  if (dlRes.ok) {
    if (dlRes.url) {
      validateDownloadUrl(dlRes.url);
    }
    const declaredLength = Number(dlRes.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PLUGIN_JAR_BYTES) {
      await dlRes.body?.cancel().catch(() => void 0);
      throw new Error("Plugin artifact exceeds 50 MB safety limit");
    }
    await ensureDirs();
    const tempPath = `${targetPath}.tmp-${crypto.randomUUID()}`;
    const hasher = crypto.createHash("sha256");
    let downloadedBytes = 0;
    const handle = await fs.open(tempPath, "w");
    try {
      if (dlRes.body) {
        const reader = dlRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          downloadedBytes += value.byteLength;
          if (downloadedBytes > MAX_PLUGIN_JAR_BYTES) {
            await reader.cancel().catch(() => void 0);
            throw new Error("Plugin artifact exceeds 50 MB safety limit");
          }
          hasher.update(value);
          await handle.write(value);
        }
      }
      await handle.close();
      actualSizeBytes = downloadedBytes;
      actualSha256 = hasher.digest("hex");
      if (chosen.sha256Hash && actualSha256 !== chosen.sha256Hash.toLowerCase()) {
        throw new Error("SHA-256 verification failed for downloaded plugin JAR");
      }
      await fs.rename(tempPath, targetPath);
    } catch (err) {
      await handle.close().catch(() => void 0);
      await fs.unlink(tempPath).catch(() => void 0);
      throw err;
    }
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
  const updated = new Array(current.length);
  const CONCURRENCY = 4;
  for (let i = 0; i < current.length; i += CONCURRENCY) {
    const batch = current.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (plugin) => {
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
    for (let j = 0; j < results.length; j++) {
      updated[i + j] = results[j];
    }
  }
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

// server/velocityUpdateService.ts
var PAPERMC_VELOCITY_URL = "https://fill.papermc.io/v3/projects/velocity";
function parseCurrentVelocityString(raw) {
  const cleaned = raw.replace(/^Velocity\s+/i, "").trim();
  const buildMatch = cleaned.match(/(?:\(b?(\d+)\)|#(\d+)|-(\d+))$/i);
  const build = buildMatch ? Number(buildMatch[1] || buildMatch[2] || buildMatch[3]) : null;
  const versionOnly = cleaned.replace(/\s*\(b?\d+\)\s*$/i, "").replace(/\s*#\d+\s*$/i, "").trim();
  const majorMatch = versionOnly.match(/^(\d+)\./);
  return {
    version: versionOnly || cleaned,
    build: Number.isFinite(build) ? build : null,
    major: majorMatch ? `${majorMatch[1]}.0.0` : null
  };
}
function pickLatestStable(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const stable = list.find((v) => !v.toUpperCase().includes("SNAPSHOT"));
  return stable || list[0] || null;
}
async function fetchLatestBuildId(version) {
  try {
    const res = await fetch(
      `${PAPERMC_VELOCITY_URL}/versions/${encodeURIComponent(version)}/builds`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "VelocityManager-Dashboard/1.0"
        },
        signal: AbortSignal.timeout(7e3)
      }
    );
    if (!res.ok) return null;
    const builds = await res.json();
    if (!Array.isArray(builds) || builds.length === 0) return null;
    return builds[0]?.id ?? null;
  } catch {
    return null;
  }
}
async function checkVelocityVersion(currentRawVersion) {
  const checkedAt = Date.now();
  const parsed = parseCurrentVelocityString(currentRawVersion);
  try {
    const res = await fetch(PAPERMC_VELOCITY_URL, {
      headers: {
        Accept: "application/json",
        "User-Agent": "VelocityManager-Dashboard/1.0"
      },
      signal: AbortSignal.timeout(8e3)
    });
    if (!res.ok) {
      throw new Error(`PaperMC API responded with HTTP ${res.status}`);
    }
    const data = await res.json();
    const versionsMap = data.versions || {};
    const familyKeys = Object.keys(versionsMap).sort(
      (a, b) => b.localeCompare(a, void 0, { numeric: true })
    );
    const topFamily = familyKeys[0];
    const latestOverallVer = topFamily ? pickLatestStable(versionsMap[topFamily] || []) : null;
    const branchKey = parsed.major && versionsMap[parsed.major] ? parsed.major : topFamily;
    const latestBranchVer = branchKey ? pickLatestStable(versionsMap[branchKey] || []) : null;
    const [overallBuild, branchBuild] = await Promise.all([
      latestOverallVer ? fetchLatestBuildId(latestOverallVer) : Promise.resolve(null),
      latestBranchVer && latestBranchVer !== latestOverallVer ? fetchLatestBuildId(latestBranchVer) : Promise.resolve(null)
    ]);
    const formatVer = (ver, build) => ver ? build !== null ? `${ver} (b${build})` : ver : null;
    const latestFormatted = formatVer(latestOverallVer, overallBuild);
    const branchFormatted = latestBranchVer === latestOverallVer ? latestFormatted : formatVer(latestBranchVer, branchBuild);
    const sameVersion = Boolean(latestOverallVer) && parsed.version.toLowerCase() === latestOverallVer.toLowerCase();
    const sameBuild = sameVersion && (overallBuild === null || parsed.build === null || parsed.build >= overallBuild);
    const outdated = Boolean(latestOverallVer) && !(sameVersion && sameBuild);
    return {
      currentVersion: currentRawVersion,
      latestVersion: latestFormatted,
      latestBranchVersion: branchFormatted,
      outdated,
      checkedAt,
      error: null
    };
  } catch (err) {
    return {
      currentVersion: currentRawVersion,
      latestVersion: null,
      latestBranchVersion: null,
      outdated: false,
      checkedAt,
      error: err instanceof Error ? err.message : "Unable to reach PaperMC Fill API"
    };
  }
}

// server/velocityEngine.ts
import crypto2 from "node:crypto";

// server/mcPing.ts
import net from "node:net";
import dns from "node:dns/promises";
import { performance } from "node:perf_hooks";
var MAX_SLP_BUFFER_BYTES = 512 * 1024;
var DNS_CACHE_TTL_MS = 6e4;
var MAX_DNS_CACHE_ENTRIES = 128;
var dnsCache = /* @__PURE__ */ new Map();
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
async function resolveAndValidateTarget(host, port) {
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) {
    throw new Error("Invalid server hostname");
  }
  if (!/^[a-zA-Z0-9.:-]+$/.test(trimmed)) {
    throw new Error("Hostname contains invalid characters");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Port must be between 1 and 65535");
  }
  if (net.isIP(trimmed)) {
    if (isBlockedMetadataOrLinkLocalIp(trimmed)) {
      throw new Error("Target IP address is blocked by network policy");
    }
    return { hostname: trimmed, address: trimmed };
  }
  const now = Date.now();
  const cached = dnsCache.get(trimmed.toLowerCase());
  if (cached && cached.expiresAt > now) {
    return { hostname: trimmed, address: cached.address };
  }
  const resolved = await dns.lookup(trimmed);
  if (isBlockedMetadataOrLinkLocalIp(resolved.address)) {
    throw new Error("Resolved target IP address is blocked by network policy");
  }
  if (dnsCache.size >= MAX_DNS_CACHE_ENTRIES) {
    const oldestKey = dnsCache.keys().next().value;
    if (oldestKey) dnsCache.delete(oldestKey);
  }
  dnsCache.set(trimmed.toLowerCase(), {
    address: resolved.address,
    expiresAt: now + DNS_CACHE_TTL_MS
  });
  return { hostname: trimmed, address: resolved.address };
}
async function validateTargetHost(host, port) {
  const { hostname } = await resolveAndValidateTarget(host, port);
  return hostname;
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
  let target;
  try {
    target = await resolveAndValidateTarget(host, port);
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
    let deadlineTimer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      buffer = Buffer.alloc(0);
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };
    deadlineTimer = setTimeout(() => {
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
    }, timeoutMs);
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
    socket.connect(port, target.address, () => {
      const hostBuf = Buffer.from(target.hostname, "utf8");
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
      if (buffer.length + chunk.length > MAX_SLP_BUFFER_BYTES) {
        finish({
          online: false,
          latencyMs: 0,
          version: "Unknown",
          protocol: 0,
          onlinePlayers: 0,
          maxPlayers: 0,
          motd: "",
          samplePlayers: [],
          error: "SLP response exceeded 512 KB safety limit"
        });
        return;
      }
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      try {
        while (buffer.length > 0) {
          const packetLen = readVarInt(buffer, 0);
          if (!packetLen) break;
          if (packetLen.value < 0 || packetLen.value > MAX_SLP_BUFFER_BYTES) {
            throw new Error("Declared SLP packet size out of safe bounds");
          }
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
            if (jsonLen.value < 0 || jsonLen.bytesRead + jsonLen.value > data.length) {
              throw new Error("Malformed SLP JSON string length");
            }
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
function diffObjectFields(prev, next) {
  const patch = {};
  let changed = false;
  for (const key of Object.keys(next)) {
    if (prev[key] !== next[key]) {
      patch[key] = next[key];
      changed = true;
    }
  }
  return changed ? patch : void 0;
}
function diffPlugins(prev, next) {
  const prevMap = new Map(prev.map((p) => [p.slug.toLowerCase(), p]));
  const nextMap = new Map(next.map((p) => [p.slug.toLowerCase(), p]));
  const upserted = [];
  const removed = [];
  for (const plugin of next) {
    const old = prevMap.get(plugin.slug.toLowerCase());
    if (!old || diffObjectFields(old, plugin)) {
      upserted.push({ ...plugin });
    }
  }
  for (const old of prev) {
    if (!nextMap.has(old.slug.toLowerCase())) {
      removed.push(old.slug);
    }
  }
  if (upserted.length === 0 && removed.length === 0) {
    return void 0;
  }
  const delta = {};
  if (upserted.length > 0) delta.upserted = upserted;
  if (removed.length > 0) delta.removed = removed;
  return delta;
}
var VelocityTelemetryEngine = class _VelocityTelemetryEngine {
  constructor(initialPlugins = [], onAsyncStatusChange) {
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
    this.logs = [];
    this.latencyHistory = [];
    this.velocityUpdate = {
      currentVersion: "Velocity 3.4.0-SNAPSHOT (b462)",
      latestVersion: null,
      latestBranchVersion: null,
      outdated: false,
      checkedAt: null,
      error: null
    };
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
    this.backendById = /* @__PURE__ */ new Map();
    this.backendByName = /* @__PURE__ */ new Map();
    this.players = [];
    this.playersByServer = /* @__PURE__ */ new Map();
    this.playerByUuid = /* @__PURE__ */ new Map();
    this.playerByLowerUsername = /* @__PURE__ */ new Map();
    this.latencyScratch = [];
    this.cachedLatencyStats = { avg: 20, p50: 20, p95: 32, p99: 38 };
    this.latencyStatsDirty = false;
    this.latencyJitterCursor = 0;
    this.externalRttScratch = [];
    this.lastExternalRtt = null;
    this.cachedExternalPercentiles = { p50: 0, p95: 0, p99: 0 };
    this.externalPercentilesDirty = true;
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
    this.lastPlayersSyncAt = Date.now();
    this.lastPlayerChurnAt = Date.now();
    this.statusTransitionTimer = null;
    this.plugins = initialPlugins;
    this.onAsyncStatusChange = onAsyncStatusChange;
    this.rebuildBackendIndexes();
    this.seedInitialPlayers();
    this.seedInitialHistory();
    this.seedInitialLogs();
    this.addEvent("proxy", "success", `Velocity proxy ${this.config.name} initialized on port ${this.config.port}`);
  }
  static {
    this.PLAYER_ROSTER_SYNC_INTERVAL_MS = 1e4;
  }
  static {
    this.PLAYER_CHURN_INTERVAL_MS = 35e3;
  }
  static {
    this.MAX_LATENCY_JITTER_BATCH = 24;
  }
  static {
    this.MIN_EXTERNAL_PROXY_PROBE_INTERVAL_MS = 5e3;
  }
  static {
    this.EXTERNAL_BACKEND_PROBE_INTERVAL_MS = 1e4;
  }
  clearStatusTransitionTimer() {
    if (this.statusTransitionTimer) {
      clearTimeout(this.statusTransitionTimer);
      this.statusTransitionTimer = null;
    }
  }
  scheduleStatusOnlineTransition(delayMs) {
    this.clearStatusTransitionTimer();
    this.statusTransitionTimer = setTimeout(() => {
      this.statusTransitionTimer = null;
      if (this.status === "reloading") {
        this.status = "online";
        this.onAsyncStatusChange?.({
          status: this.status,
          startedAt: this.startedAt,
          uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1e3)
        });
      }
    }, delayMs);
  }
  dispose() {
    this.clearStatusTransitionTimer();
  }
  seedInitialLogs() {
    const bootTime = Date.now() - 8e3;
    const enabledCount = this.plugins.filter((p) => p.enabled).length;
    const entries = [
      {
        timestamp: bootTime,
        level: "INFO",
        source: "Velocity",
        message: `Booting up ${this.config.version} on Java 21...`
      },
      {
        timestamp: bootTime + 900,
        level: "INFO",
        source: "Velocity/Config",
        message: `Loaded forwarding mode MODERN and ${this.backends.length} backend servers from velocity.toml`
      },
      {
        timestamp: bootTime + 1800,
        level: "INFO",
        source: "PluginManager",
        message: `Loaded ${enabledCount} enabled Velocity plugin(s) from data/plugins/`
      },
      {
        timestamp: bootTime + 2600,
        level: "INFO",
        source: "Netty",
        message: `Listening on /${this.config.host}:${this.config.port} (epoll transport active)`
      }
    ];
    this.logs = entries.map((e) => ({ id: crypto2.randomUUID(), ...e }));
  }
  sortPlayersAlphabetically() {
    this.players.sort(
      (a, b) => a.username.localeCompare(b.username, void 0, { sensitivity: "base" })
    );
  }
  insertPlayerSorted(player) {
    let lo = 0;
    let hi = this.players.length;
    while (lo < hi) {
      const mid = lo + hi >>> 1;
      if (this.players[mid].username.localeCompare(player.username, void 0, { sensitivity: "base" }) < 0) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    this.players.splice(lo, 0, player);
  }
  rebuildBackendIndexes() {
    this.backendById.clear();
    this.backendByName.clear();
    for (const backend of this.backends) {
      this.backendById.set(backend.id, backend);
      this.backendByName.set(backend.name, backend);
    }
  }
  replaceBackendAt(idx, updated) {
    const prev = this.backends[idx];
    if (prev && prev.name !== updated.name) {
      this.backendByName.delete(prev.name);
    }
    this.backends[idx] = updated;
    this.backendById.set(updated.id, updated);
    this.backendByName.set(updated.name, updated);
  }
  addPlayerToIndex(player) {
    this.playerByUuid.set(player.uuid, player);
    this.playerByLowerUsername.set(player.username.toLowerCase(), player);
    let bucket = this.playersByServer.get(player.server);
    if (!bucket) {
      bucket = /* @__PURE__ */ new Map();
      this.playersByServer.set(player.server, bucket);
    }
    bucket.set(player.uuid, player);
  }
  removePlayerFromIndex(player) {
    this.playerByUuid.delete(player.uuid);
    this.playerByLowerUsername.delete(player.username.toLowerCase());
    const bucket = this.playersByServer.get(player.server);
    if (bucket) {
      bucket.delete(player.uuid);
      if (bucket.size === 0) {
        this.playersByServer.delete(player.server);
      }
    }
  }
  movePlayerInIndex(player, fromServer, toServer) {
    if (fromServer !== toServer) {
      const oldBucket = this.playersByServer.get(fromServer);
      if (oldBucket) {
        oldBucket.delete(player.uuid);
        if (oldBucket.size === 0) {
          this.playersByServer.delete(fromServer);
        }
      }
    }
    player.server = toServer;
    let newBucket = this.playersByServer.get(toServer);
    if (!newBucket) {
      newBucket = /* @__PURE__ */ new Map();
      this.playersByServer.set(toServer, newBucket);
    }
    newBucket.set(player.uuid, player);
  }
  rebuildPlayerIndexes() {
    this.playersByServer.clear();
    this.playerByUuid.clear();
    this.playerByLowerUsername.clear();
    for (const player of this.players) {
      this.addPlayerToIndex(player);
    }
    this.latencyStatsDirty = true;
  }
  setMetricField(key, value, metricsPatch) {
    if (this.metrics[key] !== value) {
      this.metrics[key] = value;
      if (metricsPatch) {
        metricsPatch[key] = value;
      }
    }
  }
  adjustTotalOnlinePlayers(delta, metricsPatch) {
    if (delta === 0) return;
    const nextTotal = Math.max(0, this.metrics.onlinePlayers + delta);
    this.setMetricField("onlinePlayers", nextTotal, metricsPatch);
    this.setMetricField("activeConnections", nextTotal, metricsPatch);
    this.setMetricField(
      "memoryUsedMb",
      Math.round(890 + nextTotal * 11 + this.plugins.length * 42),
      metricsPatch
    );
  }
  adjustBackendPlayerCount(serverName, delta, backendPatchMap, metricsPatch) {
    if (delta === 0 || this.config.mode !== "managed") return;
    const backend = this.backendByName.get(serverName);
    if (!backend || backend.isExternalProbe) return;
    const nextCount = Math.max(0, backend.onlinePlayers + delta);
    const appliedDelta = nextCount - backend.onlinePlayers;
    if (appliedDelta === 0) return;
    backend.onlinePlayers = nextCount;
    if (backendPatchMap) {
      const existing = backendPatchMap.get(backend.id) ?? { id: backend.id };
      existing.onlinePlayers = nextCount;
      backendPatchMap.set(backend.id, existing);
    }
    if (backend.status !== "offline") {
      this.adjustTotalOnlinePlayers(appliedDelta, metricsPatch);
    }
  }
  flushLatencyStatsIfDirty(metricsPatch) {
    if (!this.latencyStatsDirty) {
      return false;
    }
    this.latencyStatsDirty = false;
    const len = this.players.length;
    if (len === 0) {
      this.latencyScratch.length = 0;
      this.cachedLatencyStats = { avg: 20, p50: 20, p95: 32, p99: 38 };
    } else {
      this.latencyScratch.length = len;
      let sum = 0;
      for (let i = 0; i < len; i++) {
        const lat = this.players[i].latencyMs;
        this.latencyScratch[i] = lat;
        sum += lat;
      }
      this.latencyScratch.sort((a, b) => a - b);
      const avg = sum / len;
      const p50 = this.latencyScratch[Math.floor(len * 0.5)] ?? avg;
      const p95 = this.latencyScratch[Math.floor(len * 0.95)] ?? avg * 1.6;
      const p99 = this.latencyScratch[Math.floor(len * 0.99)] ?? avg * 1.9;
      this.cachedLatencyStats = { avg, p50, p95, p99 };
    }
    if (this.config.mode === "managed" && this.status !== "offline") {
      this.setMetricField("avgLatencyMs", round1(this.cachedLatencyStats.avg), metricsPatch);
      this.setMetricField("p50LatencyMs", round1(this.cachedLatencyStats.p50), metricsPatch);
      this.setMetricField("p95LatencyMs", round1(this.cachedLatencyStats.p95), metricsPatch);
      this.setMetricField("p99LatencyMs", round1(this.cachedLatencyStats.p99), metricsPatch);
    }
    return true;
  }
  pushLatencyHistoryPoint(point) {
    const evicted = this.latencyHistory.length >= 60 ? this.latencyHistory.shift() : void 0;
    this.latencyHistory.push(point);
    if (this.config.mode === "external") {
      if (!evicted || evicted.avgMs !== point.avgMs) {
        this.externalPercentilesDirty = true;
      }
    }
  }
  seedInitialPlayers(backendPatchMap, metricsPatch) {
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
    this.sortPlayersAlphabetically();
    this.rebuildPlayerIndexes();
    this.recomputeManagedCounts(backendPatchMap, metricsPatch);
    this.flushLatencyStatsIfDirty(metricsPatch);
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
  recomputeManagedCounts(backendPatchMap, metricsPatch) {
    if (this.config.mode !== "managed") return;
    let total = 0;
    for (const b of this.backends) {
      if (!b.isExternalProbe) {
        const nextCount = this.playersByServer.get(b.name)?.size ?? 0;
        if (b.onlinePlayers !== nextCount) {
          b.onlinePlayers = nextCount;
          if (backendPatchMap) {
            const existing = backendPatchMap.get(b.id) ?? { id: b.id };
            existing.onlinePlayers = nextCount;
            backendPatchMap.set(b.id, existing);
          }
        }
      }
      if (b.status !== "offline") {
        total += b.onlinePlayers;
      }
    }
    this.setMetricField("onlinePlayers", total, metricsPatch);
    this.setMetricField("activeConnections", total, metricsPatch);
    this.setMetricField(
      "memoryUsedMb",
      Math.round(890 + total * 11 + this.plugins.length * 42),
      metricsPatch
    );
  }
  addLog(level, source, message) {
    const entry = {
      id: crypto2.randomUUID(),
      timestamp: Date.now(),
      level,
      source,
      message
    };
    this.logs = [...this.logs, entry].slice(-250);
    return entry;
  }
  clearLogs() {
    this.logs = [];
    return this.addLog("INFO", "Console", "Console log buffer cleared by administrator");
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
    const logLevel = severity === "error" ? "ERROR" : severity === "warning" ? "WARN" : "INFO";
    const sourceMap = {
      proxy: "Velocity",
      player: "Connection",
      node: "HealthProbe",
      plugin: "PluginManager"
    };
    this.addLog(logLevel, sourceMap[category], message);
    return event;
  }
  setPlugins(plugins) {
    const delta = diffPlugins(this.plugins, plugins);
    this.plugins = plugins;
    if (this.config.mode === "managed") {
      this.metrics.memoryUsedMb = Math.round(
        890 + this.metrics.onlinePlayers * 11 + this.plugins.length * 42
      );
    }
    return delta;
  }
  setVelocityUpdate(status) {
    this.velocityUpdate = status;
  }
  getLatestLog() {
    return this.logs.at(-1);
  }
  getCurrentVersion() {
    return this.config.version;
  }
  getMode() {
    return this.config.mode;
  }
  applyVelocityUpgrade(latestVersion) {
    const clean = latestVersion.replace(/^Velocity\s+/i, "").trim();
    this.config.version = `Velocity ${clean}`;
    this.velocityUpdate = {
      ...this.velocityUpdate,
      currentVersion: this.config.version,
      latestVersion: clean,
      outdated: false,
      checkedAt: Date.now(),
      error: null
    };
    this.status = "reloading";
    this.startedAt = Date.now();
    this.scheduleStatusOnlineTransition(1500);
    const event = this.addEvent(
      "proxy",
      "success",
      `Upgraded Velocity proxy core to ${this.config.version} and restarted`
    );
    const messages = [
      { type: "velocityUpdate:updated", payload: { ...this.velocityUpdate } },
      { type: "config:updated", payload: { ...this.config } },
      {
        type: "proxy:status",
        payload: {
          status: this.status,
          startedAt: this.startedAt,
          uptimeSeconds: 0
        }
      },
      { type: "event:new", payload: event }
    ];
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { event, messages };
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
      events: [...this.events],
      logs: [...this.logs],
      velocityUpdate: {
        ...this.velocityUpdate,
        currentVersion: this.config.version
      }
    };
  }
  async executeCommand(rawInput) {
    const trimmed = rawInput.trim().slice(0, 240);
    if (!trimmed) {
      throw new Error("Command cannot be empty");
    }
    const normalized = trimmed.startsWith("/") ? trimmed.slice(1).trim() : trimmed;
    const parts = normalized.split(/\s+/);
    const cmd = (parts[0] || "").toLowerCase();
    const args = parts.slice(1);
    const outputLogs = [];
    const incrementalMessages = [];
    const latestEventIdBefore = this.events[0]?.id;
    const emit = (level, source, message) => {
      const entry = this.addLog(level, source, message);
      outputLogs.push(entry);
    };
    emit("CMD", "Console", `> ${normalized}`);
    if (cmd === "clear" || cmd === "cls") {
      const initialLog = this.clearLogs();
      return {
        outputLogs: [...this.logs],
        clearRequested: true,
        clearInitialLog: initialLog,
        incrementalMessages: [{ type: "logs:cleared", payload: { initialLog } }]
      };
    }
    const collectNewEventsAndLogs = (extraMessages) => {
      const newEvents = [];
      for (const evt of this.events) {
        if (evt.id === latestEventIdBefore) break;
        newEvents.push(evt);
      }
      for (let i = newEvents.length - 1; i >= 0; i--) {
        incrementalMessages.push({ type: "event:new", payload: newEvents[i] });
      }
      for (const entry of outputLogs) {
        incrementalMessages.push({ type: "log:new", payload: entry });
      }
      const extraLog = this.getLatestLog();
      if (extraLog && !outputLogs.some((l) => l.id === extraLog.id)) {
        incrementalMessages.push({ type: "log:new", payload: extraLog });
      }
      incrementalMessages.push(...extraMessages);
    };
    if (cmd === "help" || cmd === "?") {
      emit("INFO", "Velocity", "Available console commands:");
      emit("INFO", "Velocity", "  glist                    Show online players grouped by backend server");
      emit("INFO", "Velocity", "  send <player> <server>   Transfer an online player to another backend node");
      emit("INFO", "Velocity", "  kick <player> [reason]   Disconnect a player from the Velocity proxy");
      emit("INFO", "Velocity", "  alert <message>          Broadcast a network-wide announcement");
      emit("INFO", "Velocity", "  ping [node]              Probe backend server RTT latency");
      emit("INFO", "Velocity", "  velocity info            Display proxy version, uptime, and JVM metrics");
      emit("INFO", "Velocity", "  velocity plugins         List installed Hangar plugins and status");
      emit("INFO", "Velocity", "  velocity reload          Reload velocity.toml and plugin listeners");
      emit("INFO", "Velocity", "  start | stop | restart   Control proxy lifecycle state");
      emit("INFO", "Velocity", "  clear                    Clear console log output");
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "glist" || cmd === "list") {
      emit(
        "INFO",
        "Velocity",
        `Total players online: ${this.metrics.onlinePlayers} / ${this.config.maxPlayers}`
      );
      for (const b of this.backends) {
        const serverPlayers = this.playersByServer.get(b.name);
        let listStr = "";
        if (serverPlayers && serverPlayers.size > 0) {
          const names = [];
          for (const p of serverPlayers.values()) {
            names.push(p.username);
          }
          listStr = `: ${names.join(", ")}`;
        }
        const count = !b.isExternalProbe && this.config.mode === "managed" ? serverPlayers?.size ?? 0 : b.onlinePlayers;
        emit("INFO", "Velocity", `[${b.name}] (${count})${listStr}`);
      }
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "send" || cmd === "server") {
      const playerName = args[0];
      const targetServer = args[1];
      if (!playerName || !targetServer) {
        emit("WARN", "Velocity", `Usage: ${cmd} <player> <server>`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const match = this.playerByLowerUsername.get(playerName.toLowerCase());
      if (!match) {
        emit("ERROR", "Velocity", `Player "${playerName}" is not currently online.`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      try {
        const prev = match.server;
        const { player: updated, messages } = this.transferPlayer(match.uuid, targetServer);
        emit("INFO", "Connection", `Moved ${updated.username} from ${prev} to ${updated.server}`);
        collectNewEventsAndLogs(messages.filter((m) => m.type !== "event:new" && m.type !== "log:new"));
      } catch (err) {
        emit("ERROR", "Velocity", err instanceof Error ? err.message : "Transfer failed");
        collectNewEventsAndLogs([]);
      }
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "kick") {
      const playerName = args[0];
      if (!playerName) {
        emit("WARN", "Velocity", "Usage: kick <player> [reason]");
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const match = this.playerByLowerUsername.get(playerName.toLowerCase());
      if (!match) {
        emit("ERROR", "Velocity", `Player "${playerName}" is not currently online.`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const reason = args.slice(1).join(" ") || "Disconnected by proxy operator";
      const { messages } = this.kickPlayer(match.uuid);
      emit("WARN", "Connection", `Kicked ${match.username} (${reason})`);
      collectNewEventsAndLogs(messages.filter((m) => m.type !== "event:new" && m.type !== "log:new"));
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "alert" || cmd === "broadcast") {
      const msg = args.join(" ").trim();
      if (!msg) {
        emit("WARN", "Velocity", `Usage: ${cmd} <message>`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      this.addEvent("proxy", "info", `[Broadcast] ${msg}`);
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "ping") {
      const target = args[0];
      const nodes = target ? this.backends.filter((b) => b.name.toLowerCase() === target.toLowerCase()) : this.backends;
      if (nodes.length === 0) {
        emit("ERROR", "HealthProbe", `No backend node found matching "${target}"`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const results = await Promise.all(nodes.map((n) => this.pingBackendServer(n.id)));
      const updatedBackends = [];
      const mergedMetricsPatch = {};
      for (const { node: res, messages } of results) {
        emit(
          res.status === "offline" ? "ERROR" : "INFO",
          "HealthProbe",
          res.status === "offline" ? `${res.name} (${res.host}:${res.port}) -> OFFLINE (${res.lastError || "unreachable"})` : `${res.name} (${res.host}:${res.port}) -> ${res.latencyMs.toFixed(1)} ms \xB7 ${res.onlinePlayers} online`
        );
        for (const msg of messages) {
          if (msg.type === "backends:delta" && msg.payload.updated) {
            updatedBackends.push(...msg.payload.updated);
          } else if (msg.type === "proxy:status" && msg.payload.metrics) {
            Object.assign(mergedMetricsPatch, msg.payload.metrics);
          }
        }
      }
      const extra = [];
      if (updatedBackends.length > 0) {
        extra.push({ type: "backends:delta", payload: { updated: updatedBackends } });
      }
      if (Object.keys(mergedMetricsPatch).length > 0) {
        extra.push({
          type: "proxy:status",
          payload: { status: this.status, metrics: mergedMetricsPatch }
        });
      }
      collectNewEventsAndLogs(extra);
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "plugins" || cmd === "velocity" && args[0]?.toLowerCase() === "plugins") {
      if (this.plugins.length === 0) {
        emit("INFO", "PluginManager", "No plugins are currently installed.");
      } else {
        const list = this.plugins.map((p) => `${p.name} v${p.installedVersion} (${p.enabled ? "enabled" : "disabled"})`).join(", ");
        emit("INFO", "PluginManager", `Plugins (${this.plugins.length}): ${list}`);
      }
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "version" || cmd === "velocity" && (!args[0] || args[0].toLowerCase() === "info")) {
      const upSec = this.status === "offline" ? 0 : Math.floor((Date.now() - this.startedAt) / 1e3);
      emit("INFO", "Velocity", `${this.config.version} \xB7 Mode: ${this.config.mode} \xB7 Status: ${this.status}`);
      emit(
        "INFO",
        "Velocity",
        `Bind: ${this.config.host}:${this.config.port} \xB7 Uptime: ${upSec}s \xB7 Heap: ${this.metrics.memoryUsedMb}/${this.metrics.memoryMaxMb} MB \xB7 Avg RTT: ${this.metrics.avgLatencyMs.toFixed(1)}ms`
      );
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "reload" || cmd === "velocity" && args[0]?.toLowerCase() === "reload") {
      const { messages } = this.performProxyAction("reload");
      collectNewEventsAndLogs(messages.filter((m) => m.type !== "event:new" && m.type !== "log:new"));
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "stop" || cmd === "end") {
      const { messages } = this.performProxyAction("stop");
      collectNewEventsAndLogs(messages.filter((m) => m.type !== "event:new" && m.type !== "log:new"));
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "start") {
      const { messages } = this.performProxyAction("start");
      collectNewEventsAndLogs(messages.filter((m) => m.type !== "event:new" && m.type !== "log:new"));
      return { outputLogs, incrementalMessages };
    }
    if (cmd === "restart") {
      const { messages } = this.performProxyAction("restart");
      collectNewEventsAndLogs(messages.filter((m) => m.type !== "event:new" && m.type !== "log:new"));
      return { outputLogs, incrementalMessages };
    }
    emit("WARN", "Velocity", `Unknown command "${cmd}". Type "help" for a list of commands.`);
    collectNewEventsAndLogs([]);
    return { outputLogs, incrementalMessages };
  }
  getProbeIntervalMs() {
    return this.config.probeIntervalMs;
  }
  async updateConfig(patch) {
    const nextMode = patch.mode === "external" ? "external" : patch.mode === "managed" ? "managed" : this.config.mode;
    const nextPort = patch.port !== void 0 ? Number(patch.port) : this.config.port;
    const nextHost = patch.host !== void 0 ? String(patch.host).trim() : this.config.host;
    const requestedInterval = patch.probeIntervalMs !== void 0 ? Number(patch.probeIntervalMs) : this.config.probeIntervalMs;
    const minInterval = nextMode === "external" ? _VelocityTelemetryEngine.MIN_EXTERNAL_PROXY_PROBE_INTERVAL_MS : 1e3;
    const nextInterval = Math.min(Math.max(Number.isFinite(requestedInterval) ? requestedInterval : minInterval, minInterval), 3e4);
    if (nextMode === "external") {
      await validateTargetHost(nextHost, nextPort);
    }
    const prevMode = this.config.mode;
    this.config = {
      ...this.config,
      name: patch.name ? String(patch.name).trim().slice(0, 64) : this.config.name,
      mode: nextMode,
      host: nextHost,
      port: nextPort,
      maxPlayers: patch.maxPlayers !== void 0 ? Math.min(Math.max(Number(patch.maxPlayers), 1), 1e5) : this.config.maxPlayers,
      probeIntervalMs: nextInterval
    };
    this.metrics.maxPlayers = this.config.maxPlayers;
    this.lastProbeError = null;
    if (nextMode === "managed") {
      if (this.status === "unreachable") {
        this.status = "online";
      }
      if (prevMode !== "managed") {
        this.latencyStatsDirty = true;
        this.recomputeManagedCounts();
        this.flushLatencyStatsIfDirty();
      }
    } else if (prevMode !== "external") {
      this.externalPercentilesDirty = true;
      this.lastExternalRtt = null;
    }
    this.addEvent(
      "proxy",
      "info",
      nextMode === "external" ? `Switched telemetry to live TCP SLP probe (${this.config.host}:${this.config.port}, ${nextInterval}ms interval)` : `Switched telemetry to managed local Velocity cluster (${this.config.name})`
    );
    return { ...this.config };
  }
  performProxyAction(action) {
    this.clearStatusTransitionTimer();
    const metricsPatch = {};
    const backendPatchMap = /* @__PURE__ */ new Map();
    let playersDelta;
    let event;
    if (action === "stop") {
      const removedUuids = this.players.length > 0 ? this.players.map((p) => p.uuid) : [];
      if (removedUuids.length > 0) {
        playersDelta = { removed: removedUuids };
      }
      this.status = "offline";
      this.players = [];
      this.playersByServer.clear();
      this.playerByUuid.clear();
      this.playerByLowerUsername.clear();
      this.latencyScratch.length = 0;
      this.cachedLatencyStats = { avg: 20, p50: 20, p95: 32, p99: 38 };
      this.latencyStatsDirty = false;
      this.recomputeManagedCounts(backendPatchMap, metricsPatch);
      this.setMetricField("onlinePlayers", 0, metricsPatch);
      this.setMetricField("activeConnections", 0, metricsPatch);
      this.setMetricField("packetsInPerSec", 0, metricsPatch);
      this.setMetricField("packetsOutPerSec", 0, metricsPatch);
      this.setMetricField("bandwidthMbps", 0, metricsPatch);
      event = this.addEvent("proxy", "warning", `Proxy ${this.config.name} stopped by administrator`);
    } else if (action === "start") {
      this.status = "online";
      this.startedAt = Date.now();
      if (this.config.mode === "managed") {
        const hadPlayers = this.players.length > 0;
        const removedUuids = hadPlayers ? this.players.map((p) => p.uuid) : [];
        this.seedInitialPlayers(backendPatchMap, metricsPatch);
        if (hadPlayers) {
          playersDelta = {
            removed: removedUuids,
            added: this.players.map((p) => ({ ...p }))
          };
        } else if (this.players.length > 0) {
          playersDelta = { added: this.players.map((p) => ({ ...p })) };
        }
      }
      event = this.addEvent("proxy", "success", `Proxy ${this.config.name} started on port ${this.config.port}`);
    } else if (action === "restart") {
      this.status = "reloading";
      this.startedAt = Date.now();
      this.scheduleStatusOnlineTransition(1800);
      event = this.addEvent("proxy", "info", `Restarting Velocity proxy ${this.config.name} and draining Netty channels`);
    } else {
      this.status = "reloading";
      this.scheduleStatusOnlineTransition(1200);
      event = this.addEvent("proxy", "info", `Reloaded velocity.toml configuration and plugin listeners`);
    }
    const messages = [];
    messages.push({
      type: "proxy:status",
      payload: {
        status: this.status,
        startedAt: this.startedAt,
        uptimeSeconds: this.status === "offline" ? 0 : Math.floor((Date.now() - this.startedAt) / 1e3),
        ...Object.keys(metricsPatch).length > 0 ? { metrics: metricsPatch } : {}
      }
    });
    if (backendPatchMap.size > 0) {
      messages.push({
        type: "backends:delta",
        payload: { updated: Array.from(backendPatchMap.values()) }
      });
    }
    if (playersDelta) {
      messages.push({ type: "players:delta", payload: playersDelta });
    }
    messages.push({ type: "event:new", payload: event });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { event, messages };
  }
  async addBackendServer(input) {
    const cleanName = input.name.trim().toLowerCase().replace(/[^a-z0-9-_]/g, "-").slice(0, 32);
    if (!cleanName) throw new Error("Backend server name is required");
    if (this.backendByName.has(cleanName)) {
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
    this.backendById.set(node.id, node);
    this.backendByName.set(node.name, node);
    const metricsPatch = {};
    if (this.config.mode === "managed" && node.status !== "offline" && node.onlinePlayers > 0) {
      this.adjustTotalOnlinePlayers(node.onlinePlayers, metricsPatch);
    }
    const evt = this.addEvent("node", "success", `Registered backend node ${node.name} (${node.host}:${node.port})`);
    const messages = [
      { type: "backends:delta", payload: { added: [{ ...node }] } }
    ];
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: "proxy:status",
        payload: { status: this.status, metrics: metricsPatch }
      });
    }
    messages.push({ type: "event:new", payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { node: { ...node }, messages };
  }
  removeBackendServer(id) {
    const target = this.backendById.get(id);
    if (!target) throw new Error("Backend node not found");
    const metricsPatch = {};
    const backendPatchMap = /* @__PURE__ */ new Map();
    this.backends = this.backends.filter((b) => b.id !== id);
    this.backendById.delete(target.id);
    this.backendByName.delete(target.name);
    if (this.config.mode === "managed" && target.status !== "offline" && target.onlinePlayers > 0) {
      this.adjustTotalOnlinePlayers(-target.onlinePlayers, metricsPatch);
    }
    const fallback = this.backends[0]?.name || "lobby-01";
    const playerUpdates = [];
    const displacedBucket = this.playersByServer.get(target.name);
    let displacedCount = 0;
    if (displacedBucket && displacedBucket.size > 0) {
      for (const player of Array.from(displacedBucket.values())) {
        this.movePlayerInIndex(player, target.name, fallback);
        playerUpdates.push({ uuid: player.uuid, server: fallback });
        displacedCount++;
      }
      if (displacedCount > 0) {
        this.adjustBackendPlayerCount(fallback, displacedCount, backendPatchMap, metricsPatch);
      }
    }
    const evt = this.addEvent("node", "warning", `Removed backend node ${target.name} from proxy routing`);
    const messages = [
      {
        type: "backends:delta",
        payload: {
          removed: [id],
          ...backendPatchMap.size > 0 ? { updated: Array.from(backendPatchMap.values()) } : {}
        }
      }
    ];
    if (playerUpdates.length > 0) {
      messages.push({ type: "players:delta", payload: { updated: playerUpdates } });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: "proxy:status",
        payload: { status: this.status, metrics: metricsPatch }
      });
    }
    messages.push({ type: "event:new", payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { messages };
  }
  async pingBackendServer(id) {
    const idx = this.backends.findIndex((b) => b.id === id);
    if (idx === -1) throw new Error("Backend node not found");
    const node = this.backends[idx];
    const prevEffectiveCount = node.status !== "offline" ? node.onlinePlayers : 0;
    let updated;
    let evt;
    if (node.isExternalProbe) {
      const res = await pingMinecraftServer(node.host, node.port);
      updated = {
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
      this.replaceBackendAt(idx, updated);
      evt = this.addEvent(
        "node",
        res.online ? "info" : "error",
        res.online ? `Probed ${node.name} (${node.host}:${node.port}): ${res.latencyMs}ms \xB7 ${res.onlinePlayers} online` : `Probe failed for ${node.name}: ${res.error || "Unreachable"}`
      );
    } else {
      const measured = round1(Math.max(1.8, node.latencyMs + (Math.random() - 0.5) * 1.4));
      updated = {
        ...node,
        latencyMs: measured,
        lastCheckedAt: Date.now(),
        status: measured > 90 ? "degraded" : "online"
      };
      this.replaceBackendAt(idx, updated);
      evt = this.addEvent("node", "info", `Health ping ${node.name} completed in ${measured}ms`);
    }
    const metricsPatch = {};
    if (this.config.mode === "managed") {
      const nextEffectiveCount = updated.status !== "offline" ? updated.onlinePlayers : 0;
      this.adjustTotalOnlinePlayers(nextEffectiveCount - prevEffectiveCount, metricsPatch);
    }
    const patch = diffObjectFields(node, updated);
    const messages = [];
    if (patch) {
      messages.push({ type: "backends:delta", payload: { updated: [{ id: updated.id, ...patch }] } });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: "proxy:status",
        payload: { status: this.status, metrics: metricsPatch }
      });
    }
    messages.push({ type: "event:new", payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { node: { ...updated }, messages };
  }
  transferPlayer(uuid, targetServerName) {
    const player = this.playerByUuid.get(uuid);
    if (!player) throw new Error("Player session not found");
    const backend = this.backendByName.get(targetServerName);
    if (!backend || backend.status === "offline") {
      throw new Error(`Target server "${targetServerName}" is unavailable`);
    }
    const prevServer = player.server;
    const backendPatchMap = /* @__PURE__ */ new Map();
    const metricsPatch = {};
    this.movePlayerInIndex(player, prevServer, backend.name);
    if (prevServer !== backend.name) {
      this.adjustBackendPlayerCount(prevServer, -1, backendPatchMap, metricsPatch);
      this.adjustBackendPlayerCount(backend.name, 1, backendPatchMap, metricsPatch);
    }
    const evt = this.addEvent("player", "info", `Transferred ${player.username} from ${prevServer} \u2192 ${backend.name}`);
    const messages = [
      { type: "players:delta", payload: { updated: [{ uuid: player.uuid, server: player.server }] } }
    ];
    if (backendPatchMap.size > 0) {
      messages.push({
        type: "backends:delta",
        payload: { updated: Array.from(backendPatchMap.values()) }
      });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: "proxy:status",
        payload: { status: this.status, metrics: metricsPatch }
      });
    }
    messages.push({ type: "event:new", payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { player: { ...player }, messages };
  }
  kickPlayer(uuid) {
    const player = this.playerByUuid.get(uuid);
    if (!player) throw new Error("Player session not found");
    const idx = this.players.indexOf(player);
    if (idx !== -1) {
      this.players.splice(idx, 1);
    }
    this.removePlayerFromIndex(player);
    this.latencyStatsDirty = true;
    const backendPatchMap = /* @__PURE__ */ new Map();
    const metricsPatch = {};
    this.adjustBackendPlayerCount(player.server, -1, backendPatchMap, metricsPatch);
    this.flushLatencyStatsIfDirty(metricsPatch);
    const evt = this.addEvent("player", "warning", `Disconnected ${player.username} from proxy`);
    const messages = [
      { type: "players:delta", payload: { removed: [uuid] } }
    ];
    if (backendPatchMap.size > 0) {
      messages.push({
        type: "backends:delta",
        payload: { updated: Array.from(backendPatchMap.values()) }
      });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: "proxy:status",
        payload: { status: this.status, metrics: metricsPatch }
      });
    }
    messages.push({ type: "event:new", payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: "log:new", payload: latestLog });
    return { username: player.username, messages };
  }
  async probeDueExternalBackends(now, backendPatchMap, metricsPatch) {
    const dueNodes = this.backends.filter(
      (b) => b.isExternalProbe && now - b.lastCheckedAt >= _VelocityTelemetryEngine.EXTERNAL_BACKEND_PROBE_INTERVAL_MS
    );
    if (dueNodes.length === 0) return;
    const BATCH_SIZE = 4;
    for (let i = 0; i < dueNodes.length; i += BATCH_SIZE) {
      const batch = dueNodes.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (target) => {
          const res = await pingMinecraftServer(target.host, target.port, 2500);
          const idx = this.backends.findIndex((b) => b.id === target.id);
          if (idx === -1) return;
          const current = this.backends[idx];
          const prevEffectiveCount = current.status !== "offline" ? current.onlinePlayers : 0;
          const updated = {
            ...current,
            status: res.online ? res.latencyMs > 120 ? "degraded" : "online" : "offline",
            latencyMs: res.latencyMs,
            onlinePlayers: res.onlinePlayers,
            maxPlayers: res.maxPlayers || current.maxPlayers,
            version: res.version || current.version,
            motd: res.motd || current.motd,
            lastCheckedAt: Date.now(),
            lastError: res.error
          };
          this.replaceBackendAt(idx, updated);
          if (this.config.mode === "managed") {
            const nextEffectiveCount = updated.status !== "offline" ? updated.onlinePlayers : 0;
            this.adjustTotalOnlinePlayers(nextEffectiveCount - prevEffectiveCount, metricsPatch);
          }
          const patch = diffObjectFields(current, updated);
          if (patch) {
            const existing = backendPatchMap.get(updated.id) ?? { id: updated.id };
            backendPatchMap.set(updated.id, { ...existing, ...patch });
          }
        })
      );
    }
  }
  async tick() {
    this.tickCount++;
    const now = Date.now();
    let newEvent;
    const prevStatus = this.status;
    const prevLastProbeError = this.lastProbeError;
    if (this.status === "offline") {
      const point2 = {
        timestamp: now,
        avgMs: 0,
        p95Ms: 0,
        p99Ms: 0,
        proxyOverheadMs: 0,
        onlinePlayers: 0
      };
      this.pushLatencyHistoryPoint(point2);
      return {
        tickDelta: {
          uptimeSeconds: 0,
          latencyPoint: point2
        }
      };
    }
    const backendPatchMap = /* @__PURE__ */ new Map();
    if (this.config.mode === "external") {
      const prevMetrics = { ...this.metrics };
      const prevConfig = { ...this.config };
      let playersDelta2;
      const probe = await pingMinecraftServer(this.config.host, this.config.port);
      const probeEnd = Date.now();
      if (probe.online) {
        this.status = "online";
        this.lastProbeError = null;
        this.config.version = probe.version || this.config.version;
        this.config.motd = probe.motd || this.config.motd;
        this.config.maxPlayers = probe.maxPlayers || this.config.maxPlayers;
        const rtt = probe.latencyMs;
        if (this.externalPercentilesDirty || this.lastExternalRtt !== rtt) {
          this.lastExternalRtt = rtt;
          this.externalPercentilesDirty = false;
          const histCount = Math.min(19, this.latencyHistory.length);
          const histStart = this.latencyHistory.length - histCount;
          this.externalRttScratch.length = histCount + 1;
          for (let i = 0; i < histCount; i++) {
            this.externalRttScratch[i] = this.latencyHistory[histStart + i].avgMs;
          }
          this.externalRttScratch[histCount] = rtt;
          this.externalRttScratch.sort((a, b) => a - b);
          const len = this.externalRttScratch.length;
          this.cachedExternalPercentiles = {
            p50: this.externalRttScratch[Math.floor(len * 0.5)] ?? rtt,
            p95: this.externalRttScratch[Math.floor(len * 0.95)] ?? rtt,
            p99: this.externalRttScratch[Math.floor(len * 0.99)] ?? rtt
          };
        }
        const { p50, p95, p99 } = this.cachedExternalPercentiles;
        this.metrics = {
          ...this.metrics,
          onlinePlayers: probe.onlinePlayers,
          maxPlayers: probe.maxPlayers || this.config.maxPlayers,
          avgLatencyMs: round1(rtt),
          p50LatencyMs: round1(p50),
          p95LatencyMs: round1(p95),
          p99LatencyMs: round1(p99),
          proxyOverheadMs: round1(Math.max(0.4, rtt * 0.04)),
          activeConnections: probe.onlinePlayers,
          packetsInPerSec: probe.onlinePlayers * 42,
          packetsOutPerSec: probe.onlinePlayers * 86,
          bandwidthMbps: round1(probe.onlinePlayers * 0.24)
        };
        const shouldSyncExternalPlayers = probe.samplePlayers.length > 0 && (this.players.length === 0 || probeEnd - this.lastPlayersSyncAt >= _VelocityTelemetryEngine.PLAYER_ROSTER_SYNC_INTERVAL_MS);
        if (shouldSyncExternalPlayers) {
          this.lastPlayersSyncAt = probeEnd;
          const roundedRtt = Math.round(rtt);
          const protoStr = String(probe.protocol || "767");
          const seenUuids = /* @__PURE__ */ new Set();
          const added = [];
          const updated = [];
          const nextPlayers = [];
          let rosterOrLatencyMutated = false;
          for (let i = 0; i < probe.samplePlayers.length; i++) {
            const sp = probe.samplePlayers[i];
            const uuid = sp.id || makeUuid(sp.name);
            seenUuids.add(uuid);
            const existing = this.playerByUuid.get(uuid);
            if (!existing) {
              const created = {
                uuid,
                username: sp.name,
                server: this.config.name,
                latencyMs: roundedRtt,
                clientBrand: "External SLP Sample",
                protocolVersion: protoStr,
                connectedAt: probeEnd - i * 3e4,
                region: "external"
              };
              added.push({ ...created });
              nextPlayers.push(created);
              rosterOrLatencyMutated = true;
            } else {
              const patch = { uuid };
              let hasFieldPatch = false;
              if (existing.username !== sp.name) {
                existing.username = sp.name;
                patch.username = sp.name;
                hasFieldPatch = true;
              }
              if (existing.server !== this.config.name) {
                existing.server = this.config.name;
                patch.server = this.config.name;
                hasFieldPatch = true;
              }
              if (existing.latencyMs !== roundedRtt) {
                existing.latencyMs = roundedRtt;
                patch.latencyMs = roundedRtt;
                hasFieldPatch = true;
                this.latencyStatsDirty = true;
              }
              if (existing.protocolVersion !== protoStr) {
                existing.protocolVersion = protoStr;
                patch.protocolVersion = protoStr;
                hasFieldPatch = true;
              }
              if (hasFieldPatch) {
                updated.push(patch);
                rosterOrLatencyMutated = true;
              }
              nextPlayers.push(existing);
            }
          }
          const removed = [];
          for (const existing of this.players) {
            if (!seenUuids.has(existing.uuid)) {
              removed.push(existing.uuid);
              rosterOrLatencyMutated = true;
            }
          }
          if (rosterOrLatencyMutated) {
            this.players = nextPlayers;
            this.sortPlayersAlphabetically();
            this.rebuildPlayerIndexes();
            if (added.length > 0 || updated.length > 0 || removed.length > 0) {
              playersDelta2 = {};
              if (added.length > 0) playersDelta2.added = added;
              if (updated.length > 0) playersDelta2.updated = updated;
              if (removed.length > 0) playersDelta2.removed = removed;
            }
            this.flushLatencyStatsIfDirty();
          }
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
      await this.probeDueExternalBackends(probeEnd, backendPatchMap);
      const point2 = {
        timestamp: probeEnd,
        avgMs: this.metrics.avgLatencyMs,
        p95Ms: this.metrics.p95LatencyMs,
        p99Ms: this.metrics.p99LatencyMs,
        proxyOverheadMs: this.metrics.proxyOverheadMs,
        onlinePlayers: this.metrics.onlinePlayers
      };
      this.pushLatencyHistoryPoint(point2);
      const metricsPatch2 = diffObjectFields(prevMetrics, this.metrics);
      const configPatch = diffObjectFields(prevConfig, this.config);
      const tickDelta2 = {
        uptimeSeconds: Math.floor((probeEnd - this.startedAt) / 1e3),
        latencyPoint: point2,
        ...this.status !== prevStatus ? { status: this.status } : {},
        ...this.lastProbeError !== prevLastProbeError ? { lastProbeError: this.lastProbeError } : {},
        ...metricsPatch2 ? { metrics: metricsPatch2 } : {},
        ...backendPatchMap.size > 0 ? { backends: { updated: Array.from(backendPatchMap.values()) } } : {},
        ...playersDelta2 ? { players: playersDelta2 } : {},
        ...configPatch ? { configPatch } : {}
      };
      return { tickDelta: tickDelta2 };
    }
    this.lastProbeError = null;
    const metricsPatch = {};
    const onlineBackends = [];
    for (let i = 0; i < this.backends.length; i++) {
      const b = this.backends[i];
      if (!b.isExternalProbe) {
        const jitter = (Math.random() - 0.48) * 1.1;
        const baseTarget = b.name.includes("eu") ? 18 : b.name.includes("survival") ? 6.8 : 3.9;
        const nextLat = round1(Math.max(1.5, Math.min(48, b.latencyMs * 0.7 + (baseTarget + jitter) * 0.3)));
        const nextTps = round1(Math.min(20, Math.max(18.6, b.tps + (Math.random() - 0.48) * 0.08)));
        const nextStatus = nextLat > 80 || nextTps < 18 ? "degraded" : "online";
        const patch = { id: b.id };
        let hasPatch = false;
        if (b.latencyMs !== nextLat) {
          b.latencyMs = nextLat;
          patch.latencyMs = nextLat;
          hasPatch = true;
        }
        if (b.tps !== nextTps) {
          b.tps = nextTps;
          patch.tps = nextTps;
          hasPatch = true;
        }
        if (b.status !== nextStatus) {
          const prevOffline = b.status === "offline";
          const nextOffline = nextStatus === "offline";
          if (prevOffline !== nextOffline && b.onlinePlayers > 0) {
            this.adjustTotalOnlinePlayers(nextOffline ? -b.onlinePlayers : b.onlinePlayers, metricsPatch);
          }
          b.status = nextStatus;
          patch.status = nextStatus;
          hasPatch = true;
        }
        if (b.lastCheckedAt !== now) {
          b.lastCheckedAt = now;
          patch.lastCheckedAt = now;
          hasPatch = true;
        }
        if (hasPatch) {
          backendPatchMap.set(b.id, patch);
        }
      }
      if (b.status !== "offline") {
        onlineBackends.push(b);
      }
    }
    await this.probeDueExternalBackends(now, backendPatchMap, metricsPatch);
    let addedPlayer;
    let removedUuid;
    const updatedPlayersMap = /* @__PURE__ */ new Map();
    if (now - this.lastPlayerChurnAt >= _VelocityTelemetryEngine.PLAYER_CHURN_INTERVAL_MS && onlineBackends.length > 0) {
      this.lastPlayerChurnAt = now;
      const roll = Math.random();
      if (roll < 0.35 && this.players.length < PLAYER_NAMES.length) {
        const available = [];
        for (const n of PLAYER_NAMES) {
          if (!this.playerByLowerUsername.has(n.toLowerCase())) {
            available.push(n);
          }
        }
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
            connectedAt: now,
            region: REGIONS[Math.floor(Math.random() * REGIONS.length)]
          };
          this.insertPlayerSorted(joined);
          this.addPlayerToIndex(joined);
          this.adjustBackendPlayerCount(joined.server, 1, backendPatchMap, metricsPatch);
          this.latencyStatsDirty = true;
          addedPlayer = { ...joined };
          newEvent = this.addEvent("player", "info", `${joined.username} connected \u2192 ${backend.name}`);
        }
      } else if (roll < 0.62 && this.players.length > 10) {
        const idx = Math.floor(Math.random() * this.players.length);
        const [left] = this.players.splice(idx, 1);
        this.removePlayerFromIndex(left);
        this.adjustBackendPlayerCount(left.server, -1, backendPatchMap, metricsPatch);
        this.latencyStatsDirty = true;
        removedUuid = left.uuid;
        newEvent = this.addEvent("player", "info", `${left.username} disconnected from ${left.server}`);
      } else if (this.players.length > 0 && onlineBackends.length > 1) {
        const idx = Math.floor(Math.random() * this.players.length);
        const player = this.players[idx];
        const from = player.server;
        let dest = null;
        let seenChoices = 0;
        for (const b of onlineBackends) {
          if (b.name !== from) {
            seenChoices++;
            if (Math.random() < 1 / seenChoices) {
              dest = b;
            }
          }
        }
        if (dest) {
          this.movePlayerInIndex(player, from, dest.name);
          this.adjustBackendPlayerCount(from, -1, backendPatchMap, metricsPatch);
          this.adjustBackendPlayerCount(dest.name, 1, backendPatchMap, metricsPatch);
          updatedPlayersMap.set(player.uuid, { uuid: player.uuid, server: dest.name });
          newEvent = this.addEvent("player", "info", `${player.username} switched ${from} \u2192 ${dest.name}`);
        }
      }
    }
    if (this.players.length > 0 && now - this.lastPlayersSyncAt >= _VelocityTelemetryEngine.PLAYER_ROSTER_SYNC_INTERVAL_MS) {
      this.lastPlayersSyncAt = now;
      const len = this.players.length;
      const batchSize = Math.min(len, _VelocityTelemetryEngine.MAX_LATENCY_JITTER_BATCH);
      for (let step = 0; step < batchSize; step++) {
        const idx = (this.latencyJitterCursor + step) % len;
        const p = this.players[idx];
        const nextLat = Math.max(8, Math.min(140, Math.round(p.latencyMs + (Math.random() - 0.5) * 4)));
        if (nextLat !== p.latencyMs) {
          p.latencyMs = nextLat;
          this.latencyStatsDirty = true;
          if (!addedPlayer || addedPlayer.uuid !== p.uuid) {
            const existing = updatedPlayersMap.get(p.uuid) ?? { uuid: p.uuid };
            existing.latencyMs = nextLat;
            updatedPlayersMap.set(p.uuid, existing);
          } else {
            addedPlayer.latencyMs = nextLat;
          }
        }
      }
      this.latencyJitterCursor = (this.latencyJitterCursor + batchSize) % len;
    }
    this.flushLatencyStatsIfDirty(metricsPatch);
    const activeCount = this.metrics.onlinePlayers;
    this.setMetricField("proxyOverheadMs", round1(1.1 + Math.random() * 0.6), metricsPatch);
    this.setMetricField("packetsInPerSec", Math.round(activeCount * (54 + Math.random() * 14)), metricsPatch);
    this.setMetricField("packetsOutPerSec", Math.round(activeCount * (108 + Math.random() * 22)), metricsPatch);
    this.setMetricField("bandwidthMbps", round1(activeCount * (0.26 + Math.random() * 0.08)), metricsPatch);
    this.setMetricField(
      "cpuPercent",
      round1(Math.min(95, 6.5 + activeCount * 0.38 + Math.random() * 2.4)),
      metricsPatch
    );
    const point = {
      timestamp: now,
      avgMs: this.metrics.avgLatencyMs,
      p95Ms: this.metrics.p95LatencyMs,
      p99Ms: this.metrics.p99LatencyMs,
      proxyOverheadMs: this.metrics.proxyOverheadMs,
      onlinePlayers: activeCount
    };
    this.pushLatencyHistoryPoint(point);
    let playersDelta;
    if (addedPlayer || removedUuid || updatedPlayersMap.size > 0) {
      playersDelta = {};
      if (addedPlayer) playersDelta.added = [addedPlayer];
      if (removedUuid) playersDelta.removed = [removedUuid];
      if (updatedPlayersMap.size > 0) playersDelta.updated = Array.from(updatedPlayersMap.values());
    }
    const tickDelta = {
      uptimeSeconds: Math.floor((now - this.startedAt) / 1e3),
      latencyPoint: point,
      ...this.status !== prevStatus ? { status: this.status } : {},
      ...this.lastProbeError !== prevLastProbeError ? { lastProbeError: this.lastProbeError } : {},
      ...Object.keys(metricsPatch).length > 0 ? { metrics: metricsPatch } : {},
      ...backendPatchMap.size > 0 ? { backends: { updated: Array.from(backendPatchMap.values()) } } : {},
      ...playersDelta ? { players: playersDelta } : {}
    };
    return {
      tickDelta,
      newEvent,
      newLog: newEvent ? this.getLatestLog() : void 0
    };
  }
};

// server/telemetryScheduler.ts
var RateLimitedTelemetryScheduler = class {
  constructor(options) {
    this.timer = null;
    this.stopped = true;
    this.paused = false;
    this.inFlight = null;
    this.lastTickStartedAt = 0;
    this.tickTimestamps = [];
    this.triggerWaiters = [];
    this.pendingImmediateBypass = false;
    this.minIntervalMs = Math.max(250, options.minIntervalMs);
    this.intervalMs = Math.max(this.minIntervalMs, options.intervalMs);
    this.maxTicksPerMinute = Math.max(
      1,
      options.maxTicksPerMinute ?? Math.floor(6e4 / this.minIntervalMs)
    );
    this.onTick = options.onTick;
    this.onError = options.onError;
  }
  start(options) {
    if (!this.stopped) return;
    this.stopped = false;
    this.paused = Boolean(options?.paused);
    if (!this.paused) {
      this.scheduleNext(false);
    }
  }
  pause() {
    if (this.stopped || this.paused) return;
    this.paused = true;
    this.clearTimer();
  }
  resume(triggerImmediate = false) {
    if (this.stopped) return Promise.resolve();
    const wasPaused = this.paused;
    this.paused = false;
    if (triggerImmediate) {
      return this.triggerNow({ allowTargetSwitchBurst: true });
    }
    if (wasPaused && !this.inFlight) {
      this.scheduleNext(false);
    }
    return Promise.resolve();
  }
  isPaused() {
    return this.paused;
  }
  stop() {
    this.stopped = true;
    this.paused = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.resolveTriggerWaiters();
  }
  configure(next) {
    this.minIntervalMs = Math.max(250, next.minIntervalMs);
    this.intervalMs = Math.max(this.minIntervalMs, next.intervalMs);
    this.maxTicksPerMinute = Math.max(
      1,
      next.maxTicksPerMinute ?? Math.floor(6e4 / this.minIntervalMs)
    );
    if (!this.stopped && !this.paused && !this.inFlight) {
      this.scheduleNext(false);
    }
  }
  /**
   * Requests an out-of-band tick subject to rate limiting and serialization.
   * Works even when background polling is paused so explicit API requests can
   * probe targets on demand. When `allowTargetSwitchBurst` is true, permits a
   * faster probe (1s burst floor) after target changes or client reconnects.
   */
  triggerNow(options) {
    if (this.stopped) return Promise.resolve();
    const bypassCooldown = Boolean(options?.allowTargetSwitchBurst);
    if (bypassCooldown) {
      this.pendingImmediateBypass = true;
    }
    return new Promise((resolve) => {
      this.triggerWaiters.push(resolve);
      if (!this.inFlight) {
        this.scheduleNext(true, bypassCooldown);
      }
    });
  }
  clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
  resolveTriggerWaiters() {
    if (this.triggerWaiters.length === 0) return;
    const waiters = this.triggerWaiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }
  pruneWindow(now) {
    const cutoff = now - 6e4;
    while (this.tickTimestamps.length > 0 && this.tickTimestamps[0] <= cutoff) {
      this.tickTimestamps.shift();
    }
  }
  computeNextDelayMs(immediateRequested, allowBurst) {
    const now = Date.now();
    this.pruneWindow(now);
    const floorMs = allowBurst ? Math.min(1e3, this.minIntervalMs) : this.minIntervalMs;
    const targetGapMs = immediateRequested ? floorMs : Math.max(this.intervalMs, this.minIntervalMs);
    const elapsedSinceStart = this.lastTickStartedAt > 0 ? Math.max(0, now - this.lastTickStartedAt) : targetGapMs;
    let delayMs = Math.max(0, targetGapMs - elapsedSinceStart);
    if (this.tickTimestamps.length >= this.maxTicksPerMinute) {
      const windowWaitMs = Math.max(0, this.tickTimestamps[0] + 6e4 - now);
      delayMs = Math.max(delayMs, windowWaitMs);
    }
    return Math.max(immediateRequested ? 0 : 100, delayMs);
  }
  scheduleNext(immediateRequested, allowBurst = false) {
    if (this.stopped || this.paused && !immediateRequested || this.inFlight) return;
    this.clearTimer();
    const delayMs = this.computeNextDelayMs(immediateRequested, allowBurst);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runCycle();
    }, delayMs);
  }
  async runCycle() {
    if (this.stopped || this.inFlight) return;
    const cycleWaiters = this.triggerWaiters.splice(0);
    this.pendingImmediateBypass = false;
    const now = Date.now();
    this.lastTickStartedAt = now;
    this.pruneWindow(now);
    this.tickTimestamps.push(now);
    const execution = (async () => {
      try {
        await this.onTick();
      } catch (err) {
        this.onError?.(err);
      } finally {
        this.inFlight = null;
        for (const resolve of cycleWaiters) {
          resolve();
        }
        if (!this.stopped) {
          const hasQueuedTrigger = this.triggerWaiters.length > 0;
          const allowBurst = this.pendingImmediateBypass;
          this.pendingImmediateBypass = false;
          if (!this.paused || hasQueuedTrigger) {
            this.scheduleNext(hasQueuedTrigger, allowBurst);
          }
        } else {
          this.resolveTriggerWaiters();
        }
      }
    })();
    this.inFlight = execution;
    await execution;
  }
};

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const initialPlugins = await seedDefaultPluginsIfEmpty();
  let broadcast = () => void 0;
  const engine = new VelocityTelemetryEngine(initialPlugins, (statusPayload) => {
    broadcast({ type: "proxy:status", payload: statusPayload });
  });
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
  broadcast = (message) => {
    if (wss.clients.size === 0) return;
    let raw = null;
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        if (raw === null) raw = JSON.stringify(message);
        client.send(raw);
      }
    }
  };
  function broadcastAll(messages) {
    for (const message of messages) {
      broadcast(message);
    }
  }
  const hasActiveClients = (excluding) => {
    for (const client of wss.clients) {
      if (client !== excluding && (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING)) {
        return true;
      }
    }
    return false;
  };
  const telemetryScheduler = new RateLimitedTelemetryScheduler({
    intervalMs: engine.getProbeIntervalMs(),
    minIntervalMs: engine.getMode() === "external" ? 5e3 : 1e3,
    onTick: async () => {
      const tick = await engine.tick();
      if (wss.clients.size > 0) {
        broadcast({
          type: "telemetry:tick",
          payload: tick.tickDelta
        });
        if (tick.newEvent) {
          broadcast({ type: "event:new", payload: tick.newEvent });
        }
        if (tick.newLog) {
          broadcast({ type: "log:new", payload: tick.newLog });
        }
      }
    },
    onError: (err) => {
      console.error("Telemetry tick error:", err);
    }
  });
  telemetryScheduler.start({ paused: true });
  wss.on("connection", (ws) => {
    const wasIdle = !hasActiveClients(ws);
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    ws.on("close", () => {
      if (!hasActiveClients(ws)) {
        telemetryScheduler.pause();
      }
    });
    const initPayload = {
      type: "state:init",
      payload: engine.getState()
    };
    ws.send(JSON.stringify(initPayload));
    if (wasIdle) {
      void telemetryScheduler.resume(true);
    }
  });
  let heartbeatTimer = null;
  let heartbeatStopped = false;
  const scheduleHeartbeat = () => {
    if (heartbeatStopped) return;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = null;
      if (heartbeatStopped) return;
      for (const client of wss.clients) {
        const sock = client;
        if (sock.isAlive === false) {
          sock.terminate();
          continue;
        }
        sock.isAlive = false;
        if (sock.readyState === WebSocket.OPEN) {
          sock.ping();
        }
      }
      if (!hasActiveClients()) {
        telemetryScheduler.pause();
      }
      scheduleHeartbeat();
    }, 3e4);
  };
  scheduleHeartbeat();
  wss.on("close", () => {
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
  });
  Promise.all([
    checkVelocityVersion(engine.getCurrentVersion()),
    checkAllPluginUpdates().catch(() => initialPlugins)
  ]).then(([velStatus, updatedPlugins]) => {
    engine.setVelocityUpdate(velStatus);
    const pluginsDelta = engine.setPlugins(updatedPlugins);
    broadcast({ type: "velocityUpdate:updated", payload: velStatus });
    if (pluginsDelta) {
      broadcast({ type: "plugins:delta", payload: pluginsDelta });
    }
  }).catch(() => void 0);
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
    const { messages } = engine.performProxyAction(action);
    broadcastAll(messages);
    res.json({ ok: true, state: engine.getState() });
  });
  app.post("/api/proxy/upgrade", async (_req, res) => {
    try {
      if (engine.getMode() !== "managed") {
        res.status(400).json({ error: "Remote external proxies cannot be upgraded from this panel." });
        return;
      }
      const latest = await checkVelocityVersion(engine.getCurrentVersion());
      if (!latest.latestVersion) {
        res.status(502).json({ error: latest.error || "Could not resolve latest Velocity release from PaperMC" });
        return;
      }
      const { messages } = engine.applyVelocityUpgrade(latest.latestVersion);
      broadcastAll(messages);
      res.json({ ok: true, state: engine.getState() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Proxy upgrade failed"
      });
    }
  });
  app.post("/api/updates/check", async (_req, res) => {
    try {
      const currentVersion = engine.getCurrentVersion();
      const [velStatus, allPlugins] = await Promise.all([
        checkVelocityVersion(currentVersion),
        checkAllPluginUpdates()
      ]);
      engine.setVelocityUpdate(velStatus);
      const pluginsDelta = engine.setPlugins(allPlugins);
      const outdatedPlugins = allPlugins.filter((p) => p.updateAvailable).length;
      const summary = `${velStatus.outdated ? "Velocity update available" : "Velocity up to date"} \xB7 ${outdatedPlugins} plugin update${outdatedPlugins === 1 ? "" : "s"} available`;
      const evt = engine.addEvent(
        "proxy",
        velStatus.outdated || outdatedPlugins > 0 ? "warning" : "success",
        summary
      );
      broadcast({ type: "velocityUpdate:updated", payload: velStatus });
      if (pluginsDelta) broadcast({ type: "plugins:delta", payload: pluginsDelta });
      broadcast({ type: "event:new", payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: "log:new", payload: latestLog });
      res.json({ ok: true, velocityUpdate: velStatus, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to check updates"
      });
    }
  });
  app.put("/api/proxy/config", async (req, res) => {
    try {
      const prevState = engine.getState().config;
      const updated = await engine.updateConfig(req.body || {});
      const targetChanged = prevState.mode !== updated.mode || prevState.host !== updated.host || prevState.port !== updated.port;
      telemetryScheduler.configure({
        intervalMs: updated.probeIntervalMs,
        minIntervalMs: updated.mode === "external" ? 5e3 : 1e3
      });
      broadcast({ type: "config:updated", payload: updated });
      await telemetryScheduler.triggerNow({ allowTargetSwitchBurst: targetChanged });
      res.json({ ok: true, config: updated, state: engine.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid proxy config" });
    }
  });
  app.post("/api/backends", async (req, res) => {
    try {
      const { node, messages } = await engine.addBackendServer({
        name: String(req.body?.name || ""),
        host: String(req.body?.host || ""),
        port: Number(req.body?.port || 25565),
        maxPlayers: Number(req.body?.maxPlayers || 100),
        isExternalProbe: Boolean(req.body?.isExternalProbe)
      });
      broadcastAll(messages);
      res.status(201).json({ ok: true, node });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to add backend node" });
    }
  });
  app.post("/api/backends/:id/ping", async (req, res) => {
    try {
      const { node, messages } = await engine.pingBackendServer(req.params.id);
      broadcastAll(messages);
      res.json({ ok: true, node });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Backend node not found" });
    }
  });
  app.delete("/api/backends/:id", (req, res) => {
    try {
      const { messages } = engine.removeBackendServer(req.params.id);
      broadcastAll(messages);
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Backend node not found" });
    }
  });
  app.post("/api/players/:uuid/transfer", (req, res) => {
    try {
      const { player, messages } = engine.transferPlayer(
        req.params.uuid,
        String(req.body?.server || "")
      );
      broadcastAll(messages);
      res.json({ ok: true, player });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Transfer failed" });
    }
  });
  app.post("/api/players/:uuid/kick", (req, res) => {
    try {
      const { username, messages } = engine.kickPlayer(req.params.uuid);
      broadcastAll(messages);
      res.json({ ok: true, username });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Player not found" });
    }
  });
  app.post("/api/console/command", async (req, res) => {
    try {
      const command = String(req.body?.command || "");
      const result = await engine.executeCommand(command);
      broadcastAll(result.incrementalMessages);
      res.json({ ok: true, logs: result.outputLogs });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Command execution failed"
      });
    }
  });
  app.post("/api/console/clear", (_req, res) => {
    const initialLog = engine.clearLogs();
    broadcast({ type: "logs:cleared", payload: { initialLog } });
    res.json({ ok: true });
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
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        "plugin",
        "success",
        `Installed ${plugin.name} v${plugin.installedVersion} from Hangar (${plugin.fileName})`
      );
      if (pluginsDelta) broadcast({ type: "plugins:delta", payload: pluginsDelta });
      broadcast({ type: "event:new", payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: "log:new", payload: latestLog });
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
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        "plugin",
        "info",
        `${enabled ? "Enabled" : "Disabled"} plugin ${plugin.name} (${plugin.fileName}${enabled ? "" : ".disabled"})`
      );
      if (pluginsDelta) broadcast({ type: "plugins:delta", payload: pluginsDelta });
      broadcast({ type: "event:new", payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: "log:new", payload: latestLog });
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
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        "plugin",
        "success",
        `Updated ${plugin.name} to v${plugin.installedVersion} from Hangar`
      );
      if (pluginsDelta) broadcast({ type: "plugins:delta", payload: pluginsDelta });
      broadcast({ type: "event:new", payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: "log:new", payload: latestLog });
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
      const pluginsDelta = engine.setPlugins(allPlugins);
      const outdated = allPlugins.filter((p) => p.updateAvailable).length;
      const evt = engine.addEvent(
        "plugin",
        outdated > 0 ? "warning" : "info",
        `Checked Hangar for updates across ${allPlugins.length} plugins (${outdated} update${outdated === 1 ? "" : "s"} available)`
      );
      if (pluginsDelta) broadcast({ type: "plugins:delta", payload: pluginsDelta });
      broadcast({ type: "event:new", payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: "log:new", payload: latestLog });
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
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent("plugin", "warning", `Uninstalled plugin ${req.params.slug}`);
      if (pluginsDelta) broadcast({ type: "plugins:delta", payload: pluginsDelta });
      broadcast({ type: "event:new", payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: "log:new", payload: latestLog });
      res.json({ ok: true, plugins: allPlugins });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : "Plugin not found"
      });
    }
  });
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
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
    console.log(`VelocityManager server listening on http://0.0.0.0:${PORT}`);
  });
  const shutdown = () => {
    telemetryScheduler.stop();
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
    engine.dispose();
    for (const client of wss.clients) {
      client.close(1001, "Server shutting down");
    }
    wss.close();
    const forceTimer = setTimeout(() => process.exit(0), 3e3);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
bootstrap().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
