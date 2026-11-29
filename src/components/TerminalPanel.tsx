import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, Trash2 } from 'lucide-react';
import type { ConsoleLogEntry, ConsoleLogLevel, ProxyStatus } from '../types/velocity';

interface TerminalPanelProps {
  logs: ConsoleLogEntry[];
  status: ProxyStatus;
  proxyName: string;
  bridgeConnected: boolean;
  onRunCommand: (command: string) => Promise<unknown>;
  onClearLogs: () => Promise<unknown>;
}

const LOCAL_QUICK_COMMANDS = [
  'help',
  'glist',
  'ping',
  'velocity info',
  'velocity plugins',
  'clear',
];

const BRIDGE_QUICK_COMMANDS = [
  'velocity info',
  'velocity plugins',
  'velocity reload',
  'glist',
  'ping',
  'clear',
];

export function TerminalPanel({
  logs,
  status,
  proxyName,
  bridgeConnected,
  onRunCommand,
  onClearLogs,
}: TerminalPanelProps) {
  const quickCommands = bridgeConnected ? BRIDGE_QUICK_COMMANDS : LOCAL_QUICK_COMMANDS;
  const [commandInput, setCommandInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [levelFilter, setLevelFilter] = useState<'ALL' | ConsoleLogLevel>('ALL');
  const [search, setSearch] = useState('');
  const [followOutput, setFollowOutput] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const logViewportRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q) ||
        entry.level.toLowerCase().includes(q)
      );
    });
  }, [logs, levelFilter, search]);

  useEffect(() => {
    if (!followOutput || !logViewportRef.current) return;
    logViewportRef.current.scrollTop = logViewportRef.current.scrollHeight;
  }, [filteredLogs, followOutput]);

  const execute = async (cmdText: string) => {
    const trimmed = cmdText.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onRunCommand(trimmed);
      setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 40));
      setHistoryIdx(-1);
      setCommandInput('');
    } finally {
      setSubmitting(false);
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    execute(commandInput);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(historyIdx + 1, history.length - 1);
      setHistoryIdx(nextIdx);
      setCommandInput(history[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommandInput('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setCommandInput(history[nextIdx]);
      }
    }
  };

  const formatTimestamp = (ts: number) =>
    new Date(ts).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  const levelColor = (level: ConsoleLogLevel) => {
    switch (level) {
      case 'WARN':
        return 'text-amber-600 dark:text-amber-400';
      case 'ERROR':
        return 'text-rose-600 dark:text-rose-400';
      case 'CMD':
        return 'text-emerald-600 dark:text-emerald-400';
      default:
        return 'text-sky-600 dark:text-sky-400';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Velocity Server Console</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {bridgeConnected
              ? 'Connected directly to '
              : 'Local diagnostics for '}
            <span className="font-mono text-slate-800 dark:text-slate-300">{proxyName}</span>
            {bridgeConnected
              ? ' via Management Bridge — run any Velocity command.'
              : ' (pair Management Bridge under Server & Bridge to execute live Velocity console commands).'}
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
          <span>
            State:{' '}
            <span
              className={
                status === 'online'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : status === 'pending' || status === 'paused'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-rose-600 dark:text-rose-400'
              }
            >
              {status}
            </span>
          </span>
          <span>·</span>
          <span>{logs.length} lines</span>
        </div>
      </div>

      {/* Filter & Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs by keyword or source..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg">
            {(['ALL', 'INFO', 'WARN', 'ERROR', 'CMD'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  levelFilter === lvl
                    ? 'bg-slate-900 dark:bg-slate-800 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {lvl === 'ALL' ? 'All' : lvl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFollowOutput((v) => !v)}
            className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              followOutput
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-white dark:bg-[#111724] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {followOutput ? 'Auto-Scroll On' : 'Auto-Scroll Off'}
          </button>

          <button
            type="button"
            onClick={() => onClearLogs()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#111724] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Terminal Viewport + Command Prompt */}
      <div className="bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col shadow-xs dark:shadow-none">
        <div
          ref={logViewportRef}
          className="h-[430px] overflow-y-auto p-4 font-mono text-xs leading-6 space-y-0.5 select-text"
        >
          {filteredLogs.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500">
              No console log entries match the active filter.
            </div>
          ) : (
            filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 px-2 py-0.5 rounded hover:bg-slate-200/50 dark:hover:bg-slate-900/60"
              >
                <span className="text-slate-500 tabular-nums shrink-0">
                  [{formatTimestamp(entry.timestamp)}]
                </span>
                <span className={`font-semibold w-12 shrink-0 ${levelColor(entry.level)}`}>
                  [{entry.level}]
                </span>
                <span className="text-slate-500 dark:text-slate-400 shrink-0">[{entry.source}]:</span>
                <span
                  className={`break-words whitespace-pre-wrap min-w-0 flex-1 ${
                    entry.level === 'CMD'
                      ? 'text-emerald-700 dark:text-emerald-300 font-medium'
                      : entry.level === 'ERROR'
                      ? 'text-rose-700 dark:text-rose-200'
                      : entry.level === 'WARN'
                      ? 'text-amber-800 dark:text-amber-200'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {entry.message}
                </span>
              </div>
            ))
          )}
        </div>

        {/* Quick Commands Bar */}
        <div className="px-4 py-2 bg-slate-100/80 dark:bg-[#0D131F] border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500 mr-1">Quick run:</span>
          {quickCommands.map((cmd) => (
            <button
              key={cmd}
              type="button"
              disabled={submitting}
              onClick={() => execute(cmd)}
              className="px-2.5 py-1 text-xs font-mono bg-white dark:bg-[#0A0E17] hover:bg-slate-200/70 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {cmd}
            </button>
          ))}
        </div>

        {/* Command Input Form */}
        <form
          onSubmit={handleSubmit}
          className="px-4 py-3 bg-white dark:bg-[#111724] border-t border-slate-200 dark:border-slate-800 flex items-center gap-3"
        >
          <span className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400 select-none">&gt;</span>
          <input
            ref={inputRef}
            type="text"
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              bridgeConnected
                ? 'Execute any Velocity server command (e.g. "velocity reload", "glist", "send <player> <server>")'
                : 'Enter local diagnostic command (e.g. "help", "ping", "velocity info") — pair Bridge for full console'
            }
            className="flex-1 bg-transparent text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!commandInput.trim() || submitting}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CornerDownLeft className="w-3.5 h-3.5" />
            Run
          </button>
        </form>
      </div>
    </div>
  );
}
