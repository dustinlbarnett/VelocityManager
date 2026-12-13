import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Server,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BackendServer,
  BridgeStatus,
  ConfigBackupPayload,
  ProxyConfig,
  ProxyStatus,
  SqliteStorageStats,
} from '../types/velocity';
import { parseConfigBackupFile } from '../utils/backupParser';
import { formatVersionDisplay, isBetaVersion } from '../utils/appVersion';

interface ProxyConfigPanelProps {
  appVersion: string;
  proxyConfigured: boolean;
  config: ProxyConfig;
  status: ProxyStatus;
  bridge: BridgeStatus;
  backends: BackendServer[];
  nodeBridgeUrl: string;
  hasPrebuiltNodeJar: boolean;
  latestNodeBridgeVersion: string;
  telemetryStorage: {
    sqliteEnabled: boolean;
    retentionHours: number;
  };
  onOpenAddVelocityWizard: () => void;
  onUpdateConfig: (patch: Partial<ProxyConfig>) => Promise<unknown>;
  onProbeNow: () => Promise<unknown>;
  onSetMonitoringPaused: (paused: boolean) => Promise<unknown>;
  onDownloadBackup: () => Promise<string>;
  onRestoreBackup: (
    backup: ConfigBackupPayload
  ) => Promise<{ ok: boolean; restoredBackends: number }>;
  onReloadProxy: () => Promise<unknown>;
  onShutdownProxy: (reason?: string) => Promise<unknown>;
  onRevealBridgeToken: () => Promise<{ token: string; bridgeUrl: string }>;
  onRotateBridgeToken: () => Promise<{
    ok: boolean;
    bridge: BridgeStatus;
    token: string;
    bridgeUrl: string;
  }>;
  onDownloadBridgeAsset: (kind: 'jar' | 'bundle' | 'config', filename: string) => Promise<void>;
  onDownloadNodeBridgeAsset: (
    nodeId: string,
    kind: 'jar' | 'bundle' | 'config',
    filename: string
  ) => Promise<void>;
  onOpenNodeSetupInServers: (nodeId?: string) => void;
  onFetchSqliteStats: () => Promise<SqliteStorageStats>;
  onUpdateSqliteStorage: (patch: { sqliteEnabled?: boolean; retentionHours?: number }) => Promise<{
    ok: boolean;
    telemetryStorage: { sqliteEnabled: boolean; retentionHours: number };
    stats: SqliteStorageStats;
  }>;
  onClearSqliteHistory: (
    serverId?: string
  ) => Promise<{ ok: boolean; deleted: number; stats: SqliteStorageStats }>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProxyConfigPanel({
  appVersion,
  proxyConfigured,
  config,
  status,
  bridge,
  backends,
  nodeBridgeUrl,
  hasPrebuiltNodeJar,
  latestNodeBridgeVersion,
  telemetryStorage,
  onOpenAddVelocityWizard,
  onUpdateConfig,
  onProbeNow,
  onSetMonitoringPaused,
  onDownloadBackup,
  onRestoreBackup,
  onReloadProxy,
  onShutdownProxy,
  onRevealBridgeToken,
  onRotateBridgeToken,
  onDownloadBridgeAsset,
  onDownloadNodeBridgeAsset,
  onOpenNodeSetupInServers,
  onFetchSqliteStats,
  onUpdateSqliteStorage,
  onClearSqliteHistory,
}: ProxyConfigPanelProps) {
  const [name, setName] = useState(config.name);
  const [host, setHost] = useState(config.host);
  const [port, setPort] = useState(String(config.port));
  const [probeIntervalMs, setProbeIntervalMs] = useState(String(config.probeIntervalMs));
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [stagedBackup, setStagedBackup] = useState<{
    fileName: string;
    payload: ConfigBackupPayload;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Management Bridge state
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealingToken, setRevealingToken] = useState(false);
  const [confirmRotateToken, setConfirmRotateToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [copiedField, setCopiedField] = useState<'url' | 'token' | 'node-url' | null>(null);
  const [downloadingAsset, setDownloadingAsset] = useState<'jar' | 'bundle' | 'config' | 'node-jar' | null>(null);
  const [reloadingProxy, setReloadingProxy] = useState(false);
  const [confirmShutdown, setConfirmShutdown] = useState(false);
  const [shutdownReason, setShutdownReason] = useState('');
  const [shuttingDownProxy, setShuttingDownProxy] = useState(false);

  // SQLite Latency & Statistics Storage state
  const [sqliteEnabledInput, setSqliteEnabledInput] = useState(telemetryStorage.sqliteEnabled);
  const [retentionHoursInput, setRetentionHoursInput] = useState(
    String(telemetryStorage.retentionHours)
  );
  const [sqliteStats, setSqliteStats] = useState<SqliteStorageStats | null>(null);
  const [loadingSqliteStats, setLoadingSqliteStats] = useState(false);
  const [savingSqliteConfig, setSavingSqliteConfig] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setName(config.name);
    setHost(config.host);
    setPort(String(config.port));
    setProbeIntervalMs(String(config.probeIntervalMs));
  }, [config.name, config.host, config.port, config.probeIntervalMs]);

