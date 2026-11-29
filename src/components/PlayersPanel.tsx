import { useMemo, useState } from 'react';
import { Search, Users } from 'lucide-react';
import type { BackendServer, ConnectedPlayer } from '../types/velocity';

interface PlayersPanelProps {
  players: ConnectedPlayer[];
  backends: BackendServer[];
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m`;
  return '<1m';
}

export function PlayersPanel({ players, backends }: PlayersPanelProps) {
  const [search, setSearch] = useState('');
  const [serverFilter, setServerFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players
      .filter((p) => {
        if (serverFilter !== 'all' && p.server !== serverFilter) return false;
        if (!q) return true;
        return (
          p.username.toLowerCase().includes(q) ||
          p.uuid.toLowerCase().includes(q) ||
          p.server.toLowerCase().includes(q) ||
          p.protocolVersion.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));
  }, [players, search, serverFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Sampled Players (SLP)</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Live player sample reported by the target Velocity proxy&apos;s Minecraft Server List Ping response.
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
          <span className="text-sm text-slate-900 dark:text-slate-200">{players.length}</span> sampled{' '}
          {players.length === 1 ? 'player' : 'players'} · Syncs every 10s
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by username, UUID, or protocol..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {backends.length > 0 && (
          <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => setServerFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                serverFilter === 'all'
                  ? 'bg-slate-900 dark:bg-slate-800 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              All Endpoints
            </button>
            {backends.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setServerFilter(b.name)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  serverFilter === b.name
                    ? 'bg-slate-900 dark:bg-slate-800 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {b.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <Users className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No sampled players reported</p>
            <p className="text-xs text-slate-500 mt-1">
              {players.length === 0
                ? 'Waiting for a reachable Velocity proxy that includes a player sample in its SLP response.'
                : 'Clear or adjust your search filter to see sampled players.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Player</th>
                  <th className="py-3 px-3 font-medium">Endpoint</th>
                  <th className="py-3 px-3 font-medium">Protocol</th>
                  <th className="py-3 px-3 font-medium text-right">Endpoint RTT</th>
                  <th className="py-3 px-5 font-medium text-right">Observed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {filtered.map((player) => (
                  <tr key={player.uuid} className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors">
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{player.username}</div>
                      <div className="text-[11px] font-mono text-slate-500">{player.uuid}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-700 dark:text-slate-200">{player.server}</td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-600 dark:text-slate-300">{player.protocolVersion}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                      <span
                        className={
                          player.latencyMs > 90
                            ? 'text-rose-600 dark:text-rose-400'
                            : player.latencyMs > 50
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {player.latencyMs} ms
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                      {formatDuration(Date.now() - player.firstSeenAt)}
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
