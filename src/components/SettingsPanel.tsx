import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BridgeStatus,
  ConfigBackupPayload,
  ProxyStatus,
  SqliteStorageStats,
} from '../types/velocity';
import { parseConfigBackupFile } from '../utils/backupParser';
import { formatVersionDisplay, isBetaVersion } from '../utils/appVersion';

interface SettingsPanelProps {
  appVersion: string;
  proxyConfigured: boolean;
  backendsCount: number;
  proxyStatus: ProxyStatus;
  bridge: BridgeStatus;
  latestNodeBridgeVersion: string;
  telemetryStorage: {
    sqliteEnabled: boolean;
    retentionHours: number;
  };
  onProbeNow: () => Promise<unknown>;
  onSetMonitoringPaused: (paused: boolean) => Promise<unknown>;
  onDownloadBackup: () => Promise<string>;
  onRestoreBackup: (
    backup: ConfigBackupPayload
  ) => Promise<{ ok: boolean; restoredBackends: number }>;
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

export function SettingsPanel({
  appVersion,
  proxyConfigured,
  backendsCount,
  proxyStatus,
  bridge,
  latestNodeBridgeVersion,
  telemetryStorage,
  onProbeNow,
  onSetMonitoringPaused,
  onDownloadBackup,
  onRestoreBackup,
  onFetchSqliteStats,
  onUpdateSqliteStorage,
  onClearSqliteHistory,
}: SettingsPanelProps) {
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

  const handleProbeNow = async () => {
    setProbing(true);
    setFeedback(null);
    try {
      await onProbeNow();
      setFeedback({
        type: 'success',
        text: 'Completed live TCP SLP health check across configured servers.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Health check failed',
      });
    } finally {
      setProbing(false);
    }
  };

  const handleTogglePaused = async () => {
    setTogglingPause(true);
    setFeedback(null);
    try {
      const nextPaused = proxyStatus !== 'paused';
      await onSetMonitoringPaused(nextPaused);
      setFeedback({
        type: 'success',
        text: nextPaused
          ? 'Paused background TCP SLP polling across monitored servers.'
          : 'Resumed background TCP SLP polling across monitored servers.',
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
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Settings</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Manage fleet-wide health checks, SQLite latency history retention, JSON configuration backups, and bundled component versions.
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

      {/* Health Probe Control */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Health &amp; Latency Checks
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Run an immediate latency check against your configured servers or pause background RTT checks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={probing || (!proxyConfigured && backendsCount === 0)}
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
              proxyStatus === 'paused'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300'
            }`}
          >
            {proxyStatus === 'paused' ? (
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
        className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5"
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
              Store latency samples across your Velocity proxy and every registered Minecraft server in a local SQLite database (<span className="font-mono">data/velocitymanager-stats.db</span>) with extensible metric tables for server statistics.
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
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-lg">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Configuration Backup &amp; Restore
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Download your proxy target and backend nodes as a JSON backup, or restore a saved configuration. Administrator credentials and bridge secret tokens are not included in backups.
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
                  : 'Proxy: None'}{' '}
                · Backends: {stagedBackup.payload.backends.length}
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
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 p-6">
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