  useEffect(() => {
    setSqliteEnabledInput(telemetryStorage.sqliteEnabled);
    setRetentionHoursInput(String(telemetryStorage.retentionHours));
  }, [telemetryStorage.sqliteEnabled, telemetryStorage.retentionHours]);

  useEffect(() => {
    let cancelled = false;
    setLoadingSqliteStats(true);
    onFetchSqliteStats()
      .then((stats) => {
        if (!cancelled) setSqliteStats(stats);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingSqliteStats(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onFetchSqliteStats]);

  const copyText = async (value: string, field: 'url' | 'token' | 'node-url') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Clipboard write failed in browser context. Copy the value manually.',
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onUpdateConfig({
        name,
        host,
        port: Number(port),
        probeIntervalMs: Number(probeIntervalMs),
      });
      setFeedback({
        type: 'success',
        text: `Live TCP SLP monitoring configured for ${host}:${port}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update proxy target',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleProbeNow = async () => {
    setProbing(true);
    setFeedback(null);
    try {
      await onProbeNow();
      setFeedback({
        type: 'success',
        text: `Completed live TCP SLP probe for ${config.host}:${config.port}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Probe failed',
      });
    } finally {
      setProbing(false);
    }
  };

  const handleTogglePaused = async () => {
    setTogglingPause(true);
    setFeedback(null);
    try {
      const nextPaused = status !== 'paused';
      await onSetMonitoringPaused(nextPaused);
      setFeedback({
        type: 'success',
        text: nextPaused
          ? `Paused background TCP SLP polling for ${config.host}:${config.port}.`
          : `Resumed background TCP SLP polling for ${config.host}:${config.port}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update monitoring state',
      });
    } finally {
      setTogglingPause(false);
    }
  };

  const handleToggleRevealToken = async () => {
    if (revealedToken) {
      setRevealedToken(null);
      return;
    }
    setRevealingToken(true);
    setFeedback(null);
    try {
      const res = await onRevealBridgeToken();
      setRevealedToken(res.token);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reveal bridge token',
      });
    } finally {
      setRevealingToken(false);
    }
  };

  const handleCopyToken = async () => {
    if (revealedToken) {
      await copyText(revealedToken, 'token');
      return;
    }
    setRevealingToken(true);
    try {
      const res = await onRevealBridgeToken();
      setRevealedToken(res.token);
      await copyText(res.token, 'token');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to fetch bridge token',
      });
    } finally {
      setRevealingToken(false);
    }
  };

  const handleRotateToken = async () => {
    setRotatingToken(true);
    setFeedback(null);
    try {
      const res = await onRotateBridgeToken();
      setRevealedToken(res.token);
      setConfirmRotateToken(false);
      setFeedback({
        type: 'success',
        text: 'Rotated bridge authentication token. Update plugins/velocitymanager-bridge/config.properties on Velocity to reconnect.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rotate bridge token',
      });
    } finally {
      setRotatingToken(false);
    }
  };

  const handleDownloadAsset = async (kind: 'jar' | 'bundle' | 'config', filename: string) => {
    setDownloadingAsset(kind);
    setFeedback(null);
    try {
      await onDownloadBridgeAsset(kind, filename);
      setFeedback({
        type: 'success',
        text: `Downloaded ${filename}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to download ${filename}`,
      });
    } finally {
      setDownloadingAsset(null);
    }
  };

  const handleReloadProxy = async () => {
    setReloadingProxy(true);
    setFeedback(null);
    try {
      await onReloadProxy();
      setFeedback({
        type: 'success',
        text: 'Reloaded Velocity configuration via Management Bridge.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reload Velocity configuration',
      });
    } finally {
      setReloadingProxy(false);
    }
  };

  const handleConfirmShutdown = async () => {
    setShuttingDownProxy(true);
    setFeedback(null);
    try {
      await onShutdownProxy(shutdownReason.trim() || undefined);
      setConfirmShutdown(false);
      setShutdownReason('');
      setFeedback({
        type: 'success',
        text: 'Issued graceful shutdown command to Velocity proxy.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to shut down Velocity proxy',
      });
    } finally {
      setShuttingDownProxy(false);
    }
  };

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    setFeedback(null);
    try {
      const filename = await onDownloadBackup();
      setFeedback({
        type: 'success',
        text: `Downloaded configuration backup (${filename}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to export configuration backup',
      });
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    try {
      const parsed = await parseConfigBackupFile(file);
      setStagedBackup({ fileName: file.name, payload: parsed });
    } catch (err) {
      setStagedBackup(null);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to read backup file',
      });
    }
  };

  const handleConfirmRestore = async () => {
    if (!stagedBackup) return;
    setRestoringBackup(true);
    setFeedback(null);
    try {
      const res = await onRestoreBackup(stagedBackup.payload);
      setFeedback({
        type: 'success',
        text: stagedBackup.payload.proxy
          ? `Restored proxy target "${stagedBackup.payload.proxy.name}" (${stagedBackup.payload.proxy.host}:${stagedBackup.payload.proxy.port}) and ${res.restoredBackends} backend node${res.restoredBackends === 1 ? '' : 's'}.`
          : `Restored ${res.restoredBackends} Minecraft server${res.restoredBackends === 1 ? '' : 's'} (no Velocity proxy).`,
      });
      setStagedBackup(null);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to restore configuration backup',
      });
    } finally {
      setRestoringBackup(false);
    }
  };

  const connectedNodeServers = backends.filter((b) => b.nodeBridge?.connected);
  const connectedNodeBridges = connectedNodeServers.length;
  const outdatedNodeBridges = connectedNodeServers.filter((b) => b.nodeBridge?.updateAvailable);

  const handleDownloadNodeJar = async () => {
    if (backends.length === 0) return;
    setDownloadingAsset('node-jar');
    setFeedback(null);
    try {
      await onDownloadNodeBridgeAsset(backends[0].id, 'jar', 'velocitymanager-node-bridge.jar');
      setFeedback({
        type: 'success',
        text: 'Downloaded velocitymanager-node-bridge.jar.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to download Node Bridge JAR',
      });
    } finally {
      setDownloadingAsset(null);
    }
  };

  const handleRefreshSqliteStats = async () => {
    setLoadingSqliteStats(true);
    try {
      const stats = await onFetchSqliteStats();
      setSqliteStats(stats);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to refresh SQLite statistics',
      });
    } finally {
      setLoadingSqliteStats(false);
    }
  };

  const handleSaveSqliteConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSqliteConfig(true);
    setFeedback(null);
    try {
      const res = await onUpdateSqliteStorage({
        sqliteEnabled: sqliteEnabledInput,
        retentionHours: Number(retentionHoursInput),
      });
      setSqliteStats(res.stats);
      setFeedback({
        type: 'success',
        text: res.telemetryStorage.sqliteEnabled
          ? `SQLite telemetry storage active (${res.telemetryStorage.retentionHours}h retention).`
          : 'SQLite telemetry persistence paused — Overview uses the 1-minute live memory buffer.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update SQLite storage settings',
      });
    } finally {
      setSavingSqliteConfig(false);
    }
  };

  const handleConfirmClearSqliteHistory = async () => {
    setClearingHistory(true);
    setFeedback(null);
    try {
      const res = await onClearSqliteHistory('all');
      setSqliteStats(res.stats);
      setConfirmClearHistory(false);
      setFeedback({
        type: 'success',
        text: `Cleared ${res.deleted} stored latency ${res.deleted === 1 ? 'sample' : 'samples'} from SQLite.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear SQLite history',
      });
    } finally {
      setClearingHistory(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Server &amp; Bridge Settings</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Configure companion bridge plugins for both Velocity proxies (<span className="font-mono">VelocityManagerBridge</span>) and standard Minecraft servers (<span className="font-mono">VelocityManagerNodeBridge</span>), along with health checks and configuration backups.
        </p>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Velocity Management Bridge */}
      {!proxyConfigured ? (
        <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs dark:shadow-none">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Velocity Proxy &amp; Management Bridge
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              No Velocity proxy has been added yet. Add a Velocity proxy to configure health monitoring, download <span className="font-mono">VelocityManagerBridge</span>, and pair remote proxy controls.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAddVelocityWizard}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Server className="w-3.5 h-3.5" />
            Add Velocity Proxy
          </button>
        </div>
      ) : (
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5 shadow-xs dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Velocity Management Bridge
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Install the lightweight <span className="font-mono">VelocityManagerBridge</span> companion plugin on your Velocity 3.3+ server for authenticated console execution, player kick/transfer, live backend sync, automatic plugin JAR deployment, and config reloads.
            </p>
          </div>

          <div className="text-right shrink-0">
            <div className="inline-flex items-center gap-2 text-xs font-medium">
              <span
                className={`w-2 h-2 shrink-0 ${
                  bridge.connected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span
                className={
                  bridge.connected
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }
              >
                {bridge.connected ? 'Bridge Connected' : 'Awaiting Bridge Connection'}
              </span>
            </div>
            {bridge.connected ? (
              <div className="space-y-0.5 mt-0.5">
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {bridge.proxyVersion || 'Velocity'} · {bridge.remoteServerCount} servers ·{' '}
                  {bridge.remotePlugins.length} plugins
                </div>
                {bridge.updateAvailable ? (
                  <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                    <ArrowUpCircle className="w-3 h-3 shrink-0" />
                    <span>
                      Plugin v{bridge.pluginVersion ?? 'unknown'} → v{bridge.latestPluginVersion} available
                    </span>
                  </div>
                ) : bridge.pluginVersion ? (
                  <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>Plugin v{bridge.pluginVersion} · Up to date</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                Bundled plugin: v{bridge.latestPluginVersion}
              </div>
            )}
          </div>
        </div>

        {/* Connection URL & Token */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Bridge WebSocket URL
              </span>
              <button
                type="button"
                onClick={() => copyText(bridge.bridgeUrl, 'url')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
              >
                {copiedField === 'url' ? (
                  <>
                    <Check className="w-3 h-3" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy URL
                  </>
                )}
              </button>
            </div>
            <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
              {bridge.bridgeUrl}
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                <KeyRound className="w-3 h-3" />
                Bridge Secret Token
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={revealingToken}
                  onClick={handleToggleRevealToken}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  {revealedToken ? (
                    <>
                      <EyeOff className="w-3 h-3" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="w-3 h-3" />
                      Reveal
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={revealingToken}
                  onClick={handleCopyToken}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                >
                  {copiedField === 'token' ? (
                    <>
                      <Check className="w-3 h-3" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRotateToken((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Rotate
                </button>
              </div>
            </div>
            <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
              {revealedToken ?? bridge.tokenMasked}
            </div>
          </div>
        </div>

        {confirmRotateToken && (
          <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                Rotating the bridge token immediately disconnects the active Velocity companion plugin until you update{' '}
                <span className="font-mono">plugins/velocitymanager-bridge/config.properties</span>.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={rotatingToken}
                onClick={() => setConfirmRotateToken(false)}
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rotatingToken}
                onClick={handleRotateToken}
                className="px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white cursor-pointer"
              >
                {rotatingToken ? 'Rotating...' : 'Confirm Rotate'}
              </button>
            </div>
          </div>
        )}

        {bridge.connected && bridge.updateAvailable && (
          <div className="p-3.5 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              A newer <span className="font-mono">VelocityManagerBridge</span> release is bundled (
              <span className="font-mono tabular-nums">
                v{bridge.pluginVersion ?? 'unknown'} → v{bridge.latestPluginVersion}
              </span>
              ). Download the updated {bridge.hasPrebuiltJar ? 'plugin JAR or Bridge Kit' : 'Bridge Kit'} below and restart Velocity to apply it.
            </span>
          </div>
        )}

        {/* Companion Plugin Downloads & Lifecycle Controls */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Companion Plugin Files
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {bridge.hasPrebuiltJar && (
                <button
                  type="button"
                  disabled={downloadingAsset !== null}
                  onClick={() => handleDownloadAsset('jar', 'velocitymanager-bridge.jar')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingAsset === 'jar' ? 'Downloading...' : 'Download Plugin JAR'}
                </button>
              )}

              <button
                type="button"
                disabled={downloadingAsset !== null}
                onClick={() => handleDownloadAsset('bundle', 'velocitymanager-bridge-kit.zip')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  bridge.hasPrebuiltJar
                    ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                } disabled:opacity-60`}
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingAsset === 'bundle' ? 'Packing ZIP...' : 'Download Bridge Kit (.zip)'}
              </button>

              <button
                type="button"
                disabled={downloadingAsset !== null}
                onClick={() => handleDownloadAsset('config', 'config.properties')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingAsset === 'config' ? 'Exporting...' : 'Download config.properties'}
              </button>
            </div>
            {!bridge.hasPrebuiltJar && (
              <p className="text-[11px] text-slate-500">
                Bridge Kit (.zip) includes full Java source, Maven build file, and pre-filled <span className="font-mono">config.properties</span> (prebuilt JAR is also included in Docker images).
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Server Lifecycle
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!bridge.connected || reloadingProxy}
                onClick={handleReloadProxy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reloadingProxy ? 'animate-spin' : ''}`} />
                {reloadingProxy ? 'Reloading...' : 'Reload Velocity'}
              </button>

              <button
                type="button"
                disabled={!bridge.connected || shuttingDownProxy}
                onClick={() => setConfirmShutdown((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/30 text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                Graceful Shutdown
              </button>
            </div>
          </div>
        </div>

        {confirmShutdown && bridge.connected && (
          <div className="p-4 bg-rose-50 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/60 space-y-3">
            <div className="flex items-start gap-2 text-xs text-rose-900 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>
                Gracefully shut down the connected Velocity server? Connected players will be disconnected with the optional reason below.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={shutdownReason}
                onChange={(e) => setShutdownReason(e.target.value)}
                placeholder="Optional shutdown reason (e.g. Server maintenance restart)"
                className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-white dark:bg-[#0A0E17] border border-rose-200 dark:border-rose-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
              />
              <button
                type="button"
                disabled={shuttingDownProxy}
                onClick={() => {
                  setConfirmShutdown(false);
                  setShutdownReason('');
                }}
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={shuttingDownProxy}
                onClick={handleConfirmShutdown}
                className="px-3.5 py-1.5 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white cursor-pointer"
              >
                {shuttingDownProxy ? 'Shutting Down...' : 'Confirm Shutdown'}
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Standard Minecraft Server Node Bridge */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5 shadow-xs dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Minecraft Server Node Bridge
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Install <span className="font-mono">VelocityManagerNodeBridge</span> on Paper, Spigot, Purpur, or Folia servers for live console streaming, remote command execution, and upcoming backend plugin management. Each server receives its own scoped token and pre-filled <span className="font-mono">config.yml</span> inside the <span className="font-medium">Servers</span> tab.
            </p>
          </div>

          <div className="text-right shrink-0">
            <div className="inline-flex items-center gap-2 text-xs font-medium">
              <span
                className={`w-2 h-2 shrink-0 ${
                  connectedNodeBridges > 0 ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                }`}
              />
              <span
                className={
                  connectedNodeBridges > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400'
                }
              >
                <span className="font-mono tabular-nums">{connectedNodeBridges}</span> /{' '}
                <span className="font-mono tabular-nums">{backends.length}</span> Nodes Connected
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Per-server tokens managed in Servers
            </div>
            {connectedNodeBridges > 0 ? (
              outdatedNodeBridges.length > 0 ? (
                <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums mt-0.5">
                  <ArrowUpCircle className="w-3 h-3 shrink-0" />
                  <span>
                    {outdatedNodeBridges.length} {outdatedNodeBridges.length === 1 ? 'node' : 'nodes'} outdated (latest v{latestNodeBridgeVersion})
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>All connected nodes v{latestNodeBridgeVersion} · Up to date</span>
                </div>
              )
            ) : (
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                Bundled plugin: v{latestNodeBridgeVersion}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Node Bridge WebSocket URL
              </span>
              <button
                type="button"
                onClick={() => copyText(nodeBridgeUrl, 'node-url')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
              >
                {copiedField === 'node-url' ? (
                  <>
                    <Check className="w-3 h-3" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy URL
                  </>
                )}
              </button>
            </div>
            <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
              {nodeBridgeUrl}
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Registered Minecraft Servers
              </div>
              <div className="text-xs text-slate-700 dark:text-slate-300 mt-1">
                {backends.length === 0
                  ? 'Add servers to generate Node Bridge kits and tokens.'
                  : `${backends.length} server${backends.length === 1 ? '' : 's'} ready for per-node pairing.`}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenNodeSetupInServers(backends[0]?.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Manage in Servers</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {hasPrebuiltNodeJar && backends.length > 0 && (
              <button
                type="button"
                disabled={downloadingAsset !== null}
                onClick={handleDownloadNodeJar}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingAsset === 'node-jar'
                  ? 'Downloading...'
                  : 'Download Node Bridge JAR'}
              </button>
            )}

            {backends.slice(0, 4).map((node) => {
              const nodeOutdated = Boolean(node.nodeBridge?.connected && node.nodeBridge.updateAvailable);
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onOpenNodeSetupInServers(node.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                    nodeOutdated
                      ? 'bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 border-amber-300 dark:border-amber-800/70 text-amber-800 dark:text-amber-200'
                      : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 shrink-0 ${
                      nodeOutdated
                        ? 'bg-amber-500'
                        : node.nodeBridge?.connected
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                    }`}
                  />
                  <span className="font-mono">{node.name}</span>
                  {nodeOutdated ? (
                    <span className="font-mono tabular-nums text-[11px] text-amber-700 dark:text-amber-300">
                      v{node.nodeBridge?.pluginVersion ?? '?'} → v{node.nodeBridge?.latestPluginVersion}
                    </span>
                  ) : (
                    <span>Setup</span>
                  )}
                </button>
              );
            })}
          </div>

          <span className="text-[11px] text-slate-500">
            Supports Paper, Spigot, Purpur, and Folia 1.18+
          </span>
        </div>
      </div>

      {/* Managed Velocity Server Endpoint */}
      {proxyConfigured && (
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5 shadow-xs dark:shadow-none"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Managed Velocity Server Endpoint
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Address and health check interval for your Velocity server.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Server Label</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="velocity-proxy"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Health Check Interval
            </label>
            <select
              value={probeIntervalMs}
              onChange={(e) => setProbeIntervalMs(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums cursor-pointer"
            >
              <option value="5000">5000 ms (5s — Default)</option>
              <option value="10000">10000 ms (10s)</option>
              <option value="15000">15000 ms (15s)</option>
              <option value="30000">30000 ms (30s)</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Minimum 5s interval enforced to avoid unnecessary socket churn.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Velocity Host / IP
            </label>
            <input
              type="text"
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="127.0.0.1"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Velocity Port</label>
            <input
              type="number"
              required
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
          >
            {saving ? 'Applying...' : 'Save & Apply Server'}
          </button>
        </div>
      </form>
      )}

      {/* Health Probe Control */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs dark:shadow-none">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Health & Latency Checks</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Run an immediate latency check against your configured servers or pause background RTT checks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={probing || (!proxyConfigured && backends.length === 0)}
            onClick={handleProbeNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            {probing ? 'Checking...' : 'Check Now'}
          </button>

          <button
            type="button"
            disabled={togglingPause}
            onClick={handleTogglePaused}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              status === 'paused'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300'
            }`}
          >
            {status === 'paused' ? (
              <>
                <Play className="w-3.5 h-3.5" />
                Resume Checks
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause Checks
              </>
            )}
          </button>
        </div>
      </div>

      {/* Latency & Statistics Storage (SQLite) */}
      <form
        onSubmit={handleSaveSqliteConfig}
        className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5 shadow-xs dark:shadow-none"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Latency &amp; Statistics Storage (SQLite)
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Store latency samples across your Velocity proxy and every registered Minecraft server in a local SQLite database (<span className="font-mono">data/velocitymanager-stats.db</span>) with extensible metric tables for future server statistics.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 text-xs font-medium shrink-0">
            <span
              className={`w-2 h-2 shrink-0 ${
                telemetryStorage.sqliteEnabled ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
              }`}
            />
            <span
              className={
                telemetryStorage.sqliteEnabled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400'
              }
            >
              {telemetryStorage.sqliteEnabled ? 'SQLite Recording Active' : 'Paused (1m Memory Only)'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-3.5 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Persist Latency History in SQLite
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Enables 15m, 1h, 24h, and 7d server charts on Overview.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sqliteEnabledInput}
              onClick={() => setSqliteEnabledInput((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center transition-colors cursor-pointer ${
                sqliteEnabledInput ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform bg-white transition-transform ${
                  sqliteEnabledInput ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              History Retention Window
            </label>
            <select
              value={retentionHoursInput}
              onChange={(e) => setRetentionHoursInput(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-emerald-500 cursor-pointer"
            >
              <option value="1">1 Hour</option>
              <option value="6">6 Hours</option>
              <option value="24">24 Hours (1 Day — Default)</option>
              <option value="72">72 Hours (3 Days)</option>
              <option value="168">168 Hours (7 Days)</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Older samples are automatically pruned in the background.
            </p>
          </div>
        </div>

        {/* Live SQLite Database Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Stored Samples</div>
            <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {sqliteStats ? sqliteStats.sampleCount.toLocaleString() : loadingSqliteStats ? '...' : '0'}
            </div>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Tracked Servers</div>
            <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {sqliteStats ? sqliteStats.serverCount : loadingSqliteStats ? '...' : '0'}
            </div>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Database Size</div>
            <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {sqliteStats ? formatBytes(sqliteStats.dbSizeBytes) : loadingSqliteStats ? '...' : '0 B'}
            </div>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Oldest Sample</div>
            <div className="mt-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
              {sqliteStats?.oldestTimestamp
                ? new Date(sqliteStats.oldestTimestamp).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour12: false,
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'No samples'}
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingSqliteStats}
              onClick={handleRefreshSqliteStats}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSqliteStats ? 'animate-spin' : ''}`} />
              Refresh Stats
            </button>

            <button
              type="button"
              disabled={clearingHistory || (sqliteStats?.sampleCount ?? 0) === 0}
              onClick={() => setConfirmClearHistory((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/30 text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear History
            </button>
          </div>

          <button
            type="submit"
            disabled={savingSqliteConfig}
            className="px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingSqliteConfig ? 'Saving...' : 'Save Storage Settings'}
          </button>
        </div>

        {confirmClearHistory && (
          <div className="p-3.5 bg-rose-50 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-rose-900 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>
                Delete all stored latency history from SQLite across all servers? New samples will continue recording if SQLite storage remains enabled.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={clearingHistory}
                onClick={() => setConfirmClearHistory(false)}
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingHistory}
                onClick={handleConfirmClearSqliteHistory}
                className="px-3 py-1.5 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white cursor-pointer"
              >
                {clearingHistory ? 'Clearing...' : 'Confirm Clear'}
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Configuration Backup & Restore */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4 shadow-xs dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-lg">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Configuration Backup & Restore
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Download your proxy target and backend nodes as a JSON backup, or restore a saved
              configuration. Administrator credentials and bridge secret tokens are not included in backups.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleBackupFileSelected}
              className="hidden"
            />

            <button
              type="button"
              disabled={downloadingBackup}
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingBackup ? 'Exporting...' : 'Download Backup'}
            </button>

            <button
              type="button"
              disabled={restoringBackup}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Restore Backup
            </button>
          </div>
        </div>

        {stagedBackup && (
          <div className="p-4 bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">Ready to restore: {stagedBackup.fileName}</span>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {stagedBackup.payload.proxy
                  ? `Proxy: ${stagedBackup.payload.proxy.name} (${stagedBackup.payload.proxy.host}:${stagedBackup.payload.proxy.port} · ${stagedBackup.payload.proxy.probeIntervalMs / 1000}s)`
                  : 'Proxy: None'} · Backends: {stagedBackup.payload.backends.length}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => setStagedBackup(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={handleConfirmRestore}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {restoringBackup ? 'Restoring...' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Application & Bundled Version Info */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 shadow-xs dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                About VelocityManager
              </h2>
              {isBetaVersion(appVersion) && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                  Beta
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Current release build and bundled companion bridge plugin versions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Dashboard &amp; API</div>
              <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {formatVersionDisplay(appVersion)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Velocity Bridge</div>
              <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {formatVersionDisplay(bridge.latestPluginVersion)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Minecraft Node Bridge</div>
              <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {formatVersionDisplay(latestNodeBridgeVersion)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

