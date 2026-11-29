import { useEffect, useState } from 'react';
import { Pause, Play, RefreshCw } from 'lucide-react';
import type { ProxyConfig, ProxyStatus } from '../types/velocity';

interface ProxyConfigPanelProps {
  config: ProxyConfig;
  status: ProxyStatus;
  onUpdateConfig: (patch: Partial<ProxyConfig>) => Promise<unknown>;
  onProbeNow: () => Promise<unknown>;
  onSetMonitoringPaused: (paused: boolean) => Promise<unknown>;
}

export function ProxyConfigPanel({
  config,
  status,
  onUpdateConfig,
  onProbeNow,
  onSetMonitoringPaused,
}: ProxyConfigPanelProps) {
  const [name, setName] = useState(config.name);
  const [host, setHost] = useState(config.host);
  const [port, setPort] = useState(String(config.port));
  const [probeIntervalMs, setProbeIntervalMs] = useState(String(config.probeIntervalMs));
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    setName(config.name);
    setHost(config.host);
    setPort(String(config.port));
    setProbeIntervalMs(String(config.probeIntervalMs));
  }, [config.name, config.host, config.port, config.probeIntervalMs]);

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

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Proxy Target Configuration</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Configure the live Velocity or Minecraft server endpoint monitored via TCP Server List Ping (SLP).
        </p>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Target Configuration */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-6 space-y-5 shadow-xs dark:shadow-none"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Proxy Label</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="velocity-proxy"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              TCP SLP Probe Interval
            </label>
            <select
              value={probeIntervalMs}
              onChange={(e) => setProbeIntervalMs(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums cursor-pointer"
            >
              <option value="5000">5000 ms (5s — Minimum Safe SLP)</option>
              <option value="10000">10000 ms (10s)</option>
              <option value="15000">15000 ms (15s)</option>
              <option value="30000">30000 ms (30s)</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Minimum 5s interval enforced to avoid connection throttling on monitored servers.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Proxy Host / Address
            </label>
            <input
              type="text"
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="127.0.0.1"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Proxy Port</label>
            <input
              type="number"
              required
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors cursor-pointer"
          >
            {saving ? 'Applying...' : 'Save & Apply Target'}
          </button>
        </div>
      </form>

      {/* Telemetry Polling Control */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs dark:shadow-none">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Telemetry Polling Control</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Run an immediate TCP SLP handshake or pause automatic background polling.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={probing}
            onClick={handleProbeNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            {probing ? 'Probing...' : 'Probe Now'}
          </button>

          <button
            type="button"
            disabled={togglingPause}
            onClick={handleTogglePaused}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              status === 'paused'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300'
            }`}
          >
            {status === 'paused' ? (
              <>
                <Play className="w-3.5 h-3.5" />
                Resume Polling
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause Polling
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
