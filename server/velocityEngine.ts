import crypto from 'node:crypto';
import type {
  BackendServer,
  ConnectedPlayer,
  ConsoleLogEntry,
  ConsoleLogLevel,
  InstalledPlugin,
  LatencyPoint,
  PlayersDelta,
  PluginsDelta,
  ProxyConfig,
  ProxyMetrics,
  ProxyStatus,
  ServerEvent,
  TelemetryTickDelta,
  VelocityDashboardState,
  VelocityUpdateStatus,
  WsServerMessage,
} from '../src/types/velocity.ts';
import { pingMinecraftServer, validateTargetHost } from './mcPing.ts';

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function makeFallbackId(name: string): string {
  const hash = crypto.createHash('md5').update(name).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

function diffObjectFields<T extends object>(prev: T, next: T): Partial<T> | undefined {
  const patch: Partial<T> = {};
  let changed = false;
  for (const key of Object.keys(next) as Array<keyof T>) {
    if (prev[key] !== next[key]) {
      patch[key] = next[key];
      changed = true;
    }
  }
  return changed ? patch : undefined;
}

function diffPlugins(prev: InstalledPlugin[], next: InstalledPlugin[]): PluginsDelta | undefined {
  const prevMap = new Map(prev.map((p) => [p.slug.toLowerCase(), p]));
  const nextMap = new Map(next.map((p) => [p.slug.toLowerCase(), p]));

  const upserted: InstalledPlugin[] = [];
  const removed: string[] = [];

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
    return undefined;
  }

  const delta: PluginsDelta = {};
  if (upserted.length > 0) delta.upserted = upserted;
  if (removed.length > 0) delta.removed = removed;
  return delta;
}

export class VelocityTelemetryEngine {
  private config: ProxyConfig = {
    name: process.env.VELOCITY_PROXY_NAME?.trim() || 'velocity-proxy',
    host: process.env.VELOCITY_PROXY_HOST?.trim() || '127.0.0.1',
    port: Number(process.env.VELOCITY_PROXY_PORT) || 25577,
    motd: '',
    version: '',
    maxPlayers: 0,
    probeIntervalMs: 5000,
  };

  private status: ProxyStatus = 'pending';
  private onlineSince: number | null = null;
  private lastProbeAt: number | null = null;
  private lastProbeError: string | null = null;
  private plugins: InstalledPlugin[] = [];
  private events: ServerEvent[] = [];
  private logs: ConsoleLogEntry[] = [];
  private latencyHistory: LatencyPoint[] = [];
  private velocityUpdate: VelocityUpdateStatus = {
    currentVersion: '',
    latestVersion: null,
    latestBranchVersion: null,
    outdated: false,
    checkedAt: null,
    error: null,
  };

  private backends: BackendServer[] = [];
  private backendById = new Map<string, BackendServer>();
  private backendByName = new Map<string, BackendServer>();

  private players: ConnectedPlayer[] = [];
  private playersByServer = new Map<string, Map<string, ConnectedPlayer>>();
  private playerByUuid = new Map<string, ConnectedPlayer>();

  private rttScratch: number[] = [];
  private lastRtt: number | null = null;
  private cachedPercentiles = { p50: 0, p95: 0, p99: 0 };
  private percentilesDirty = true;

  private metrics: ProxyMetrics = {
    onlinePlayers: 0,
    maxPlayers: 0,
    avgLatencyMs: 0,
    p50LatencyMs: 0,
    p95LatencyMs: 0,
    p99LatencyMs: 0,
    protocol: 0,
  };

  private lastPlayersSyncAt = 0;

  private static readonly MIN_PROXY_PROBE_INTERVAL_MS = 5_000;
  private static readonly MAX_PROXY_PROBE_INTERVAL_MS = 30_000;
  private static readonly BACKEND_PROBE_INTERVAL_MS = 10_000;
  private static readonly PLAYER_ROSTER_SYNC_INTERVAL_MS = 10_000;

  constructor(initialPlugins: InstalledPlugin[] = []) {
    this.plugins = initialPlugins;
  }

  public dispose(): void {
    // Reserved for future cleanup hooks
  }

  private sortPlayersAlphabetically(): void {
    this.players.sort((a, b) =>
      a.username.localeCompare(b.username, undefined, { sensitivity: 'base' })
    );
  }

