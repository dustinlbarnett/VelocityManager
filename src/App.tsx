import { useState } from 'react';
import {
  Activity,
  Menu,
  Moon,
  Package,
  RefreshCw,
  Server,
  Sliders,
  Sun,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { useVelocitySocket } from './hooks/useVelocitySocket';
import { useTheme } from './hooks/useTheme';
import { OverviewPanel } from './components/OverviewPanel';
import { BackendNodesPanel } from './components/BackendNodesPanel';
import { PlayersPanel } from './components/PlayersPanel';
import { HangarPluginsPanel } from './components/HangarPluginsPanel';
import { ProxyConfigPanel } from './components/ProxyConfigPanel';
import { TerminalPanel } from './components/TerminalPanel';

type NavTab = 'overview' | 'nodes' | 'players' | 'plugins' | 'terminal' | 'config';

export default function App() {
  const {
    state,
    wsState,
    actionError,
    clearError,
    probeNow,
    setMonitoringPaused,
    updateProxyConfig,
    addBackendNode,
    pingBackendNode,
    removeBackendNode,
    installPlugin,
    togglePlugin,
    updatePlugin,
    checkPluginUpdates,
    uninstallPlugin,
    sendConsoleCommand,
    clearConsoleLogs,
    checkAllUpdates,
  } = useVelocitySocket();

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [probingNow, setProbingNow] = useState(false);
  const { theme, toggleTheme } = useTheme();

  const navItems: Array<{ id: NavTab; label: string; Icon: typeof Activity; count?: number }> = [
    { id: 'overview', label: 'Overview', Icon: Activity },
    { id: 'nodes', label: 'Backend Nodes', Icon: Server, count: state?.backends.length },
    { id: 'players', label: 'Players', Icon: Users, count: state?.metrics.onlinePlayers },
    { id: 'plugins', label: 'Hangar Plugins', Icon: Package, count: state?.plugins.length },
    { id: 'terminal', label: 'Terminal', Icon: Terminal, count: state?.logs.length },
    { id: 'config', label: 'Proxy Target', Icon: Sliders },
  ];

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label ?? 'Overview';

  const selectTab = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const handleProbeNow = async () => {
    setProbingNow(true);
    try {
      await probeNow();
    } finally {
      setProbingNow(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0A0E17] text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Mobile Header Drawer Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 dark:bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-[#0D131F] border-r border-slate-200 dark:border-slate-800/90 flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="h-16 px-6 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              VelocityManager
            </span>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map(({ id, label, Icon, count }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/12 dark:text-emerald-300'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </span>
                  {count !== undefined && (
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        active ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
          <div className="font-medium text-slate-800 dark:text-slate-300 truncate">
            {state?.config.name || 'Velocity Proxy'}
          </div>
          <div className="font-mono tabular-nums text-slate-500 truncate">
            {state ? `${state.config.host}:${state.config.port}` : 'Connecting...'}
          </div>
          <div className="pt-1 flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                wsState === 'connected'
                  ? 'bg-emerald-500'
                  : wsState === 'connecting'
                  ? 'bg-amber-500'
                  : 'bg-rose-500'
              }`}
            />
            <span>
              {wsState === 'connected'
                ? 'WebSocket Connected'
                : wsState === 'connecting'
                ? 'WebSocket Connecting'
                : 'Reconnecting Stream'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, action controls on right */}
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0A0E17]/95 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm whitespace-nowrap truncate">
              <span className="text-slate-500">Velocity Proxy</span>
              <span className="text-slate-400 dark:text-slate-600">/</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {wsState === 'connected'
                ? state?.status === 'paused'
                  ? 'Paused'
                  : `Live · ${(state?.config.probeIntervalMs ?? 5000) / 1000}s`
                : 'Syncing...'}
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#111724] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-600" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleProbeNow}
              disabled={!state || probingNow}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probingNow ? 'animate-spin' : ''}`} />
              Probe Now
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {actionError && (
            <div className="mb-6 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-sm text-rose-800 dark:text-rose-200">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={clearError}
                className="text-rose-500 dark:text-slate-400 hover:text-rose-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {!state ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5 h-28 animate-pulse"
                  />
                ))}
              </div>
              <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl h-80 animate-pulse" />
            </div>
          ) : activeTab === 'overview' ? (
            <OverviewPanel
              state={state}
              onPingNode={pingBackendNode}
              onCheckAllUpdates={checkAllUpdates}
              onUpdatePlugin={updatePlugin}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          ) : activeTab === 'nodes' ? (
            <BackendNodesPanel
              backends={state.backends}
              onAddNode={addBackendNode}
              onPingNode={pingBackendNode}
              onRemoveNode={removeBackendNode}
            />
          ) : activeTab === 'players' ? (
            <PlayersPanel
              players={state.players}
              backends={state.backends}
            />
          ) : activeTab === 'plugins' ? (
            <HangarPluginsPanel
              installedPlugins={state.plugins}
              onInstallPlugin={installPlugin}
              onTogglePlugin={togglePlugin}
              onUpdatePlugin={updatePlugin}
              onCheckUpdates={checkPluginUpdates}
              onUninstallPlugin={uninstallPlugin}
            />
          ) : activeTab === 'terminal' ? (
            <TerminalPanel
              logs={state.logs}
              status={state.status}
              proxyName={state.config.name}
              onRunCommand={sendConsoleCommand}
              onClearLogs={clearConsoleLogs}
            />
          ) : (
            <ProxyConfigPanel
              config={state.config}
              status={state.status}
              onUpdateConfig={updateProxyConfig}
              onProbeNow={probeNow}
              onSetMonitoringPaused={setMonitoringPaused}
            />
          )}
        </main>
      </div>
    </div>
  );
}
