import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Package,
  PauseCircle,
  RefreshCw,
  Server,
} from 'lucide-react';
import type { VelocityDashboardState } from '../types/velocity';
import { LatencyChart } from './LatencyChart';

interface OverviewPanelProps {
  state: VelocityDashboardState;
  onPingNode: (id: string) => Promise<unknown>;
  onCheckAllUpdates: () => Promise<unknown>;
  onUpdatePlugin: (slug: string) => Promise<unknown>;
  onNavigate: (tab: 'nodes' | 'players' | 'plugins' | 'config') => void;
  onRevealBridgeToken: () => Promise<{ token: string; bridgeUrl: string }>;
  onDownloadBridgeAsset: (kind: 'jar' | 'bundle' | 'config', filename: string) => Promise<void>;
}

export function formatUptime(seconds: number): string {
  if (seconds <= 0) return '0s';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

export function OverviewPanel({
  state,
  onPingNode,
  onCheckAllUpdates,
  onUpdatePlugin,
  onNavigate,
  onRevealBridgeToken,
  onDownloadBridgeAsset,
}: OverviewPanelProps) {
  const {
    config,
    status,
    uptimeSeconds,
    lastProbeAt,
    metrics,
    latencyHistory,
    backends,
    players,
    events,
    plugins,
    velocityUpdate,
    lastProbeError,
    bridge,
  } = state;

  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updatingSlug, setUpdatingSlug] = useState<string | null>(null);
  const [copiedItem, setCopiedItem] = useState<'url' | 'token' | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [downloadingKind, setDownloadingKind] = useState<'jar' | 'bundle' | 'config' | null>(null);

  const outdatedPlugins = plugins.filter((p) => p.updateAvailable);
  const hasAnyOutdated = velocityUpdate.outdated || outdatedPlugins.length > 0;

  const handleCopyUrl = async () => {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(bridge.bridgeUrl);
      setCopiedItem('url');
      window.setTimeout(() => setCopiedItem((prev) => (prev === 'url' ? null : prev)), 2000);
    } catch {
      setCopyError('Clipboard unavailable — open Server & Bridge to copy manually.');
    }
  };

  const handleCopyToken = async () => {
    setCopyError(null);
    try {
      const { token } = await onRevealBridgeToken();
      await navigator.clipboard.writeText(token);
      setCopiedItem('token');
      window.setTimeout(() => setCopiedItem((prev) => (prev === 'token' ? null : prev)), 2000);
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Unable to copy bridge token');
    }
  };

  const handleDownload = async (kind: 'jar' | 'bundle' | 'config', filename: string) => {
    setDownloadingKind(kind);
    try {
      await onDownloadBridgeAsset(kind, filename);
    } finally {
      setDownloadingKind(null);
    }
  };

  const statusMeta = {
    online: {
      label: bridge.connected ? 'Managed · Online' : 'Port Reachable',
      color: 'text-emerald-600 dark:text-emerald-400',
      Icon: CheckCircle2,
    },
    pending: { label: 'Awaiting Check', color: 'text-amber-600 dark:text-amber-400', Icon: Clock },
    paused: { label: 'Checks Paused', color: 'text-slate-600 dark:text-slate-400', Icon: PauseCircle },
    unreachable: { label: 'Unreachable', color: 'text-rose-600 dark:text-rose-400', Icon: AlertTriangle },
  }[status];

  const StatusIcon = statusMeta.Icon;
  const capacityPct =
    metrics.maxPlayers > 0
      ? Math.min(100, Math.round((metrics.onlinePlayers / metrics.maxPlayers) * 100))
      : 0;
  const onlineBackendsCount = backends.filter((b) => b.status === 'online').length;
  const backendPlayersTotal = backends.reduce(
    (sum, b) => sum + (b.status !== 'offline' ? b.onlinePlayers : 0),
    0
  );

  return (
    <div className="space-y-6">
      {!bridge.connected && (
        <div className="bg-white dark:bg-[#111724] border border-amber-300/80 dark:border-amber-700/60 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Link2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Pair Your Velocity Server via Management Bridge</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Install <span className="font-mono">VelocityManagerBridge</span> in your Velocity <span className="font-mono">plugins/</span> directory and place <span className="font-mono">config.properties</span> inside <span className="font-mono">plugins/velocitymanager-bridge/</span> to enable full server control (live console, player kick/transfer, plugin deployment, and config reload).
              </p>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('config')}
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Server & Bridge →
            </button>
          </div>

          {copyError && (
            <div className="text-xs text-rose-700 dark:text-rose-300">{copyError}</div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {bridge.hasPrebuiltJar && (
              <button
                type="button"
                disabled={downloadingKind !== null}
                onClick={() => handleDownload('jar', 'velocitymanager-bridge.jar')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingKind === 'jar' ? 'Downloading...' : 'Download Plugin JAR'}
              </button>
            )}
            <button
              type="button"
              disabled={downloadingKind !== null}
              onClick={() => handleDownload('bundle', 'velocitymanager-bridge-kit.zip')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                bridge.hasPrebuiltJar
                  ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              } disabled:opacity-60`}
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingKind === 'bundle' ? 'Packing ZIP...' : 'Download Bridge Kit (.zip)'}
            </button>
            <button
              type="button"
              disabled={downloadingKind !== null}
              onClick={() => handleDownload('config', 'config.properties')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              config.properties
            </button>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              {copiedItem === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedItem === 'url' ? 'Copied URL' : 'Copy Bridge URL'}
            </button>
            <button
              type="button"
              onClick={handleCopyToken}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              {copiedItem === 'token' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedItem === 'token' ? 'Copied Token' : 'Copy Bridge Token'}
            </button>
          </div>
        </div>
      )}

      {lastProbeError && status === 'unreachable' && (
        <div className="flex items-center justify-between gap-4 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              Managed Velocity server unreachable at <span className="font-mono">{config.host}:{config.port}</span>: {lastProbeError}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('config')}
            className="text-xs font-medium text-rose-800 dark:text-rose-200 underline underline-offset-4 hover:text-rose-950 dark:hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Server & Bridge
          </button>
        </div>
      )}

      {/* 4-Column Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>Server Status</span>
            <span className="font-mono">{bridge.connected ? 'Bridge' : 'Health Check'}</span>
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <StatusIcon className={`w-5 h-5 ${statusMeta.color}`} />
            <span className={`text-xl font-semibold ${statusMeta.color}`}>{statusMeta.label}</span>
          </div>
          <div className="mt-3 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums truncate">
            {status === 'online'
              ? `Online ${formatUptime(uptimeSeconds)} · ${config.host}:${config.port}`
              : `${config.host}:${config.port}`}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>Connected Players</span>
            <button
              type="button"
              onClick={() => onNavigate('players')}
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer"
            >
              Manage Players
            </button>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{metrics.onlinePlayers}</span>
            <span className="text-sm text-slate-500">/ {metrics.maxPlayers}</span>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <div className="flex-1 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${capacityPct}%` }}
              />
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">{capacityPct}%</span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>Measured SLP RTT</span>
            <span className="font-mono tabular-nums">
              {latencyHistory.length} {latencyHistory.length === 1 ? 'sample' : 'samples'}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span
              className={`text-2xl font-semibold ${
                metrics.avgLatencyMs > 100
                  ? 'text-rose-600 dark:text-rose-400'
                  : metrics.avgLatencyMs > 60
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {metrics.avgLatencyMs > 0 ? metrics.avgLatencyMs.toFixed(1) : '—'}
            </span>
            {metrics.avgLatencyMs > 0 && (
              <span className="text-sm text-slate-500 dark:text-slate-400">ms</span>
            )}
          </div>
          <div className="mt-3 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            P50 {metrics.p50LatencyMs.toFixed(1)}ms · P95 {metrics.p95LatencyMs.toFixed(1)}ms
          </div>
        </div>

        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>Backend Nodes</span>
            <button
              type="button"
              onClick={() => onNavigate('nodes')}
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer"
            >
              Manage
            </button>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {onlineBackendsCount}
            </span>
            <span className="text-sm text-slate-500">/ {backends.length} online</span>
          </div>
          <div className="mt-3 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            {backends.length === 0
              ? 'No backend nodes added'
              : `${backendPlayersTotal} backend players reported`}
          </div>
        </div>
      </div>

      {/* Focal Anchor: Real-Time Latency Telemetry + Probed Endpoint Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8">
          <LatencyChart data={latencyHistory} isOffline={status === 'paused'} />
        </div>

        <div className="lg:col-span-4 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Velocity Server Snapshot</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
              {config.version || 'Waiting for Velocity bridge or health check'}
            </p>

            <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800/80 text-sm">
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Median RTT (P50)</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {metrics.p50LatencyMs > 0 ? `${metrics.p50LatencyMs.toFixed(1)} ms` : '—'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Tail RTT (P95 / P99)</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {metrics.p95LatencyMs > 0
                    ? `${metrics.p95LatencyMs.toFixed(1)} / ${metrics.p99LatencyMs.toFixed(1)} ms`
                    : '—'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Protocol Version</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {metrics.protocol > 0 ? metrics.protocol : '—'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Tracked Players</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {bridge.connected ? players.length : 'Bridge offline'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Management Bridge</span>
                <span
                  className={`font-medium ${
                    state.bridge.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {state.bridge.connected ? 'Connected' : 'Not Connected'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Last Health Check</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {lastProbeAt
                    ? new Date(lastProbeAt).toLocaleTimeString([], {
                        hour12: false,
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span className="truncate max-w-[210px]">
              {config.motd || 'No MOTD reported'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('config')}
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Server & Bridge
            </button>
          </div>
        </div>
      </div>

      {/* Software & Plugin Update Compliance Section */}
      <section className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            {hasAnyOutdated ? (
              <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Velocity &amp; Plugin Update Status
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {!velocityUpdate.currentVersion
                  ? 'Awaiting Velocity version from bridge or health check'
                  : velocityUpdate.outdated
                  ? 'Velocity server update available'
                  : 'Velocity server is up to date'}{' '}
                ·{' '}
                {plugins.length === 0
                  ? 'No Hangar plugins installed'
                  : outdatedPlugins.length > 0
                  ? `${outdatedPlugins.length} Hangar plugin${outdatedPlugins.length === 1 ? '' : 's'} out of date`
                  : `All ${plugins.length} Hangar plugins up to date`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {velocityUpdate.checkedAt && (
              <span className="hidden sm:inline text-xs font-mono tabular-nums text-slate-500">
                Checked{' '}
                {new Date(velocityUpdate.checkedAt).toLocaleTimeString([], {
                  hour12: false,
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
            <button
              type="button"
              disabled={checkingUpdates}
              onClick={async () => {
                setCheckingUpdates(true);
                try {
                  await onCheckAllUpdates();
                } finally {
                  setCheckingUpdates(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
              {checkingUpdates ? 'Checking...' : 'Check Updates'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800/80">
          {/* Left: Velocity Proxy Core */}
          <div className="lg:col-span-5 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Velocity Proxy Core</span>
                {velocityUpdate.error ? (
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Check unavailable</span>
                ) : !velocityUpdate.currentVersion ? (
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Not checked yet</span>
                ) : /^Velocity\s+1\.\d+/i.test(velocityUpdate.currentVersion) ? (
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Protocol range only</span>
                ) : velocityUpdate.outdated ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    Out of date
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Up to date
                  </span>
                )}
              </div>

              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70 text-xs">
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-slate-600 dark:text-slate-400">Reported Version</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
                    {velocityUpdate.currentVersion || '—'}
                  </span>
                </div>
                {/^Velocity\s+1\.\d+/i.test(velocityUpdate.currentVersion) && (
                  <div className="py-2 text-[11px] text-slate-500 dark:text-slate-400">
                    Public status pings report supported Minecraft client versions, not your Velocity build. Pair the Management Bridge to verify your exact Velocity JAR version.
                  </div>
                )}
                <div className="py-2 flex items-center justify-between gap-3">
                  <span className="text-slate-600 dark:text-slate-400">Latest PaperMC Release</span>
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {velocityUpdate.latestVersion ? `Velocity ${velocityUpdate.latestVersion}` : '—'}
                  </span>
                </div>
                {velocityUpdate.latestBranchVersion &&
                  velocityUpdate.latestBranchVersion !== velocityUpdate.latestVersion && (
                    <div className="py-2 flex items-center justify-between gap-3">
                      <span className="text-slate-600 dark:text-slate-400">Latest Matching Branch</span>
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        Velocity {velocityUpdate.latestBranchVersion}
                      </span>
                    </div>
                  )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <a
                href="https://papermc.io/downloads/velocity"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
              >
                <span>PaperMC Releases</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {/* Right: Installed Hangar Plugins */}
          <div className="lg:col-span-7 p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
                <Package className="w-3.5 h-3.5" />
                <span>Installed Hangar Plugins ({plugins.length})</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('plugins')}
                className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Manage Plugins
              </button>
            </div>

            {plugins.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-600 dark:text-slate-400">
                No Hangar plugins installed yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70 max-h-48 overflow-y-auto">
                {[...plugins]
                  .sort((a, b) => Number(b.updateAvailable) - Number(a.updateAvailable))
                  .map((plugin) => (
                    <div
                      key={plugin.slug}
                      className="py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {plugin.name}
                          </span>
                          <span className="text-slate-500 font-mono tabular-nums">
                            v{plugin.installedVersion}
                            {plugin.updateAvailable && plugin.latestVersion
                              ? ` → v${plugin.latestVersion}`
                              : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {plugin.owner} · {plugin.enabled ? 'Enabled' : 'Disabled'}
                        </div>
                      </div>

                      {plugin.updateAvailable ? (
                        <button
                          type="button"
                          disabled={updatingSlug === plugin.slug}
                          onClick={async () => {
                            setUpdatingSlug(plugin.slug);
                            try {
                              await onUpdatePlugin(plugin.slug);
                            } finally {
                              setUpdatingSlug(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                          {updatingSlug === plugin.slug ? 'Updating...' : 'Update'}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium whitespace-nowrap shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Current
                        </span>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Lower Split: Backend Routing Table + Live Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Registered Backend Servers</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('nodes')}
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Servers
            </button>
          </div>

          {backends.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No backend servers registered yet. Add downstream servers or connect Management Bridge to import servers from Velocity.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-5 font-medium">Server</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium text-right">Players</th>
                    <th className="py-2.5 px-3 font-medium text-right">RTT</th>
                    <th className="py-2.5 px-5 font-medium text-right">Probe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                  {backends.map((node) => (
                    <tr key={node.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors">
                      <td className="py-3 px-5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{node.name}</div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          {node.host}:{node.port}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`text-xs font-medium ${
                            node.status === 'online'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : node.status === 'degraded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {node.status === 'online' ? 'Online' : node.status === 'degraded' ? 'Degraded' : 'Offline'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {node.onlinePlayers}/{node.maxPlayers}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {node.status === 'offline' ? '—' : `${node.latencyMs.toFixed(1)} ms`}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => onPingNode(node.id)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/70 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                        >
                          Ping
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Live Event Stream</h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">{events.length} events</span>
          </div>

          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70 max-h-72 overflow-y-auto">
            {events.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No events recorded yet.
              </div>
            ) : (
              events.slice(0, 14).map((evt) => (
                <div key={evt.id} className="px-5 py-2.5 text-xs flex items-start gap-3">
                  <span className="font-mono tabular-nums text-slate-500 shrink-0 pt-0.5">
                    {new Date(evt.timestamp).toLocaleTimeString([], {
                      hour12: false,
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                  <div className="min-w-0 flex-1">
                    <span
                      className={`font-medium mr-1.5 ${
                        evt.severity === 'success'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : evt.severity === 'warning'
                          ? 'text-amber-600 dark:text-amber-400'
                          : evt.severity === 'error'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-sky-600 dark:text-sky-400'
                      }`}
                    >
                      {evt.category.charAt(0).toUpperCase() + evt.category.slice(1)} ·
                    </span>
                    <span className="text-slate-700 dark:text-slate-300 break-words">{evt.message}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
