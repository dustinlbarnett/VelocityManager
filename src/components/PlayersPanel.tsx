import { useMemo, useState } from 'react';
import { Search, Users } from 'lucide-react';
import type { BackendServer, ConnectedPlayer } from '../types/velocity';

interface PlayersPanelProps {
  players: ConnectedPlayer[];
  backends: BackendServer[];
  onTransferPlayer: (uuid: string, server: string) => Promise<unknown>;
  onKickPlayer: (uuid: string) => Promise<unknown>;
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m`;
  return '<1m';
}

export function PlayersPanel({
  players,
  backends,
  onTransferPlayer,
  onKickPlayer,
}: PlayersPanelProps) {
  const [search, setSearch] = useState('');
  const [serverFilter, setServerFilter] = useState('all');
  const [busyUuid, setBusyUuid] = useState<string | null>(null);

  const availableServers = useMemo(
    () => backends.filter((b) => b.status !== 'offline'),
    [backends]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players
      .filter((p) => {
        if (serverFilter !== 'all' && p.server !== serverFilter) return false;
        if (!q) return true;
        return (
          p.username.toLowerCase().includes(q) ||
          p.server.toLowerCase().includes(q) ||
          p.region.toLowerCase().includes(q) ||
          p.clientBrand.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));
  }, [players, search, serverFilter]);

  const handleTransfer = async (uuid: string, target: string) => {
    setBusyUuid(uuid);
    try {
      await onTransferPlayer(uuid, target);
    } finally {
      setBusyUuid(null);
    }
  };

  const handleKick = async (uuid: string) => {
    setBusyUuid(uuid);
    try {
      await onKickPlayer(uuid);
    } finally {
      setBusyUuid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Connected Players</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Live session roster streamed over WebSocket with instant backend transfer and disconnect controls.
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
          <span className="text-sm text-slate-900 dark:text-slate-200">{players.length}</span> active{' '}
          {players.length === 1 ? 'session' : 'sessions'} · Syncs every 10s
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
            placeholder="Filter by username, client, or region..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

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
            All Nodes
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
      </div>

      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <Users className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No matching players online</p>
            <p className="text-xs text-slate-500 mt-1">
              {players.length === 0
                ? 'Waiting for players to connect to the Velocity proxy.'
                : 'Clear or adjust your search filter to see connected players.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Player</th>
                  <th className="py-3 px-3 font-medium">Server</th>
                  <th className="py-3 px-3 font-medium">Client</th>
                  <th className="py-3 px-3 font-medium">Region</th>
                  <th className="py-3 px-3 font-medium text-right">Latency</th>
                  <th className="py-3 px-3 font-medium text-right">Session</th>
                  <th className="py-3 px-5 font-medium text-right">Routing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {filtered.map((player) => (
                  <tr key={player.uuid} className="hover:bg-slate-50 dark:hover:bg-slate-800/25 transition-colors">
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{player.username}</div>
                      <div className="text-[11px] font-mono text-slate-500">{player.uuid.slice(0, 13)}…</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-700 dark:text-slate-200">{player.server}</td>
                    <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">{player.clientBrand}</td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-600 dark:text-slate-400">{player.region}</td>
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
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                      {formatDuration(Date.now() - player.connectedAt)}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <div className="inline-flex items-center gap-2">
                        {availableServers.length > 1 && (
                          <select
                            aria-label={`Transfer ${player.username} to server`}
                            value={player.server}
                            disabled={busyUuid === player.uuid}
                            onChange={(e) => handleTransfer(player.uuid, e.target.value)}
                            className="px-2 py-1 text-xs bg-slate-50 dark:bg-[#0A0E17] border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
                          >
                            {availableServers.map((b) => (
                              <option key={b.id} value={b.name}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          disabled={busyUuid === player.uuid}
                          onClick={() => handleKick(player.uuid)}
                          className="px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:text-white bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-transparent hover:bg-rose-600 dark:hover:bg-rose-600/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Kick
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
