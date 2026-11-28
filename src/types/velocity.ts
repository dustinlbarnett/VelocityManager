export type ProxyStatus = 'online' | 'reloading' | 'offline' | 'unreachable';
export type TelemetryMode = 'managed' | 'external';

export interface LatencyPoint {
  timestamp: number;
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  proxyOverheadMs: number;
  onlinePlayers: number;
}

export interface ProxyMetrics {
  onlinePlayers: number;
  maxPlayers: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  proxyOverheadMs: number;
  activeConnections: number;
  packetsInPerSec: number;
  packetsOutPerSec: number;
  bandwidthMbps: number;
  cpuPercent: number;
  memoryUsedMb: number;
  memoryMaxMb: number;
}

export interface BackendServer {
  id: string;
  name: string;
  host: string;
  port: number;
  status: 'online' | 'degraded' | 'offline';
  onlinePlayers: number;
  maxPlayers: number;
  latencyMs: number;
  tps: number;
  version: string;
  motd: string;
  isExternalProbe: boolean;
  lastCheckedAt: number;
  lastError?: string;
}

export interface ConnectedPlayer {
  uuid: string;
  username: string;
  server: string;
  latencyMs: number;
  clientBrand: string;
  protocolVersion: string;
  connectedAt: number;
  region: string;
}

export interface ProxyConfig {
  name: string;
  mode: TelemetryMode;
  host: string;
  port: number;
  motd: string;
  version: string;
  maxPlayers: number;
  probeIntervalMs: number;
}

export interface ServerEvent {
  id: string;
  timestamp: number;
  category: 'proxy' | 'player' | 'node' | 'plugin';
  severity: 'info' | 'warning' | 'error' | 'success';
  message: string;
}

export type ConsoleLogLevel = 'INFO' | 'WARN' | 'ERROR' | 'CMD';

export interface ConsoleLogEntry {
  id: string;
  timestamp: number;
  level: ConsoleLogLevel;
  source: string;
  message: string;
}

export interface InstalledPlugin {
  slug: string;
  name: string;
  owner: string;
  installedVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  channel: string;
  fileName: string;
  sizeBytes: number;
  sha256Hash: string | null;
  enabled: boolean;
  category: string;
  description: string;
  avatarUrl: string | null;
  hangarUrl: string;
  installedAt: number;
  lastCheckedAt: number;
}

export interface HangarProjectSummary {
  id: number;
  name: string;
  slug: string;
  owner: string;
  category: string;
  description: string;
  downloads: number;
  recentDownloads: number;
  stars: number;
  lastUpdated: string;
  avatarUrl: string | null;
  supportedVelocityVersions: string[];
  tags: string[];
}

export interface HangarVersionInfo {
  id: number;
  name: string;
  createdAt: string;
  description: string;
  author: string;
  channelName: string;
  channelColor: string;
  fileName: string | null;
  sizeBytes: number | null;
  sha256Hash: string | null;
  downloadUrl: string | null;
  externalUrl: string | null;
  dependencies: { name: string; required: boolean }[];
}

export interface VelocityDashboardState {
  config: ProxyConfig;
  status: ProxyStatus;
  startedAt: number;
  uptimeSeconds: number;
  lastProbeError: string | null;
  metrics: ProxyMetrics;
  latencyHistory: LatencyPoint[];
  backends: BackendServer[];
  players: ConnectedPlayer[];
  plugins: InstalledPlugin[];
  events: ServerEvent[];
  logs: ConsoleLogEntry[];
  velocityUpdate: VelocityUpdateStatus;
}

export interface VelocityUpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  latestBranchVersion: string | null;
  outdated: boolean;
  checkedAt: number | null;
  error: string | null;
}

export type WsServerMessage =
  | { type: 'state:init'; payload: VelocityDashboardState }
  | {
      type: 'telemetry:tick';
      payload: {
        status: ProxyStatus;
        uptimeSeconds: number;
        lastProbeError: string | null;
        metrics: ProxyMetrics;
        latencyPoint: LatencyPoint;
        backends: BackendServer[];
        players?: ConnectedPlayer[];
      };
    }
  | { type: 'config:updated'; payload: ProxyConfig }
  | { type: 'plugins:updated'; payload: InstalledPlugin[] }
  | { type: 'event:new'; payload: ServerEvent }
  | { type: 'log:new'; payload: ConsoleLogEntry }
  | { type: 'logs:cleared' }
  | { type: 'velocityUpdate:updated'; payload: VelocityUpdateStatus };
