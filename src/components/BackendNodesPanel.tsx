import { useState } from 'react';
import { Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import type { BackendServer } from '../types/velocity';

interface BackendNodesPanelProps {
  backends: BackendServer[];
  onAddNode: (input: {
    name: string;
    host: string;
    port: number;
    maxPlayers: number;
    isExternalProbe: boolean;
  }) => Promise<unknown>;
  onPingNode: (id: string) => Promise<unknown>;
  onRemoveNode: (id: string) => Promise<unknown>;
}

export function BackendNodesPanel({
  backends,
  onAddNode,
  onPingNode,
  onRemoveNode,
}: BackendNodesPanelProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('25565');
  const [maxPlayers, setMaxPlayers] = useState('120');
  const [isExternalProbe, setIsExternalProbe] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await onAddNode({
        name,
        host,
        port: Number(port),
        maxPlayers: Number(maxPlayers),
        isExternalProbe,
      });
      setName('');
      setHost('');
      setPort('25565');
      setShowAddForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to register node');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePing = async (id: string) => {
    setBusyId(id);
    try {
      await onPingNode(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Backend Server Nodes</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Monitor downstream Paper, Folia, or external Minecraft servers behind Velocity routing.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          {showAddForm ? 'Close Form' : 'Add Backend Node'}
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Register Backend Server</h2>
            <span className="text-xs text-slate-600 dark:text-slate-400">Supports live TCP Server List Ping (SLP)</span>
          </div>

          {formError && (
            <div className="text-sm text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-lg px-3 py-2">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Server ID</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. dungeons-01"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Host / IP</label>
              <input
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="e.g. play.example.net"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Port</label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Max Slots</label>
              <input
                type="number"
                min={1}
                max={10000}
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isExternalProbe}
                onChange={(e) => setIsExternalProbe(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0A0E17] text-emerald-600 focus:ring-emerald-500"
              />
              Probe live via Minecraft TCP Server List Ping (SLP)
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/70 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors cursor-pointer"
              >
                {submitting ? 'Probing...' : 'Register & Probe'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden">
        {backends.length === 0 ? (
          <div className="p-10 text-center">
            <Server className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm text-slate-800 dark:text-slate-300 font-medium">No backend nodes configured</p>
            <p className="text-xs text-slate-500 mt-1">
              Add a Paper or Folia backend server to route players and inspect latency.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Node</th>
                  <th className="py-3 px-3 font-medium">Endpoint</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-3 font-medium">Engine / Version</th>
                  <th className="py-3 px-3 font-medium text-right">Players</th>
                  <th className="py-3 px-3 font-medium text-right">Latency</th>
                  <th className="py-3 px-3 font-medium text-right">TPS</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                {backends.map((node) => (
                  <tr key={node.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors">
                    <td className="py-3.5 px-5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{node.name}</div>
                      <div className="text-xs text-slate-500 truncate max-w-[200px]">
                        {node.lastError ? node.lastError : node.motd}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      {node.host}:{node.port}
                      <div className="text-[11px] text-slate-500">
                        {node.isExternalProbe ? 'Live TCP SLP' : 'Managed Cluster'}
                      </div>
                    </td>
                    <td className="py-3.5 px-3">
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
                    <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300">{node.version}</td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {node.onlinePlayers} / {node.maxPlayers}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {node.status === 'offline' ? '—' : `${node.latencyMs.toFixed(1)} ms`}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {node.isExternalProbe ? '—' : node.tps.toFixed(1)}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handlePing(node.id)}
                          disabled={busyId === node.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${busyId === node.id ? 'animate-spin' : ''}`} />
                          Ping
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveNode(node.id)}
                          aria-label={`Remove ${node.name}`}
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
