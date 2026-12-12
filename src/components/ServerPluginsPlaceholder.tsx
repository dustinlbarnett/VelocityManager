import { ArrowRight, Link2, Package, Server } from 'lucide-react';
import type { BackendServer } from '../types/velocity';

interface ServerPluginsPlaceholderProps {
  backends: BackendServer[];
  onSwitchToVelocityPlugins: () => void;
  onNavigateToServers: () => void;
  onNavigateToBridgeSettings: () => void;
}

export function ServerPluginsPlaceholder({
  backends,
  onSwitchToVelocityPlugins,
  onNavigateToServers,
  onNavigateToBridgeSettings,
}: ServerPluginsPlaceholderProps) {
  const connectedCount = backends.filter((b) => b.nodeBridge?.connected).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Minecraft Server Plugins
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Per-server Paper, Spigot, Purpur, and Folia plugin management is planned for this workspace.
          </p>
        </div>

        <button
          type="button"
          onClick={onSwitchToVelocityPlugins}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white dark:bg-[#111724] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Package className="w-3.5 h-3.5" />
          Open Velocity Plugins (Hangar)
        </button>
      </div>

      <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-8 sm:p-10 text-center space-y-5">
        <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400">
          <Package className="w-6 h-6" />
        </div>

        <div className="max-w-lg mx-auto space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Coming Soon
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Minecraft Server Plugin Management Not Yet Implemented
          </h2>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            This section is reserved for browsing, installing, toggling, and updating Paper, Spigot, Purpur, and Folia plugins across your registered Minecraft servers over <span className="font-mono">VelocityManagerNodeBridge</span>. Right now, <span className="font-mono tabular-nums">{connectedCount}</span> of <span className="font-mono tabular-nums">{backends.length}</span> registered Minecraft servers have Node Bridge connected for live console streaming.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={onSwitchToVelocityPlugins}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Manage Velocity Plugins (Hangar)</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onNavigateToServers}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Server className="w-3.5 h-3.5" />
            View Servers ({backends.length})
          </button>

          <button
            type="button"
            onClick={onNavigateToBridgeSettings}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
            Server &amp; Bridge Settings
          </button>
        </div>
      </div>
    </div>
  );
}