  private replaceBackendAt(idx: number, updated: BackendServer): void {
    const prev = this.backends[idx];
    if (prev && prev.name !== updated.name) {
      this.backendByName.delete(prev.name);
    }
    this.backends[idx] = updated;
    this.backendById.set(updated.id, updated);
    this.backendByName.set(updated.name, updated);
  }

  private rebuildPlayerIndexes(): void {
    this.playersByServer.clear();
    this.playerByUuid.clear();
    for (const player of this.players) {
      this.playerByUuid.set(player.uuid, player);
      let bucket = this.playersByServer.get(player.server);
      if (!bucket) {
        bucket = new Map<string, ConnectedPlayer>();
        this.playersByServer.set(player.server, bucket);
      }
      bucket.set(player.uuid, player);
    }
  }

  private pushLatencyHistoryPoint(point: LatencyPoint): void {
    const evicted = this.latencyHistory.length >= 60 ? this.latencyHistory.shift() : undefined;
    this.latencyHistory.push(point);
    if (!evicted || evicted.avgMs !== point.avgMs) {
      this.percentilesDirty = true;
    }
  }

  public addLog(level: ConsoleLogLevel, source: string, message: string): ConsoleLogEntry {
    const entry: ConsoleLogEntry = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      level,
      source,
      message,
    };
    this.logs = [...this.logs, entry].slice(-250);
    return entry;
  }

  public clearLogs(): ConsoleLogEntry {
    this.logs = [];
    return this.addLog('INFO', 'Console', 'Console log buffer cleared');
  }

  public addEvent(
    category: ServerEvent['category'],
    severity: ServerEvent['severity'],
    message: string
  ): ServerEvent {
    const event: ServerEvent = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      category,
      severity,
      message,
    };
    this.events = [event, ...this.events].slice(0, 40);

    const logLevel: ConsoleLogLevel =
      severity === 'error' ? 'ERROR' : severity === 'warning' ? 'WARN' : 'INFO';
    const sourceMap: Record<ServerEvent['category'], string> = {
      proxy: 'VelocityProbe',
      player: 'RosterSync',
      node: 'HealthProbe',
      plugin: 'PluginManager',
    };
    this.addLog(logLevel, sourceMap[category], message);

    return event;
  }

  public setPlugins(plugins: InstalledPlugin[]): PluginsDelta | undefined {
    const delta = diffPlugins(this.plugins, plugins);
    this.plugins = plugins;
    return delta;
  }

  public setVelocityUpdate(status: VelocityUpdateStatus): void {
    this.velocityUpdate = status;
  }

  public getLatestLog(): ConsoleLogEntry | undefined {
    return this.logs.at(-1);
  }

  public getCurrentVersion(): string {
    return this.config.version;
  }

  public getProbeIntervalMs(): number {
    return this.config.probeIntervalMs;
  }

  public getUptimeSeconds(now = Date.now()): number {
    if (this.status !== 'online' || this.onlineSince === null) return 0;
    return Math.max(0, Math.floor((now - this.onlineSince) / 1000));
  }

  public getState(): VelocityDashboardState {
    return {
      config: { ...this.config },
      status: this.status,
      onlineSince: this.onlineSince,
      uptimeSeconds: this.getUptimeSeconds(),
      lastProbeAt: this.lastProbeAt,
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
        currentVersion: this.config.version,
      },
    };
  }

  public setMonitoringPaused(paused: boolean): {
    paused: boolean;
    messages: WsServerMessage[];
  } {
    const nextStatus: ProxyStatus = paused ? 'paused' : 'pending';
    const removedUuids = paused && this.players.length > 0 ? this.players.map((p) => p.uuid) : [];

    this.status = nextStatus;
    if (paused) {
      this.onlineSince = null;
      this.players = [];
      this.rebuildPlayerIndexes();
    }

    const evt = this.addEvent(
      'proxy',
      paused ? 'warning' : 'info',
      paused
        ? `Paused TCP SLP monitoring for ${this.config.host}:${this.config.port}`
        : `Resumed TCP SLP monitoring for ${this.config.host}:${this.config.port}`
    );

    const messages: WsServerMessage[] = [
      {
        type: 'proxy:status',
        payload: {
          status: this.status,
          onlineSince: this.onlineSince,
          uptimeSeconds: this.getUptimeSeconds(),
        },
      },
    ];
    if (removedUuids.length > 0) {
      messages.push({ type: 'players:delta', payload: { removed: removedUuids } });
    }
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { paused, messages };
  }

  public async updateConfig(patch: Partial<ProxyConfig>): Promise<{
    config: ProxyConfig;
    targetChanged: boolean;
    messages: WsServerMessage[];
  }> {
    const nextPort = patch.port !== undefined ? Number(patch.port) : this.config.port;
    const nextHost = patch.host !== undefined ? String(patch.host).trim() : this.config.host;
    const requestedInterval =
      patch.probeIntervalMs !== undefined
        ? Number(patch.probeIntervalMs)
        : this.config.probeIntervalMs;
    const nextInterval = Math.min(
      Math.max(
        Number.isFinite(requestedInterval)
          ? requestedInterval
          : VelocityTelemetryEngine.MIN_PROXY_PROBE_INTERVAL_MS,
        VelocityTelemetryEngine.MIN_PROXY_PROBE_INTERVAL_MS
      ),
      VelocityTelemetryEngine.MAX_PROXY_PROBE_INTERVAL_MS
    );

    await validateTargetHost(nextHost, nextPort);

    const targetChanged = nextHost !== this.config.host || nextPort !== this.config.port;
    const removedUuids = targetChanged && this.players.length > 0 ? this.players.map((p) => p.uuid) : [];

    this.config = {
      ...this.config,
      name: patch.name ? String(patch.name).trim().slice(0, 64) : this.config.name,
      host: nextHost,
      port: nextPort,
      probeIntervalMs: nextInterval,
      ...(targetChanged
        ? {
            version: '',
            motd: '',
            maxPlayers: 0,
          }
        : {}),
    };

    const messages: WsServerMessage[] = [{ type: 'config:updated', payload: { ...this.config } }];

    if (targetChanged) {
      this.status = 'pending';
      this.onlineSince = null;
      this.lastProbeAt = null;
      this.lastProbeError = null;
      this.latencyHistory = [];
      this.players = [];
      this.rebuildPlayerIndexes();
      this.lastRtt = null;
      this.percentilesDirty = true;
      this.cachedPercentiles = { p50: 0, p95: 0, p99: 0 };
      this.metrics = {
        onlinePlayers: 0,
        maxPlayers: 0,
        avgLatencyMs: 0,
        p50LatencyMs: 0,
        p95LatencyMs: 0,
        p99LatencyMs: 0,
        protocol: 0,
      };
      messages.push({
        type: 'state:init',
        payload: this.getState(),
      });
      if (removedUuids.length > 0) {
        messages.push({ type: 'players:delta', payload: { removed: removedUuids } });
      }
    }

    const evt = this.addEvent(
      'proxy',
      'info',
      `Configured live TCP SLP target ${this.config.host}:${this.config.port} (${nextInterval}ms interval)`
    );
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { config: { ...this.config }, targetChanged, messages };
  }

  public async addBackendServer(input: {
    name: string;
    host: string;
    port: number;
    maxPlayers?: number;
  }): Promise<{ node: BackendServer; messages: WsServerMessage[] }> {
    const cleanName = input.name.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 32);
    if (!cleanName) throw new Error('Backend server name is required');
    if (this.backendByName.has(cleanName)) {
      throw new Error(`Backend node "${cleanName}" already exists`);
    }

    const port = Number(input.port);
    await validateTargetHost(input.host, port);

    const probe = await pingMinecraftServer(input.host.trim(), port);
    const node: BackendServer = {
      id: cleanName,
      name: cleanName,
      host: input.host.trim(),
      port,
      status: probe.online ? (probe.latencyMs > 120 ? 'degraded' : 'online') : 'offline',
      onlinePlayers: probe.onlinePlayers,
      maxPlayers: probe.maxPlayers || Math.min(Math.max(Number(input.maxPlayers || 0), 0), 10000),
      latencyMs: probe.latencyMs,
      protocol: probe.protocol,
      version: probe.online ? probe.version : 'Unreachable',
      motd: probe.motd || '',
      lastCheckedAt: Date.now(),
      lastError: probe.error,
    };

    this.backends.push(node);
    this.backendById.set(node.id, node);
    this.backendByName.set(node.name, node);

    const evt = this.addEvent(
      'node',
      probe.online ? 'success' : 'warning',
      probe.online
        ? `Registered backend node ${node.name} (${node.host}:${node.port}) · ${node.latencyMs}ms`
        : `Registered backend node ${node.name} (${node.host}:${node.port}) · currently offline`
    );

    const messages: WsServerMessage[] = [
      { type: 'backends:delta', payload: { added: [{ ...node }] } },
      { type: 'event:new', payload: evt },
    ];
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { node: { ...node }, messages };
  }

  public removeBackendServer(id: string): { messages: WsServerMessage[] } {
    const target = this.backendById.get(id);
    if (!target) throw new Error('Backend node not found');

    this.backends = this.backends.filter((b) => b.id !== id);
    this.backendById.delete(target.id);
    this.backendByName.delete(target.name);

    const evt = this.addEvent('node', 'warning', `Removed backend node ${target.name} from monitoring`);
    const messages: WsServerMessage[] = [
      { type: 'backends:delta', payload: { removed: [id] } },
      { type: 'event:new', payload: evt },
    ];
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { messages };
  }

  public async pingBackendServer(id: string): Promise<{
    node: BackendServer;
    messages: WsServerMessage[];
  }> {
    const idx = this.backends.findIndex((b) => b.id === id);
    if (idx === -1) throw new Error('Backend node not found');
    const node = this.backends[idx];

    const res = await pingMinecraftServer(node.host, node.port);
    const updated: BackendServer = {
      ...node,
      status: res.online ? (res.latencyMs > 120 ? 'degraded' : 'online') : 'offline',
      latencyMs: res.latencyMs,
      onlinePlayers: res.onlinePlayers,
      maxPlayers: res.maxPlayers || node.maxPlayers,
      protocol: res.protocol || node.protocol,
      version: res.online ? res.version : node.version,
      motd: res.motd || node.motd,
      lastCheckedAt: Date.now(),
      lastError: res.error,
    };
    this.replaceBackendAt(idx, updated);

    const evt = this.addEvent(
      'node',
      res.online ? 'info' : 'error',
      res.online
        ? `Probed ${node.name} (${node.host}:${node.port}): ${res.latencyMs}ms · ${res.onlinePlayers} online`
        : `Probe failed for ${node.name}: ${res.error || 'Unreachable'}`
    );

    const patch = diffObjectFields(node, updated);
    const messages: WsServerMessage[] = [];
    if (patch) {
      messages.push({ type: 'backends:delta', payload: { updated: [{ id: updated.id, ...patch }] } });
    }
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { node: { ...updated }, messages };
  }

  private async probeDueBackends(
    now: number,
    backendPatchMap: Map<string, Partial<BackendServer> & { id: string }>
  ): Promise<void> {
    const dueNodes = this.backends.filter(
      (b) => now - b.lastCheckedAt >= VelocityTelemetryEngine.BACKEND_PROBE_INTERVAL_MS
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
          const updated: BackendServer = {
            ...current,
            status: res.online ? (res.latencyMs > 120 ? 'degraded' : 'online') : 'offline',
            latencyMs: res.latencyMs,
            onlinePlayers: res.onlinePlayers,
            maxPlayers: res.maxPlayers || current.maxPlayers,
            protocol: res.protocol || current.protocol,
            version: res.online ? res.version : current.version,
            motd: res.motd || current.motd,
            lastCheckedAt: Date.now(),
            lastError: res.error,
          };
          this.replaceBackendAt(idx, updated);
          const patch = diffObjectFields(current, updated);
          if (patch) {
            const existing = backendPatchMap.get(updated.id) ?? { id: updated.id };
            backendPatchMap.set(updated.id, { ...existing, ...patch });
          }
        })
      );
    }
  }

  public async tick(options?: { force?: boolean }): Promise<{
    tickDelta: TelemetryTickDelta;
    newEvent?: ServerEvent;
    newLog?: ConsoleLogEntry;
  }> {
    const now = Date.now();
    if (this.status === 'paused' && !options?.force) {
      return {
        tickDelta: {
          uptimeSeconds: 0,
        },
      };
    }

    const prevStatus = this.status;
    const prevOnlineSince = this.onlineSince;
    const prevLastProbeAt = this.lastProbeAt;
    const prevLastProbeError = this.lastProbeError;
    const prevMetrics = { ...this.metrics };
    const prevConfig = { ...this.config };

    const backendPatchMap = new Map<string, Partial<BackendServer> & { id: string }>();
    let playersDelta: PlayersDelta | undefined;
    let latencyPoint: LatencyPoint | undefined;

    const probe = await pingMinecraftServer(this.config.host, this.config.port);
    const probeEnd = Date.now();
    this.lastProbeAt = probeEnd;

    if (probe.online) {
      this.status = 'online';
      this.onlineSince = this.onlineSince ?? probeEnd;
      this.lastProbeError = null;
      this.config.version = probe.version || '';
      this.config.motd = probe.motd || '';
      this.config.maxPlayers = probe.maxPlayers || 0;

      const rtt = probe.latencyMs;
      if (this.percentilesDirty || this.lastRtt !== rtt) {
        this.lastRtt = rtt;
        this.percentilesDirty = false;
        const histCount = Math.min(19, this.latencyHistory.length);
        const histStart = this.latencyHistory.length - histCount;
        this.rttScratch.length = histCount + 1;
        for (let i = 0; i < histCount; i++) {
          this.rttScratch[i] = this.latencyHistory[histStart + i].avgMs;
        }
        this.rttScratch[histCount] = rtt;
        this.rttScratch.sort((a, b) => a - b);
        const len = this.rttScratch.length;
        this.cachedPercentiles = {
          p50: this.rttScratch[Math.floor(len * 0.5)] ?? rtt,
          p95: this.rttScratch[Math.floor(len * 0.95)] ?? rtt,
          p99: this.rttScratch[Math.floor(len * 0.99)] ?? rtt,
        };
      }
      const { p50, p95, p99 } = this.cachedPercentiles;

      this.metrics = {
        onlinePlayers: probe.onlinePlayers,
        maxPlayers: probe.maxPlayers,
        avgLatencyMs: round1(rtt),
        p50LatencyMs: round1(p50),
        p95LatencyMs: round1(p95),
        p99LatencyMs: round1(p99),
        protocol: probe.protocol,
      };

      latencyPoint = {
        timestamp: probeEnd,
        avgMs: this.metrics.avgLatencyMs,
        p95Ms: this.metrics.p95LatencyMs,
        p99Ms: this.metrics.p99LatencyMs,
        onlinePlayers: this.metrics.onlinePlayers,
      };
      this.pushLatencyHistoryPoint(latencyPoint);

      const shouldSyncPlayers =
        this.players.length !== probe.samplePlayers.length ||
        probeEnd - this.lastPlayersSyncAt >= VelocityTelemetryEngine.PLAYER_ROSTER_SYNC_INTERVAL_MS;

      if (shouldSyncPlayers) {
        this.lastPlayersSyncAt = probeEnd;
        const roundedRtt = Math.round(rtt);
        const protoStr = probe.protocol ? String(probe.protocol) : '—';
        const seenUuids = new Set<string>();
        const added: ConnectedPlayer[] = [];
        const updated: Array<Partial<ConnectedPlayer> & { uuid: string }> = [];
        const nextPlayers: ConnectedPlayer[] = [];
        let rosterMutated = false;

        for (let i = 0; i < probe.samplePlayers.length; i++) {
          const sp = probe.samplePlayers[i];
          const uuid = sp.id || makeFallbackId(sp.name);
          seenUuids.add(uuid);
          const existing = this.playerByUuid.get(uuid);
          if (!existing) {
            const created: ConnectedPlayer = {
              uuid,
              username: sp.name,
              server: this.config.name,
              latencyMs: roundedRtt,
              protocolVersion: protoStr,
              firstSeenAt: probeEnd,
            };
            added.push({ ...created });
            nextPlayers.push(created);
            rosterMutated = true;
          } else {
            const patch: Partial<ConnectedPlayer> & { uuid: string } = { uuid };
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
            }
            if (existing.protocolVersion !== protoStr) {
              existing.protocolVersion = protoStr;
              patch.protocolVersion = protoStr;
              hasFieldPatch = true;
            }
            if (hasFieldPatch) {
              updated.push(patch);
              rosterMutated = true;
            }
            nextPlayers.push(existing);
          }
        }

        const removed: string[] = [];
        for (const existing of this.players) {
          if (!seenUuids.has(existing.uuid)) {
            removed.push(existing.uuid);
            rosterMutated = true;
          }
        }

        if (rosterMutated) {
          this.players = nextPlayers;
          this.sortPlayersAlphabetically();
          this.rebuildPlayerIndexes();
          if (added.length > 0 || updated.length > 0 || removed.length > 0) {
            playersDelta = {};
            if (added.length > 0) playersDelta.added = added;
            if (updated.length > 0) playersDelta.updated = updated;
            if (removed.length > 0) playersDelta.removed = removed;
          }
        }
      }
    } else {
      this.status = 'unreachable';
      this.onlineSince = null;
      this.lastProbeError = probe.error || 'Target server unreachable';
      this.metrics = {
        onlinePlayers: 0,
        maxPlayers: this.config.maxPlayers,
        avgLatencyMs: 0,
        p50LatencyMs: 0,
        p95LatencyMs: 0,
        p99LatencyMs: 0,
        protocol: 0,
      };
      if (this.players.length > 0) {
        playersDelta = { removed: this.players.map((p) => p.uuid) };
        this.players = [];
        this.rebuildPlayerIndexes();
      }
    }

    await this.probeDueBackends(probeEnd, backendPatchMap);

    const metricsPatch = diffObjectFields(prevMetrics, this.metrics);
    const configPatch = diffObjectFields(prevConfig, this.config);

    const tickDelta: TelemetryTickDelta = {
      uptimeSeconds: this.getUptimeSeconds(probeEnd),
      ...(latencyPoint ? { latencyPoint } : {}),
      ...(this.status !== prevStatus ? { status: this.status } : {}),
      ...(this.onlineSince !== prevOnlineSince ? { onlineSince: this.onlineSince } : {}),
      ...(this.lastProbeAt !== prevLastProbeAt ? { lastProbeAt: this.lastProbeAt } : {}),
      ...(this.lastProbeError !== prevLastProbeError ? { lastProbeError: this.lastProbeError } : {}),
      ...(metricsPatch ? { metrics: metricsPatch } : {}),
      ...(backendPatchMap.size > 0
        ? { backends: { updated: Array.from(backendPatchMap.values()) } }
        : {}),
      ...(playersDelta ? { players: playersDelta } : {}),
      ...(configPatch ? { configPatch } : {}),
    };

    return { tickDelta };
  }

  public async executeCommand(rawInput: string): Promise<{
    outputLogs: ConsoleLogEntry[];
    clearRequested?: boolean;
    clearInitialLog?: ConsoleLogEntry;
    incrementalMessages: WsServerMessage[];
  }> {
    const trimmed = rawInput.trim().slice(0, 240);
    if (!trimmed) {
      throw new Error('Command cannot be empty');
    }

    const normalized = trimmed.startsWith('/') ? trimmed.slice(1).trim() : trimmed;
    const parts = normalized.split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const outputLogs: ConsoleLogEntry[] = [];
    const incrementalMessages: WsServerMessage[] = [];
    const latestEventIdBefore = this.events[0]?.id;

    const emit = (level: ConsoleLogLevel, source: string, message: string) => {
      const entry = this.addLog(level, source, message);
      outputLogs.push(entry);
    };

    emit('CMD', 'Console', `> ${normalized}`);

    if (cmd === 'clear' || cmd === 'cls') {
      const initialLog = this.clearLogs();
      return {
        outputLogs: [...this.logs],
        clearRequested: true,
        clearInitialLog: initialLog,
        incrementalMessages: [{ type: 'logs:cleared', payload: { initialLog } }],
      };
    }

    const collectNewEventsAndLogs = (extraMessages: WsServerMessage[]) => {
      const newEvents: ServerEvent[] = [];
      for (const evt of this.events) {
        if (evt.id === latestEventIdBefore) break;
        newEvents.push(evt);
      }
      for (let i = newEvents.length - 1; i >= 0; i--) {
        incrementalMessages.push({ type: 'event:new', payload: newEvents[i] });
      }
      for (const entry of outputLogs) {
        incrementalMessages.push({ type: 'log:new', payload: entry });
      }
      const extraLog = this.getLatestLog();
      if (extraLog && !outputLogs.some((l) => l.id === extraLog.id)) {
        incrementalMessages.push({ type: 'log:new', payload: extraLog });
      }
      incrementalMessages.push(...extraMessages);
    };

    if (cmd === 'help' || cmd === '?') {
      emit('INFO', 'VelocityProbe', 'Available console commands:');
      emit('INFO', 'VelocityProbe', '  glist               Show live online player counts and SLP sample roster');
      emit('INFO', 'VelocityProbe', '  ping [node]         Run an immediate TCP SLP probe against proxy or backend node(s)');
      emit('INFO', 'VelocityProbe', '  velocity info       Display probed proxy version, status, uptime, and RTT');
      emit('INFO', 'VelocityProbe', '  velocity plugins    List installed Hangar plugins in data/plugins/');
      emit('INFO', 'VelocityProbe', '  clear               Clear console log output');
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'glist' || cmd === 'list') {
      emit(
        'INFO',
        'VelocityProbe',
        `Proxy ${this.config.name} (${this.config.host}:${this.config.port}): ${this.metrics.onlinePlayers} / ${this.config.maxPlayers} online`
      );
      if (this.players.length > 0) {
        emit(
          'INFO',
          'VelocityProbe',
          `SLP sample (${this.players.length}): ${this.players.map((p) => p.username).join(', ')}`
        );
      } else {
        emit('INFO', 'VelocityProbe', 'No sampled player usernames reported in SLP response.');
      }
      for (const b of this.backends) {
        emit(
          b.status === 'offline' ? 'WARN' : 'INFO',
          'HealthProbe',
          `[${b.name}] (${b.onlinePlayers}/${b.maxPlayers}) · ${b.status}`
        );
      }
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'ping') {
      const target = args[0];
      if (!target && this.backends.length === 0) {
        const tick = await this.tick({ force: true });
        emit(
          this.status === 'online' ? 'INFO' : 'ERROR',
          'HealthProbe',
          this.status === 'online'
            ? `${this.config.name} (${this.config.host}:${this.config.port}) -> ${this.metrics.avgLatencyMs.toFixed(1)} ms · ${this.metrics.onlinePlayers} online`
            : `${this.config.name} (${this.config.host}:${this.config.port}) -> UNREACHABLE (${this.lastProbeError || 'timeout'})`
        );
        collectNewEventsAndLogs([{ type: 'telemetry:tick', payload: tick.tickDelta }]);
        return { outputLogs, incrementalMessages };
      }

      const nodes = target
        ? this.backends.filter((b) => b.name.toLowerCase() === target.toLowerCase())
        : this.backends;
      if (nodes.length === 0) {
        emit('ERROR', 'HealthProbe', `No backend node found matching "${target}"`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }

      const results = await Promise.all(nodes.map((n) => this.pingBackendServer(n.id)));
      const updatedBackends: Array<Partial<BackendServer> & { id: string }> = [];
      for (const { node: res, messages } of results) {
        emit(
          res.status === 'offline' ? 'ERROR' : 'INFO',
          'HealthProbe',
          res.status === 'offline'
            ? `${res.name} (${res.host}:${res.port}) -> OFFLINE (${res.lastError || 'unreachable'})`
            : `${res.name} (${res.host}:${res.port}) -> ${res.latencyMs.toFixed(1)} ms · ${res.onlinePlayers} online`
        );
        for (const msg of messages) {
          if (msg.type === 'backends:delta' && msg.payload.updated) {
            updatedBackends.push(...msg.payload.updated);
          }
        }
      }
      const extra: WsServerMessage[] = [];
      if (updatedBackends.length > 0) {
        extra.push({ type: 'backends:delta', payload: { updated: updatedBackends } });
      }
      collectNewEventsAndLogs(extra);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'plugins' || (cmd === 'velocity' && args[0]?.toLowerCase() === 'plugins')) {
      if (this.plugins.length === 0) {
        emit('INFO', 'PluginManager', 'No plugins are currently installed.');
      } else {
        const list = this.plugins
          .map((p) => `${p.name} v${p.installedVersion} (${p.enabled ? 'enabled' : 'disabled'})`)
          .join(', ');
        emit('INFO', 'PluginManager', `Plugins (${this.plugins.length}): ${list}`);
      }
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'version' || (cmd === 'velocity' && (!args[0] || args[0].toLowerCase() === 'info'))) {
      const upSec = this.getUptimeSeconds();
      emit(
        'INFO',
        'VelocityProbe',
        `${this.config.version || 'Version unknown until probed'} · Status: ${this.status}`
      );
      emit(
        'INFO',
        'VelocityProbe',
        `Target: ${this.config.host}:${this.config.port} · Online Uptime: ${upSec}s · Protocol: ${this.metrics.protocol || '—'} · RTT: ${this.metrics.avgLatencyMs.toFixed(1)}ms`
      );
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    emit('WARN', 'VelocityProbe', `Unknown command "${cmd}". Type "help" for a list of commands.`);
    collectNewEventsAndLogs([]);
    return { outputLogs, incrementalMessages };
  }
}
