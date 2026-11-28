import crypto from 'node:crypto';
import type {
  BackendServer,
  BackendsDelta,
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
  ProxyStatusPayload,
  ServerEvent,
  TelemetryMode,
  TelemetryTickDelta,
  VelocityDashboardState,
  VelocityUpdateStatus,
  WsServerMessage,
} from '../src/types/velocity.ts';
import { pingMinecraftServer, validateTargetHost } from './mcPing.ts';

const PLAYER_NAMES = [
  'KaelenCraft',
  'Mirella_V',
  'VoxelArchitect',
  'RedstoneNiko',
  'SableFox',
  'Astrid_MC',
  'CobaltMiner',
  'EnderVesper',
  'NetherRowan',
  'LumenBuild',
  'TerraForge',
  'ZephyrByte',
  'CinderPeak',
  'QuartzDrifter',
  'SolsticePvP',
  'BorealScout',
  'ObsidianWren',
  'GaleRunner',
  'PrismarineDev',
  'EchoCrafter',
  'FlintAndSteel',
  'BasaltKnight',
  'CopperSpark',
  'AmethystKai',
];

const CLIENT_BRANDS = ['Fabric 1.21.4', 'Vanilla 1.21.4', 'OptiFine 1.21.3', 'NeoForge 1.21.4', 'Lunar 1.21.4'];
const REGIONS = ['us-east', 'us-west', 'eu-central', 'eu-west', 'ap-southeast'];

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function makeUuid(seed: string): string {
  const hash = crypto.createHash('md5').update(seed).digest('hex');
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
    name: 'velocity-edge-01',
    mode: 'managed',
    host: '0.0.0.0',
    port: 25577,
    motd: 'Velocity Network Edge · PaperMC 1.21.4 Cluster',
    version: 'Velocity 3.4.0-SNAPSHOT (b462)',
    maxPlayers: 500,
    probeIntervalMs: 1500,
  };

  private status: ProxyStatus = 'online';
  private startedAt: number = Date.now() - 1000 * 60 * 60 * 14 - 1000 * 60 * 23;
  private lastProbeError: string | null = null;
  private plugins: InstalledPlugin[] = [];
  private events: ServerEvent[] = [];
  private logs: ConsoleLogEntry[] = [];
  private latencyHistory: LatencyPoint[] = [];
  private velocityUpdate: VelocityUpdateStatus = {
    currentVersion: 'Velocity 3.4.0-SNAPSHOT (b462)',
    latestVersion: null,
    latestBranchVersion: null,
    outdated: false,
    checkedAt: null,
    error: null,
  };

  private backends: BackendServer[] = [
    {
      id: 'lobby-01',
      name: 'lobby-01',
      host: '10.0.12.10',
      port: 25566,
      status: 'online',
      onlinePlayers: 14,
      maxPlayers: 120,
      latencyMs: 3.4,
      tps: 20.0,
      version: 'Paper 1.21.4-184',
      motd: 'Hub Lobby Node 01',
      isExternalProbe: false,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'survival-smp',
      name: 'survival-smp',
      host: '10.0.12.21',
      port: 25567,
      status: 'online',
      onlinePlayers: 26,
      maxPlayers: 180,
      latencyMs: 6.8,
      tps: 19.9,
      version: 'Paper 1.21.4-184',
      motd: 'Survival SMP Realm',
      isExternalProbe: false,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'skyblock-eu',
      name: 'skyblock-eu',
      host: '10.0.14.15',
      port: 25568,
      status: 'online',
      onlinePlayers: 18,
      maxPlayers: 150,
      latencyMs: 18.2,
      tps: 19.8,
      version: 'Folia 1.21.4-12',
      motd: 'EU Skyblock Islands',
      isExternalProbe: false,
      lastCheckedAt: Date.now(),
    },
    {
      id: 'creative-hub',
      name: 'creative-hub',
      host: '10.0.12.33',
      port: 25569,
      status: 'online',
      onlinePlayers: 7,
      maxPlayers: 80,
      latencyMs: 5.1,
      tps: 20.0,
      version: 'Paper 1.21.4-184',
      motd: 'Creative Plot World',
      isExternalProbe: false,
      lastCheckedAt: Date.now(),
    },
  ];

  private backendById = new Map<string, BackendServer>();
  private backendByName = new Map<string, BackendServer>();
  private players: ConnectedPlayer[] = [];
  private playersByServer = new Map<string, Map<string, ConnectedPlayer>>();
  private playerByUuid = new Map<string, ConnectedPlayer>();
  private playerByLowerUsername = new Map<string, ConnectedPlayer>();
  private latencyScratch: number[] = [];
  private cachedLatencyStats = { avg: 20, p50: 20, p95: 32, p99: 38 };
  private latencyStatsDirty = false;
  private latencyJitterCursor = 0;
  private externalRttScratch: number[] = [];
  private lastExternalRtt: number | null = null;
  private cachedExternalPercentiles = { p50: 0, p95: 0, p99: 0 };
  private externalPercentilesDirty = true;
  private metrics: ProxyMetrics = {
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
    memoryMaxMb: 4096,
  };

  private tickCount = 0;
  private lastPlayersSyncAt = Date.now();
  private lastPlayerChurnAt = Date.now();
  private statusTransitionTimer: NodeJS.Timeout | null = null;
  private onAsyncStatusChange?: (payload: ProxyStatusPayload) => void;
  private static readonly PLAYER_ROSTER_SYNC_INTERVAL_MS = 10_000;
  private static readonly PLAYER_CHURN_INTERVAL_MS = 35_000;
  private static readonly MAX_LATENCY_JITTER_BATCH = 24;
  private static readonly MIN_EXTERNAL_PROXY_PROBE_INTERVAL_MS = 5_000;
  private static readonly EXTERNAL_BACKEND_PROBE_INTERVAL_MS = 10_000;

  constructor(
    initialPlugins: InstalledPlugin[] = [],
    onAsyncStatusChange?: (payload: ProxyStatusPayload) => void
  ) {
    this.plugins = initialPlugins;
    this.onAsyncStatusChange = onAsyncStatusChange;
    this.rebuildBackendIndexes();
    this.seedInitialPlayers();
    this.seedInitialHistory();
    this.seedInitialLogs();
    this.addEvent('proxy', 'success', `Velocity proxy ${this.config.name} initialized on port ${this.config.port}`);
  }

  private clearStatusTransitionTimer(): void {
    if (this.statusTransitionTimer) {
      clearTimeout(this.statusTransitionTimer);
      this.statusTransitionTimer = null;
    }
  }

  private scheduleStatusOnlineTransition(delayMs: number): void {
    this.clearStatusTransitionTimer();
    this.statusTransitionTimer = setTimeout(() => {
      this.statusTransitionTimer = null;
      if (this.status === 'reloading') {
        this.status = 'online';
        this.onAsyncStatusChange?.({
          status: this.status,
          startedAt: this.startedAt,
          uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
        });
      }
    }, delayMs);
  }

  public dispose(): void {
    this.clearStatusTransitionTimer();
  }

  private seedInitialLogs(): void {
    const bootTime = Date.now() - 8000;
    const enabledCount = this.plugins.filter((p) => p.enabled).length;
    const entries: Array<Omit<ConsoleLogEntry, 'id'>> = [
      {
        timestamp: bootTime,
        level: 'INFO',
        source: 'Velocity',
        message: `Booting up ${this.config.version} on Java 21...`,
      },
      {
        timestamp: bootTime + 900,
        level: 'INFO',
        source: 'Velocity/Config',
        message: `Loaded forwarding mode MODERN and ${this.backends.length} backend servers from velocity.toml`,
      },
      {
        timestamp: bootTime + 1800,
        level: 'INFO',
        source: 'PluginManager',
        message: `Loaded ${enabledCount} enabled Velocity plugin(s) from data/plugins/`,
      },
      {
        timestamp: bootTime + 2600,
        level: 'INFO',
        source: 'Netty',
        message: `Listening on /${this.config.host}:${this.config.port} (epoll transport active)`,
      },
    ];
    this.logs = entries.map((e) => ({ id: crypto.randomUUID(), ...e }));
  }

  private sortPlayersAlphabetically(): void {
    this.players.sort((a, b) =>
      a.username.localeCompare(b.username, undefined, { sensitivity: 'base' })
    );
  }

  private insertPlayerSorted(player: ConnectedPlayer): void {
    let lo = 0;
    let hi = this.players.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.players[mid].username.localeCompare(player.username, undefined, { sensitivity: 'base' }) < 0) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    this.players.splice(lo, 0, player);
  }

  private rebuildBackendIndexes(): void {
    this.backendById.clear();
    this.backendByName.clear();
    for (const backend of this.backends) {
      this.backendById.set(backend.id, backend);
      this.backendByName.set(backend.name, backend);
    }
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

  private addPlayerToIndex(player: ConnectedPlayer): void {
    this.playerByUuid.set(player.uuid, player);
    this.playerByLowerUsername.set(player.username.toLowerCase(), player);
    let bucket = this.playersByServer.get(player.server);
    if (!bucket) {
      bucket = new Map<string, ConnectedPlayer>();
      this.playersByServer.set(player.server, bucket);
    }
    bucket.set(player.uuid, player);
  }

  private removePlayerFromIndex(player: ConnectedPlayer): void {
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

  private movePlayerInIndex(player: ConnectedPlayer, fromServer: string, toServer: string): void {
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
      newBucket = new Map<string, ConnectedPlayer>();
      this.playersByServer.set(toServer, newBucket);
    }
    newBucket.set(player.uuid, player);
  }

  private rebuildPlayerIndexes(): void {
    this.playersByServer.clear();
    this.playerByUuid.clear();
    this.playerByLowerUsername.clear();
    for (const player of this.players) {
      this.addPlayerToIndex(player);
    }
    this.latencyStatsDirty = true;
  }

  private setMetricField<K extends keyof ProxyMetrics>(
    key: K,
    value: ProxyMetrics[K],
    metricsPatch?: Partial<ProxyMetrics>
  ): void {
    if (this.metrics[key] !== value) {
      this.metrics[key] = value;
      if (metricsPatch) {
        metricsPatch[key] = value;
      }
    }
  }

  private adjustTotalOnlinePlayers(delta: number, metricsPatch?: Partial<ProxyMetrics>): void {
    if (delta === 0) return;
    const nextTotal = Math.max(0, this.metrics.onlinePlayers + delta);
    this.setMetricField('onlinePlayers', nextTotal, metricsPatch);
    this.setMetricField('activeConnections', nextTotal, metricsPatch);
    this.setMetricField(
      'memoryUsedMb',
      Math.round(890 + nextTotal * 11 + this.plugins.length * 42),
      metricsPatch
    );
  }

  private adjustBackendPlayerCount(
    serverName: string,
    delta: number,
    backendPatchMap?: Map<string, Partial<BackendServer> & { id: string }>,
    metricsPatch?: Partial<ProxyMetrics>
  ): void {
    if (delta === 0 || this.config.mode !== 'managed') return;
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
    if (backend.status !== 'offline') {
      this.adjustTotalOnlinePlayers(appliedDelta, metricsPatch);
    }
  }

  private flushLatencyStatsIfDirty(metricsPatch?: Partial<ProxyMetrics>): boolean {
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

    if (this.config.mode === 'managed' && this.status !== 'offline') {
      this.setMetricField('avgLatencyMs', round1(this.cachedLatencyStats.avg), metricsPatch);
      this.setMetricField('p50LatencyMs', round1(this.cachedLatencyStats.p50), metricsPatch);
      this.setMetricField('p95LatencyMs', round1(this.cachedLatencyStats.p95), metricsPatch);
      this.setMetricField('p99LatencyMs', round1(this.cachedLatencyStats.p99), metricsPatch);
    }
    return true;
  }

  private pushLatencyHistoryPoint(point: LatencyPoint): void {
    const evicted = this.latencyHistory.length >= 60 ? this.latencyHistory.shift() : undefined;
    this.latencyHistory.push(point);
    if (this.config.mode === 'external') {
      if (!evicted || evicted.avgMs !== point.avgMs) {
        this.externalPercentilesDirty = true;
      }
    }
  }

  private seedInitialPlayers(
    backendPatchMap?: Map<string, Partial<BackendServer> & { id: string }>,
    metricsPatch?: Partial<ProxyMetrics>
  ): void {
    const now = Date.now();
    this.players = PLAYER_NAMES.slice(0, 18).map((name, idx) => {
      const targetBackend = this.backends[idx % this.backends.length];
      return {
        uuid: makeUuid(name),
        username: name,
        server: targetBackend.name,
        latencyMs: Math.round(14 + ((idx * 17) % 42)),
        clientBrand: CLIENT_BRANDS[idx % CLIENT_BRANDS.length],
        protocolVersion: '1.21.4 (769)',
        connectedAt: now - (idx + 1) * 1000 * 60 * 4,
        region: REGIONS[idx % REGIONS.length],
      };
    });
    this.sortPlayersAlphabetically();
    this.rebuildPlayerIndexes();
    this.recomputeManagedCounts(backendPatchMap, metricsPatch);
    this.flushLatencyStatsIfDirty(metricsPatch);
  }

  private seedInitialHistory(): void {
    const now = Date.now();
    for (let i = 39; i >= 0; i--) {
      const wave = Math.sin(i * 0.35) * 3.2 + Math.cos(i * 0.17) * 1.8;
      const avg = round1(Math.max(8, 21.5 + wave));
      const p95 = round1(avg * 1.78 + 3.5);
      const p99 = round1(avg * 2.45 + 6.0);
      this.latencyHistory.push({
        timestamp: now - i * this.config.probeIntervalMs,
        avgMs: avg,
        p95Ms: p95,
        p99Ms: p99,
        proxyOverheadMs: round1(1.1 + Math.abs(Math.sin(i * 0.5)) * 0.7),
        onlinePlayers: this.metrics.onlinePlayers + Math.round(Math.sin(i * 0.25) * 3),
      });
    }
  }

  private recomputeManagedCounts(
    backendPatchMap?: Map<string, Partial<BackendServer> & { id: string }>,
    metricsPatch?: Partial<ProxyMetrics>
  ): void {
    if (this.config.mode !== 'managed') return;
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
      if (b.status !== 'offline') {
        total += b.onlinePlayers;
      }
    }
    this.setMetricField('onlinePlayers', total, metricsPatch);
    this.setMetricField('activeConnections', total, metricsPatch);
    this.setMetricField(
      'memoryUsedMb',
      Math.round(890 + total * 11 + this.plugins.length * 42),
      metricsPatch
    );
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
    return this.addLog('INFO', 'Console', 'Console log buffer cleared by administrator');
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
      proxy: 'Velocity',
      player: 'Connection',
      node: 'HealthProbe',
      plugin: 'PluginManager',
    };
    this.addLog(logLevel, sourceMap[category], message);

    return event;
  }

  public setPlugins(plugins: InstalledPlugin[]): PluginsDelta | undefined {
    const delta = diffPlugins(this.plugins, plugins);
    this.plugins = plugins;
    if (this.config.mode === 'managed') {
      this.metrics.memoryUsedMb = Math.round(
        890 + this.metrics.onlinePlayers * 11 + this.plugins.length * 42
      );
    }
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

  public getMode(): TelemetryMode {
    return this.config.mode;
  }

  public applyVelocityUpgrade(latestVersion: string): {
    event: ServerEvent;
    messages: WsServerMessage[];
  } {
    const clean = latestVersion.replace(/^Velocity\s+/i, '').trim();
    this.config.version = `Velocity ${clean}`;
    this.velocityUpdate = {
      ...this.velocityUpdate,
      currentVersion: this.config.version,
      latestVersion: clean,
      outdated: false,
      checkedAt: Date.now(),
      error: null,
    };
    this.status = 'reloading';
    this.startedAt = Date.now();
    this.scheduleStatusOnlineTransition(1500);
    const event = this.addEvent(
      'proxy',
      'success',
      `Upgraded Velocity proxy core to ${this.config.version} and restarted`
    );
    const messages: WsServerMessage[] = [
      { type: 'velocityUpdate:updated', payload: { ...this.velocityUpdate } },
      { type: 'config:updated', payload: { ...this.config } },
      {
        type: 'proxy:status',
        payload: {
          status: this.status,
          startedAt: this.startedAt,
          uptimeSeconds: 0,
        },
      },
      { type: 'event:new', payload: event },
    ];
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });
    return { event, messages };
  }

  public getState(): VelocityDashboardState {
    return {
      config: { ...this.config },
      status: this.status,
      startedAt: this.startedAt,
      uptimeSeconds: this.status === 'offline' ? 0 : Math.floor((Date.now() - this.startedAt) / 1000),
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
      // Note: addEvent also writes to this.logs; ensure any logs not in outputLogs are also pushed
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
      emit('INFO', 'Velocity', 'Available console commands:');
      emit('INFO', 'Velocity', '  glist                    Show online players grouped by backend server');
      emit('INFO', 'Velocity', '  send <player> <server>   Transfer an online player to another backend node');
      emit('INFO', 'Velocity', '  kick <player> [reason]   Disconnect a player from the Velocity proxy');
      emit('INFO', 'Velocity', '  alert <message>          Broadcast a network-wide announcement');
      emit('INFO', 'Velocity', '  ping [node]              Probe backend server RTT latency');
      emit('INFO', 'Velocity', '  velocity info            Display proxy version, uptime, and JVM metrics');
      emit('INFO', 'Velocity', '  velocity plugins         List installed Hangar plugins and status');
      emit('INFO', 'Velocity', '  velocity reload          Reload velocity.toml and plugin listeners');
      emit('INFO', 'Velocity', '  start | stop | restart   Control proxy lifecycle state');
      emit('INFO', 'Velocity', '  clear                    Clear console log output');
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'glist' || cmd === 'list') {
      emit(
        'INFO',
        'Velocity',
        `Total players online: ${this.metrics.onlinePlayers} / ${this.config.maxPlayers}`
      );
      for (const b of this.backends) {
        const serverPlayers = this.playersByServer.get(b.name);
        let listStr = '';
        if (serverPlayers && serverPlayers.size > 0) {
          const names: string[] = [];
          for (const p of serverPlayers.values()) {
            names.push(p.username);
          }
          listStr = `: ${names.join(', ')}`;
        }
        const count =
          !b.isExternalProbe && this.config.mode === 'managed'
            ? serverPlayers?.size ?? 0
            : b.onlinePlayers;
        emit('INFO', 'Velocity', `[${b.name}] (${count})${listStr}`);
      }
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'send' || cmd === 'server') {
      const playerName = args[0];
      const targetServer = args[1];
      if (!playerName || !targetServer) {
        emit('WARN', 'Velocity', `Usage: ${cmd} <player> <server>`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const match = this.playerByLowerUsername.get(playerName.toLowerCase());
      if (!match) {
        emit('ERROR', 'Velocity', `Player "${playerName}" is not currently online.`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      try {
        const prev = match.server;
        const { player: updated, messages } = this.transferPlayer(match.uuid, targetServer);
        emit('INFO', 'Connection', `Moved ${updated.username} from ${prev} to ${updated.server}`);
        collectNewEventsAndLogs(messages.filter((m) => m.type !== 'event:new' && m.type !== 'log:new'));
      } catch (err) {
        emit('ERROR', 'Velocity', err instanceof Error ? err.message : 'Transfer failed');
        collectNewEventsAndLogs([]);
      }
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'kick') {
      const playerName = args[0];
      if (!playerName) {
        emit('WARN', 'Velocity', 'Usage: kick <player> [reason]');
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const match = this.playerByLowerUsername.get(playerName.toLowerCase());
      if (!match) {
        emit('ERROR', 'Velocity', `Player "${playerName}" is not currently online.`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      const reason = args.slice(1).join(' ') || 'Disconnected by proxy operator';
      const { messages } = this.kickPlayer(match.uuid);
      emit('WARN', 'Connection', `Kicked ${match.username} (${reason})`);
      collectNewEventsAndLogs(messages.filter((m) => m.type !== 'event:new' && m.type !== 'log:new'));
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'alert' || cmd === 'broadcast') {
      const msg = args.join(' ').trim();
      if (!msg) {
        emit('WARN', 'Velocity', `Usage: ${cmd} <message>`);
        collectNewEventsAndLogs([]);
        return { outputLogs, incrementalMessages };
      }
      this.addEvent('proxy', 'info', `[Broadcast] ${msg}`);
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'ping') {
      const target = args[0];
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
      const mergedMetricsPatch: Partial<ProxyMetrics> = {};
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
          } else if (msg.type === 'proxy:status' && msg.payload.metrics) {
            Object.assign(mergedMetricsPatch, msg.payload.metrics);
          }
        }
      }
      const extra: WsServerMessage[] = [];
      if (updatedBackends.length > 0) {
        extra.push({ type: 'backends:delta', payload: { updated: updatedBackends } });
      }
      if (Object.keys(mergedMetricsPatch).length > 0) {
        extra.push({
          type: 'proxy:status',
          payload: { status: this.status, metrics: mergedMetricsPatch },
        });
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
      const upSec = this.status === 'offline' ? 0 : Math.floor((Date.now() - this.startedAt) / 1000);
      emit('INFO', 'Velocity', `${this.config.version} · Mode: ${this.config.mode} · Status: ${this.status}`);
      emit(
        'INFO',
        'Velocity',
        `Bind: ${this.config.host}:${this.config.port} · Uptime: ${upSec}s · Heap: ${this.metrics.memoryUsedMb}/${this.metrics.memoryMaxMb} MB · Avg RTT: ${this.metrics.avgLatencyMs.toFixed(1)}ms`
      );
      collectNewEventsAndLogs([]);
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'reload' || (cmd === 'velocity' && args[0]?.toLowerCase() === 'reload')) {
      const { messages } = this.performProxyAction('reload');
      collectNewEventsAndLogs(messages.filter((m) => m.type !== 'event:new' && m.type !== 'log:new'));
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'stop' || cmd === 'end') {
      const { messages } = this.performProxyAction('stop');
      collectNewEventsAndLogs(messages.filter((m) => m.type !== 'event:new' && m.type !== 'log:new'));
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'start') {
      const { messages } = this.performProxyAction('start');
      collectNewEventsAndLogs(messages.filter((m) => m.type !== 'event:new' && m.type !== 'log:new'));
      return { outputLogs, incrementalMessages };
    }

    if (cmd === 'restart') {
      const { messages } = this.performProxyAction('restart');
      collectNewEventsAndLogs(messages.filter((m) => m.type !== 'event:new' && m.type !== 'log:new'));
      return { outputLogs, incrementalMessages };
    }

    emit('WARN', 'Velocity', `Unknown command "${cmd}". Type "help" for a list of commands.`);
    collectNewEventsAndLogs([]);
    return { outputLogs, incrementalMessages };
  }

  public getProbeIntervalMs(): number {
    return this.config.probeIntervalMs;
  }

  public async updateConfig(patch: Partial<ProxyConfig>): Promise<ProxyConfig> {
    const nextMode: TelemetryMode = patch.mode === 'external' ? 'external' : patch.mode === 'managed' ? 'managed' : this.config.mode;
    const nextPort = patch.port !== undefined ? Number(patch.port) : this.config.port;
    const nextHost = patch.host !== undefined ? String(patch.host).trim() : this.config.host;
    const requestedInterval =
      patch.probeIntervalMs !== undefined
        ? Number(patch.probeIntervalMs)
        : this.config.probeIntervalMs;
    const minInterval =
      nextMode === 'external' ? VelocityTelemetryEngine.MIN_EXTERNAL_PROXY_PROBE_INTERVAL_MS : 1000;
    const nextInterval = Math.min(Math.max(Number.isFinite(requestedInterval) ? requestedInterval : minInterval, minInterval), 30000);

    if (nextMode === 'external') {
      await validateTargetHost(nextHost, nextPort);
    }

    const prevMode = this.config.mode;
    this.config = {
      ...this.config,
      name: patch.name ? String(patch.name).trim().slice(0, 64) : this.config.name,
      mode: nextMode,
      host: nextHost,
      port: nextPort,
      maxPlayers:
        patch.maxPlayers !== undefined
          ? Math.min(Math.max(Number(patch.maxPlayers), 1), 100000)
          : this.config.maxPlayers,
      probeIntervalMs: nextInterval,
    };

    this.metrics.maxPlayers = this.config.maxPlayers;
    this.lastProbeError = null;
    if (nextMode === 'managed') {
      if (this.status === 'unreachable') {
        this.status = 'online';
      }
      if (prevMode !== 'managed') {
        this.latencyStatsDirty = true;
        this.recomputeManagedCounts();
        this.flushLatencyStatsIfDirty();
      }
    } else if (prevMode !== 'external') {
      this.externalPercentilesDirty = true;
      this.lastExternalRtt = null;
    }
    this.addEvent(
      'proxy',
      'info',
      nextMode === 'external'
        ? `Switched telemetry to live TCP SLP probe (${this.config.host}:${this.config.port}, ${nextInterval}ms interval)`
        : `Switched telemetry to managed local Velocity cluster (${this.config.name})`
    );
    return { ...this.config };
  }

  public performProxyAction(action: 'reload' | 'restart' | 'start' | 'stop'): {
    event: ServerEvent;
    messages: WsServerMessage[];
  } {
    this.clearStatusTransitionTimer();
    const metricsPatch: Partial<ProxyMetrics> = {};
    const backendPatchMap = new Map<string, Partial<BackendServer> & { id: string }>();
    let playersDelta: PlayersDelta | undefined;

    let event: ServerEvent;

    if (action === 'stop') {
      const removedUuids = this.players.length > 0 ? this.players.map((p) => p.uuid) : [];
      if (removedUuids.length > 0) {
        playersDelta = { removed: removedUuids };
      }
      this.status = 'offline';
      this.players = [];
      this.playersByServer.clear();
      this.playerByUuid.clear();
      this.playerByLowerUsername.clear();
      this.latencyScratch.length = 0;
      this.cachedLatencyStats = { avg: 20, p50: 20, p95: 32, p99: 38 };
      this.latencyStatsDirty = false;
      this.recomputeManagedCounts(backendPatchMap, metricsPatch);
      this.setMetricField('onlinePlayers', 0, metricsPatch);
      this.setMetricField('activeConnections', 0, metricsPatch);
      this.setMetricField('packetsInPerSec', 0, metricsPatch);
      this.setMetricField('packetsOutPerSec', 0, metricsPatch);
      this.setMetricField('bandwidthMbps', 0, metricsPatch);
      event = this.addEvent('proxy', 'warning', `Proxy ${this.config.name} stopped by administrator`);
    } else if (action === 'start') {
      this.status = 'online';
      this.startedAt = Date.now();
      if (this.config.mode === 'managed') {
        const hadPlayers = this.players.length > 0;
        const removedUuids = hadPlayers ? this.players.map((p) => p.uuid) : [];
        this.seedInitialPlayers(backendPatchMap, metricsPatch);
        if (hadPlayers) {
          playersDelta = {
            removed: removedUuids,
            added: this.players.map((p) => ({ ...p })),
          };
        } else if (this.players.length > 0) {
          playersDelta = { added: this.players.map((p) => ({ ...p })) };
        }
      }
      event = this.addEvent('proxy', 'success', `Proxy ${this.config.name} started on port ${this.config.port}`);
    } else if (action === 'restart') {
      this.status = 'reloading';
      this.startedAt = Date.now();
      this.scheduleStatusOnlineTransition(1800);
      event = this.addEvent('proxy', 'info', `Restarting Velocity proxy ${this.config.name} and draining Netty channels`);
    } else {
      // reload
      this.status = 'reloading';
      this.scheduleStatusOnlineTransition(1200);
      event = this.addEvent('proxy', 'info', `Reloaded velocity.toml configuration and plugin listeners`);
    }

    const messages: WsServerMessage[] = [];
    messages.push({
      type: 'proxy:status',
      payload: {
        status: this.status,
        startedAt: this.startedAt,
        uptimeSeconds: this.status === 'offline' ? 0 : Math.floor((Date.now() - this.startedAt) / 1000),
        ...(Object.keys(metricsPatch).length > 0 ? { metrics: metricsPatch } : {}),
      },
    });

    if (backendPatchMap.size > 0) {
      messages.push({
        type: 'backends:delta',
        payload: { updated: Array.from(backendPatchMap.values()) },
      });
    }
    if (playersDelta) {
      messages.push({ type: 'players:delta', payload: playersDelta });
    }

    messages.push({ type: 'event:new', payload: event });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { event, messages };
  }

  public async addBackendServer(input: {
    name: string;
    host: string;
    port: number;
    maxPlayers?: number;
    isExternalProbe?: boolean;
  }): Promise<{ node: BackendServer; messages: WsServerMessage[] }> {
    const cleanName = input.name.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 32);
    if (!cleanName) throw new Error('Backend server name is required');
    if (this.backendByName.has(cleanName)) {
      throw new Error(`Backend node "${cleanName}" already exists`);
    }

    const port = Number(input.port);
    await validateTargetHost(input.host, port);

    const node: BackendServer = {
      id: cleanName,
      name: cleanName,
      host: input.host.trim(),
      port,
      status: 'online',
      onlinePlayers: 0,
      maxPlayers: Math.min(Math.max(Number(input.maxPlayers || 100), 1), 10000),
      latencyMs: 0,
      tps: 20.0,
      version: 'Paper 1.21.4',
      motd: cleanName,
      isExternalProbe: Boolean(input.isExternalProbe),
      lastCheckedAt: Date.now(),
    };

    if (node.isExternalProbe) {
      const probe = await pingMinecraftServer(node.host, node.port);
      node.status = probe.online ? 'online' : 'offline';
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

    const metricsPatch: Partial<ProxyMetrics> = {};
    if (this.config.mode === 'managed' && node.status !== 'offline' && node.onlinePlayers > 0) {
      this.adjustTotalOnlinePlayers(node.onlinePlayers, metricsPatch);
    }

    const evt = this.addEvent('node', 'success', `Registered backend node ${node.name} (${node.host}:${node.port})`);
    const messages: WsServerMessage[] = [
      { type: 'backends:delta', payload: { added: [{ ...node }] } },
    ];
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: 'proxy:status',
        payload: { status: this.status, metrics: metricsPatch },
      });
    }
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { node: { ...node }, messages };
  }

  public removeBackendServer(id: string): { messages: WsServerMessage[] } {
    const target = this.backendById.get(id);
    if (!target) throw new Error('Backend node not found');

    const metricsPatch: Partial<ProxyMetrics> = {};
    const backendPatchMap = new Map<string, Partial<BackendServer> & { id: string }>();

    this.backends = this.backends.filter((b) => b.id !== id);
    this.backendById.delete(target.id);
    this.backendByName.delete(target.name);

    if (this.config.mode === 'managed' && target.status !== 'offline' && target.onlinePlayers > 0) {
      this.adjustTotalOnlinePlayers(-target.onlinePlayers, metricsPatch);
    }

    const fallback = this.backends[0]?.name || 'lobby-01';
    const playerUpdates: Array<Partial<ConnectedPlayer> & { uuid: string }> = [];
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

    const evt = this.addEvent('node', 'warning', `Removed backend node ${target.name} from proxy routing`);
    const messages: WsServerMessage[] = [
      {
        type: 'backends:delta',
        payload: {
          removed: [id],
          ...(backendPatchMap.size > 0 ? { updated: Array.from(backendPatchMap.values()) } : {}),
        },
      },
    ];

    if (playerUpdates.length > 0) {
      messages.push({ type: 'players:delta', payload: { updated: playerUpdates } });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: 'proxy:status',
        payload: { status: this.status, metrics: metricsPatch },
      });
    }
    messages.push({ type: 'event:new', payload: evt });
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
    const prevEffectiveCount = node.status !== 'offline' ? node.onlinePlayers : 0;
    let updated: BackendServer;
    let evt: ServerEvent;

    if (node.isExternalProbe) {
      const res = await pingMinecraftServer(node.host, node.port);
      updated = {
        ...node,
        status: res.online ? (res.latencyMs > 120 ? 'degraded' : 'online') : 'offline',
        latencyMs: res.latencyMs,
        onlinePlayers: res.onlinePlayers,
        maxPlayers: res.maxPlayers || node.maxPlayers,
        version: res.version || node.version,
        motd: res.motd || node.motd,
        lastCheckedAt: Date.now(),
        lastError: res.error,
      };
      this.replaceBackendAt(idx, updated);
      evt = this.addEvent(
        'node',
        res.online ? 'info' : 'error',
        res.online
          ? `Probed ${node.name} (${node.host}:${node.port}): ${res.latencyMs}ms · ${res.onlinePlayers} online`
          : `Probe failed for ${node.name}: ${res.error || 'Unreachable'}`
      );
    } else {
      const measured = round1(Math.max(1.8, node.latencyMs + (Math.random() - 0.5) * 1.4));
      updated = {
        ...node,
        latencyMs: measured,
        lastCheckedAt: Date.now(),
        status: measured > 90 ? 'degraded' : 'online',
      };
      this.replaceBackendAt(idx, updated);
      evt = this.addEvent('node', 'info', `Health ping ${node.name} completed in ${measured}ms`);
    }

    const metricsPatch: Partial<ProxyMetrics> = {};
    if (this.config.mode === 'managed') {
      const nextEffectiveCount = updated.status !== 'offline' ? updated.onlinePlayers : 0;
      this.adjustTotalOnlinePlayers(nextEffectiveCount - prevEffectiveCount, metricsPatch);
    }

    const patch = diffObjectFields(node, updated);
    const messages: WsServerMessage[] = [];
    if (patch) {
      messages.push({ type: 'backends:delta', payload: { updated: [{ id: updated.id, ...patch }] } });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: 'proxy:status',
        payload: { status: this.status, metrics: metricsPatch },
      });
    }
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { node: { ...updated }, messages };
  }

  public transferPlayer(uuid: string, targetServerName: string): {
    player: ConnectedPlayer;
    messages: WsServerMessage[];
  } {
    const player = this.playerByUuid.get(uuid);
    if (!player) throw new Error('Player session not found');
    const backend = this.backendByName.get(targetServerName);
    if (!backend || backend.status === 'offline') {
      throw new Error(`Target server "${targetServerName}" is unavailable`);
    }

    const prevServer = player.server;
    const backendPatchMap = new Map<string, Partial<BackendServer> & { id: string }>();
    const metricsPatch: Partial<ProxyMetrics> = {};

    this.movePlayerInIndex(player, prevServer, backend.name);
    if (prevServer !== backend.name) {
      this.adjustBackendPlayerCount(prevServer, -1, backendPatchMap, metricsPatch);
      this.adjustBackendPlayerCount(backend.name, 1, backendPatchMap, metricsPatch);
    }

    const evt = this.addEvent('player', 'info', `Transferred ${player.username} from ${prevServer} → ${backend.name}`);
    const messages: WsServerMessage[] = [
      { type: 'players:delta', payload: { updated: [{ uuid: player.uuid, server: player.server }] } },
    ];
    if (backendPatchMap.size > 0) {
      messages.push({
        type: 'backends:delta',
        payload: { updated: Array.from(backendPatchMap.values()) },
      });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: 'proxy:status',
        payload: { status: this.status, metrics: metricsPatch },
      });
    }
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { player: { ...player }, messages };
  }

  public kickPlayer(uuid: string): {
    username: string;
    messages: WsServerMessage[];
  } {
    const player = this.playerByUuid.get(uuid);
    if (!player) throw new Error('Player session not found');

    const idx = this.players.indexOf(player);
    if (idx !== -1) {
      this.players.splice(idx, 1);
    }
    this.removePlayerFromIndex(player);
    this.latencyStatsDirty = true;

    const backendPatchMap = new Map<string, Partial<BackendServer> & { id: string }>();
    const metricsPatch: Partial<ProxyMetrics> = {};
    this.adjustBackendPlayerCount(player.server, -1, backendPatchMap, metricsPatch);
    this.flushLatencyStatsIfDirty(metricsPatch);

    const evt = this.addEvent('player', 'warning', `Disconnected ${player.username} from proxy`);

    const messages: WsServerMessage[] = [
      { type: 'players:delta', payload: { removed: [uuid] } },
    ];
    if (backendPatchMap.size > 0) {
      messages.push({
        type: 'backends:delta',
        payload: { updated: Array.from(backendPatchMap.values()) },
      });
    }
    if (Object.keys(metricsPatch).length > 0) {
      messages.push({
        type: 'proxy:status',
        payload: { status: this.status, metrics: metricsPatch },
      });
    }
    messages.push({ type: 'event:new', payload: evt });
    const latestLog = this.getLatestLog();
    if (latestLog) messages.push({ type: 'log:new', payload: latestLog });

    return { username: player.username, messages };
  }

  private async probeDueExternalBackends(
    now: number,
    backendPatchMap: Map<string, Partial<BackendServer> & { id: string }>,
    metricsPatch?: Partial<ProxyMetrics>
  ): Promise<void> {
    const dueNodes = this.backends.filter(
      (b) =>
        b.isExternalProbe &&
        now - b.lastCheckedAt >= VelocityTelemetryEngine.EXTERNAL_BACKEND_PROBE_INTERVAL_MS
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
          const prevEffectiveCount = current.status !== 'offline' ? current.onlinePlayers : 0;
          const updated: BackendServer = {
            ...current,
            status: res.online ? (res.latencyMs > 120 ? 'degraded' : 'online') : 'offline',
            latencyMs: res.latencyMs,
            onlinePlayers: res.onlinePlayers,
            maxPlayers: res.maxPlayers || current.maxPlayers,
            version: res.version || current.version,
            motd: res.motd || current.motd,
            lastCheckedAt: Date.now(),
            lastError: res.error,
          };
          this.replaceBackendAt(idx, updated);
          if (this.config.mode === 'managed') {
            const nextEffectiveCount = updated.status !== 'offline' ? updated.onlinePlayers : 0;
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

  public async tick(): Promise<{
    tickDelta: TelemetryTickDelta;
    newEvent?: ServerEvent;
    newLog?: ConsoleLogEntry;
  }> {
    this.tickCount++;
    const now = Date.now();
    let newEvent: ServerEvent | undefined;

    const prevStatus = this.status;
    const prevLastProbeError = this.lastProbeError;

    if (this.status === 'offline') {
      const point: LatencyPoint = {
        timestamp: now,
        avgMs: 0,
        p95Ms: 0,
        p99Ms: 0,
        proxyOverheadMs: 0,
        onlinePlayers: 0,
      };
      this.pushLatencyHistoryPoint(point);
      return {
        tickDelta: {
          uptimeSeconds: 0,
          latencyPoint: point,
        },
      };
    }

    const backendPatchMap = new Map<string, Partial<BackendServer> & { id: string }>();

    if (this.config.mode === 'external') {
      const prevMetrics = { ...this.metrics };
      const prevConfig = { ...this.config };
      let playersDelta: PlayersDelta | undefined;
      const probe = await pingMinecraftServer(this.config.host, this.config.port);
      const probeEnd = Date.now();

      if (probe.online) {
        this.status = 'online';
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
            p99: this.externalRttScratch[Math.floor(len * 0.99)] ?? rtt,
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
          bandwidthMbps: round1(probe.onlinePlayers * 0.24),
        };

        const shouldSyncExternalPlayers =
          probe.samplePlayers.length > 0 &&
          (this.players.length === 0 ||
            probeEnd - this.lastPlayersSyncAt >= VelocityTelemetryEngine.PLAYER_ROSTER_SYNC_INTERVAL_MS);

        if (shouldSyncExternalPlayers) {
          this.lastPlayersSyncAt = probeEnd;
          const roundedRtt = Math.round(rtt);
          const protoStr = String(probe.protocol || '767');
          const seenUuids = new Set<string>();
          const added: ConnectedPlayer[] = [];
          const updated: Array<Partial<ConnectedPlayer> & { uuid: string }> = [];
          const nextPlayers: ConnectedPlayer[] = [];
          let rosterOrLatencyMutated = false;

          for (let i = 0; i < probe.samplePlayers.length; i++) {
            const sp = probe.samplePlayers[i];
            const uuid = sp.id || makeUuid(sp.name);
            seenUuids.add(uuid);
            const existing = this.playerByUuid.get(uuid);
            if (!existing) {
              const created: ConnectedPlayer = {
                uuid,
                username: sp.name,
                server: this.config.name,
                latencyMs: roundedRtt,
                clientBrand: 'External SLP Sample',
                protocolVersion: protoStr,
                connectedAt: probeEnd - i * 30000,
                region: 'external',
              };
              added.push({ ...created });
              nextPlayers.push(created);
              rosterOrLatencyMutated = true;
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

          const removed: string[] = [];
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
              playersDelta = {};
              if (added.length > 0) playersDelta.added = added;
              if (updated.length > 0) playersDelta.updated = updated;
              if (removed.length > 0) playersDelta.removed = removed;
            }
            this.flushLatencyStatsIfDirty();
          }
        }
      } else {
        this.status = 'unreachable';
        this.lastProbeError = probe.error || 'Target Velocity server unreachable';
        this.metrics = {
          ...this.metrics,
          avgLatencyMs: 0,
          p50LatencyMs: 0,
          p95LatencyMs: 0,
          p99LatencyMs: 0,
          onlinePlayers: 0,
          activeConnections: 0,
        };
      }

      // Probe external backend nodes on a gentler >=10s cooldown to avoid overloading monitored servers
      await this.probeDueExternalBackends(probeEnd, backendPatchMap);

      const point: LatencyPoint = {
        timestamp: probeEnd,
        avgMs: this.metrics.avgLatencyMs,
        p95Ms: this.metrics.p95LatencyMs,
        p99Ms: this.metrics.p99LatencyMs,
        proxyOverheadMs: this.metrics.proxyOverheadMs,
        onlinePlayers: this.metrics.onlinePlayers,
      };
      this.pushLatencyHistoryPoint(point);

      const metricsPatch = diffObjectFields(prevMetrics, this.metrics);
      const configPatch = diffObjectFields(prevConfig, this.config);

      const tickDelta: TelemetryTickDelta = {
        uptimeSeconds: Math.floor((probeEnd - this.startedAt) / 1000),
        latencyPoint: point,
        ...(this.status !== prevStatus ? { status: this.status } : {}),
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

    // Managed cluster telemetry update
    this.lastProbeError = null;
    const metricsPatch: Partial<ProxyMetrics> = {};
    const onlineBackends: BackendServer[] = [];

    for (let i = 0; i < this.backends.length; i++) {
      const b = this.backends[i];
      if (!b.isExternalProbe) {
        const jitter = (Math.random() - 0.48) * 1.1;
        const baseTarget = b.name.includes('eu') ? 18.0 : b.name.includes('survival') ? 6.8 : 3.9;
        const nextLat = round1(Math.max(1.5, Math.min(48, b.latencyMs * 0.7 + (baseTarget + jitter) * 0.3)));
        const nextTps = round1(Math.min(20.0, Math.max(18.6, b.tps + (Math.random() - 0.48) * 0.08)));
        const nextStatus: BackendServer['status'] = nextLat > 80 || nextTps < 18.0 ? 'degraded' : 'online';

        const patch: Partial<BackendServer> & { id: string } = { id: b.id };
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
          const prevOffline = b.status === 'offline';
          const nextOffline = (nextStatus as BackendServer['status']) === 'offline';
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
      if (b.status !== 'offline') {
        onlineBackends.push(b);
      }
    }
    await this.probeDueExternalBackends(now, backendPatchMap, metricsPatch);

    // Organic player join / leave / server transfer activity on a realistic 35s cadence
    let addedPlayer: ConnectedPlayer | undefined;
    let removedUuid: string | undefined;
    const updatedPlayersMap = new Map<string, Partial<ConnectedPlayer> & { uuid: string }>();

    if (
      now - this.lastPlayerChurnAt >= VelocityTelemetryEngine.PLAYER_CHURN_INTERVAL_MS &&
      onlineBackends.length > 0
    ) {
      this.lastPlayerChurnAt = now;
      const roll = Math.random();
      if (roll < 0.35 && this.players.length < PLAYER_NAMES.length) {
        const available: string[] = [];
        for (const n of PLAYER_NAMES) {
          if (!this.playerByLowerUsername.has(n.toLowerCase())) {
            available.push(n);
          }
        }
        if (available.length > 0) {
          const username = available[Math.floor(Math.random() * available.length)];
          const backend = onlineBackends[Math.floor(Math.random() * onlineBackends.length)];
          const joined: ConnectedPlayer = {
            uuid: makeUuid(username),
            username,
            server: backend.name,
            latencyMs: Math.round(14 + Math.random() * 38),
            clientBrand: CLIENT_BRANDS[Math.floor(Math.random() * CLIENT_BRANDS.length)],
            protocolVersion: '1.21.4 (769)',
            connectedAt: now,
            region: REGIONS[Math.floor(Math.random() * REGIONS.length)],
          };
          this.insertPlayerSorted(joined);
          this.addPlayerToIndex(joined);
          this.adjustBackendPlayerCount(joined.server, 1, backendPatchMap, metricsPatch);
          this.latencyStatsDirty = true;
          addedPlayer = { ...joined };
          newEvent = this.addEvent('player', 'info', `${joined.username} connected → ${backend.name}`);
        }
      } else if (roll < 0.62 && this.players.length > 10) {
        const idx = Math.floor(Math.random() * this.players.length);
        const [left] = this.players.splice(idx, 1);
        this.removePlayerFromIndex(left);
        this.adjustBackendPlayerCount(left.server, -1, backendPatchMap, metricsPatch);
        this.latencyStatsDirty = true;
        removedUuid = left.uuid;
        newEvent = this.addEvent('player', 'info', `${left.username} disconnected from ${left.server}`);
      } else if (this.players.length > 0 && onlineBackends.length > 1) {
        const idx = Math.floor(Math.random() * this.players.length);
        const player = this.players[idx];
        const from = player.server;
        let dest: BackendServer | null = null;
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
          newEvent = this.addEvent('player', 'info', `${player.username} switched ${from} → ${dest.name}`);
        }
      }
    }

    // Mutate a bounded rotating batch of player latencies only on 10s cadence (never on unchanged/transfer cycles)
    if (
      this.players.length > 0 &&
      now - this.lastPlayersSyncAt >= VelocityTelemetryEngine.PLAYER_ROSTER_SYNC_INTERVAL_MS
    ) {
      this.lastPlayersSyncAt = now;
      const len = this.players.length;
      const batchSize = Math.min(len, VelocityTelemetryEngine.MAX_LATENCY_JITTER_BATCH);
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

    // Percentiles and metric latency fields only recompute if a player latency/roster mutation occurred
    this.flushLatencyStatsIfDirty(metricsPatch);

    const activeCount = this.metrics.onlinePlayers;
    this.setMetricField('proxyOverheadMs', round1(1.1 + Math.random() * 0.6), metricsPatch);
    this.setMetricField('packetsInPerSec', Math.round(activeCount * (54 + Math.random() * 14)), metricsPatch);
    this.setMetricField('packetsOutPerSec', Math.round(activeCount * (108 + Math.random() * 22)), metricsPatch);
    this.setMetricField('bandwidthMbps', round1(activeCount * (0.26 + Math.random() * 0.08)), metricsPatch);
    this.setMetricField(
      'cpuPercent',
      round1(Math.min(95, 6.5 + activeCount * 0.38 + Math.random() * 2.4)),
      metricsPatch
    );

    const point: LatencyPoint = {
      timestamp: now,
      avgMs: this.metrics.avgLatencyMs,
      p95Ms: this.metrics.p95LatencyMs,
      p99Ms: this.metrics.p99LatencyMs,
      proxyOverheadMs: this.metrics.proxyOverheadMs,
      onlinePlayers: activeCount,
    };
    this.pushLatencyHistoryPoint(point);

    let playersDelta: PlayersDelta | undefined;
    if (addedPlayer || removedUuid || updatedPlayersMap.size > 0) {
      playersDelta = {};
      if (addedPlayer) playersDelta.added = [addedPlayer];
      if (removedUuid) playersDelta.removed = [removedUuid];
      if (updatedPlayersMap.size > 0) playersDelta.updated = Array.from(updatedPlayersMap.values());
    }

    const tickDelta: TelemetryTickDelta = {
      uptimeSeconds: Math.floor((now - this.startedAt) / 1000),
      latencyPoint: point,
      ...(this.status !== prevStatus ? { status: this.status } : {}),
      ...(this.lastProbeError !== prevLastProbeError ? { lastProbeError: this.lastProbeError } : {}),
      ...(Object.keys(metricsPatch).length > 0 ? { metrics: metricsPatch } : {}),
      ...(backendPatchMap.size > 0
        ? { backends: { updated: Array.from(backendPatchMap.values()) } }
        : {}),
      ...(playersDelta ? { players: playersDelta } : {}),
    };

    return {
      tickDelta,
      newEvent,
      newLog: newEvent ? this.getLatestLog() : undefined,
    };
  }
}
