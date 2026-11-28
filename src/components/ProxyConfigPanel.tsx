import { useState } from 'react';
import { Power, RefreshCw, RotateCcw } from 'lucide-react';
import type { ProxyConfig, ProxyStatus, TelemetryMode } from '../types/velocity';

interface ProxyConfigPanelProps {
  config: ProxyConfig;
  status: ProxyStatus;
  onUpdateConfig: (patch: Partial<ProxyConfig>) => Promise<unknown>;
  onProxyAction: (action: 'reload' | 'restart' | 'start' | 'stop') => Promise<unknown>;
}

const PUBLIC_TEST_TARGETS = [
  { label: 'Hypixel Network', host: 'mc.hypixel.net', port: 25565 },
  { label: 'CubeCraft Games', host: 'play.cubecraft.net', port: 25565 },
  { label: 'Local Velocity Default', host: '127.0.0.1', port: 25577 },
];

export function ProxyConfigPanel({
  config,
  status,
  onUpdateConfig,
  onProxyAction,
}: ProxyConfigPanelProps) {
  const [name, setName] = useState(config.name);
  const [mode, setMode] = useState<TelemetryMode>(config.mode);
  const [host, setHost] = useState(config.host);
  const [port, setPort] = useState(String(config.port));
  const [probeIntervalMs, setProbeIntervalMs] = useState(String(config.probeIntervalMs));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onUpdateConfig({
        name,
        mode,
        host,
        port: Number(port),
        probeIntervalMs: Number(probeIntervalMs),
      });
      setFeedback({
        type: 'success',
        text:
          mode === 'external'
            ? `Live TCP SLP probe active against ${host}:${port}.`
            : `Switched to managed local Velocity cluster (${name}).`,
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

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Proxy Target & Lifecycle</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Point VelocityManager at a live Velocity proxy via Minecraft TCP Server List Ping (SLP) or
          operate the managed local proxy cluster.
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

      {/* Telemetry Mode & Target Configuration */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-6 space-y-5 shadow-xs dark:shadow-none"
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
            Telemetry Source Mode
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setMode('managed')}
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                mode === 'managed'
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-500/50 text-slate-900 dark:text-slate-100'
                  : 'bg-slate-50 dark:bg-[#0A0E17] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="text-sm font-semibold">Managed Local Velocity Cluster</div>
              <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Full stateful proxy topology with 4 backend servers, player transfers, and Netty metrics.
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('external');
                if (Number(probeIntervalMs) < 5000) {
                  setProbeIntervalMs('5000');
                }
              }}
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                mode === 'external'
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-500/50 text-slate-900 dark:text-slate-100'
                  : 'bg-slate-50 dark:bg-[#0A0E17] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="text-sm font-semibold">External Velocity Proxy (Live TCP SLP)</div>
              <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Probes any reachable Velocity or Minecraft server over TCP on a safe 5s+ cadence.
              </div>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Proxy Label</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              WebSocket Probe Interval
            </label>
            <select
              value={probeIntervalMs}
              onChange={(e) => setProbeIntervalMs(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums cursor-pointer"
            >
              {mode === 'managed' && (
                <>
                  <option value="1000">1000 ms (1s)</option>
                  <option value="1500">1500 ms (1.5s)</option>
                  <option value="2500">2500 ms (2.5s)</option>
                </>
              )}
              <option value="5000">5000 ms (5s — Safe SLP)</option>
              <option value="10000">10000 ms (10s)</option>
              <option value="15000">15000 ms (15s)</option>
            </select>
            {mode === 'external' && (
              <p className="text-[11px] text-slate-500 mt-1">
                Minimum 5s interval enforced to avoid connection throttling on monitored servers.
              </p>
            )}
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
              placeholder="mc.example.net"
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

        {mode === 'external' && (
          <div className="pt-1">
            <div className="text-xs text-slate-600 dark:text-slate-400 mb-2">Quick SLP Probe Presets</div>
            <div className="flex flex-wrap gap-2">
              {PUBLIC_TEST_TARGETS.map((preset) => (
                <button
                  key={preset.host + preset.port}
                  type="button"
                  onClick={() => {
                    setHost(preset.host);
                    setPort(String(preset.port));
                  }}
                  className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0A0E17] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-lg transition-colors cursor-pointer"
                >
                  {preset.label} ({preset.host}:{preset.port})
                </button>
              ))}
            </div>
          </div>
        )}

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

      {/* Proxy Lifecycle Actions */}
      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs dark:shadow-none">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Proxy Process Control</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Send administrative lifecycle commands to the active Velocity proxy instance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onProxyAction('reload')}
            disabled={status === 'offline'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reload velocity.toml
          </button>

          <button
            type="button"
            onClick={() => onProxyAction('restart')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restart Proxy
          </button>

          {status === 'offline' ? (
            <button
              type="button"
              onClick={() => onProxyAction('start')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" />
              Start Proxy
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onProxyAction('stop')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-500 dark:bg-rose-600/80 dark:hover:bg-rose-600 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" />
              Stop Proxy
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
