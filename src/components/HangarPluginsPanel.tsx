import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Download,
  ExternalLink,
  Package,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BridgeRemotePlugin,
  HangarProjectSummary,
  HangarVersionInfo,
  InstalledPlugin,
} from '../types/velocity';

interface HangarPluginsPanelProps {
  authToken: string | null;
  onUnauthorized?: () => void;
  installedPlugins: InstalledPlugin[];
  bridgeConnected: boolean;
  remotePlugins: BridgeRemotePlugin[];
  onInstallPlugin: (slug: string, version?: string) => Promise<unknown>;
  onTogglePlugin: (slug: string, enabled: boolean) => Promise<unknown>;
  onUpdatePlugin: (slug: string) => Promise<unknown>;
  onCheckUpdates: () => Promise<unknown>;
  onUninstallPlugin: (slug: string) => Promise<unknown>;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function PluginAvatar({ url, name }: { url: string | null; name: string }) {
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return (
      <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 flex items-center justify-center text-sm font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
        {name.slice(0, 2).toUpperCase()}
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={`${name} plugin icon`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-10 h-10 rounded-lg object-cover bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 shrink-0"
    />
  );
}

const CATEGORIES = [
  { id: 'all', label: 'All Categories' },
  { id: 'admin_tools', label: 'Admin Tools' },
  { id: 'chat', label: 'Chat' },
  { id: 'economy', label: 'Economy' },
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'world_management', label: 'World' },
  { id: 'misc', label: 'Misc' },
];

export function HangarPluginsPanel({
  authToken,
  onUnauthorized,
  installedPlugins,
  bridgeConnected,
  remotePlugins,
  onInstallPlugin,
  onTogglePlugin,
  onUpdatePlugin,
  onCheckUpdates,
  onUninstallPlugin,
}: HangarPluginsPanelProps) {
  const [activeView, setActiveView] = useState<'installed' | 'browse'>('installed');
  const [installedQuery, setInstalledQuery] = useState('');
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  // Hangar Registry state
  const [hangarQuery, setHangarQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('-downloads');
  const [offset, setOffset] = useState(0);
  const [projects, setProjects] = useState<HangarProjectSummary[]>([]);
  const [totalProjects, setTotalProjects] = useState(0);
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [registryError, setRegistryError] = useState<string | null>(null);

  // Action & Versions modal state
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [pluginActionMessage, setPluginActionMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [versionsModalProject, setVersionsModalProject] = useState<{
    slug: string;
    name: string;
  } | null>(null);
  const [versionsList, setVersionsList] = useState<HangarVersionInfo[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  const searchAbortRef = useRef<AbortController | null>(null);
  const versionsAbortRef = useRef<AbortController | null>(null);

  // Debounce Hangar search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(hangarQuery);
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [hangarQuery]);

  const fetchHangarProjects = useCallback(async () => {
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setLoadingRegistry(true);
    setRegistryError(null);
    try {
      const params = new URLSearchParams({
        sort,
        limit: '12',
        offset: String(offset),
      });
      if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
      if (category !== 'all') params.set('category', category);

      const res = await fetch(`/api/hangar/projects?${params.toString()}`, {
        signal: controller.signal,
        credentials: 'same-origin',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to load Hangar registry (${res.status})`);
      }
      setProjects(data.projects || []);
      setTotalProjects(data.total || 0);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setRegistryError(err instanceof Error ? err.message : 'Unable to reach hangar.papermc.io');
    } finally {
      if (searchAbortRef.current === controller) {
        setLoadingRegistry(false);
      }
    }
  }, [authToken, category, debouncedQuery, offset, onUnauthorized, sort]);

  useEffect(() => {
    if (activeView === 'browse') {
      fetchHangarProjects();
    }
    return () => {
      searchAbortRef.current?.abort();
    };
  }, [activeView, fetchHangarProjects]);

  useEffect(() => {
    return () => {
      versionsAbortRef.current?.abort();
    };
  }, []);

  const installedBySlug = useMemo(() => {
    const map = new Map<string, InstalledPlugin>();
    for (const p of installedPlugins) {
      map.set(p.slug.toLowerCase(), p);
    }
    return map;
  }, [installedPlugins]);

  const filteredInstalled = useMemo(() => {
    const q = installedQuery.trim().toLowerCase();
    if (!q) return installedPlugins;
    return installedPlugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.owner.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [installedPlugins, installedQuery]);

  const openVersionsModal = async (slug: string, name: string) => {
    versionsAbortRef.current?.abort();
    const controller = new AbortController();
    versionsAbortRef.current = controller;

    setVersionsModalProject({ slug, name });
    setVersionsList([]);
    setLoadingVersions(true);
    try {
      const res = await fetch(`/api/hangar/projects/${encodeURIComponent(slug)}/versions`, {
        signal: controller.signal,
        credentials: 'same-origin',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to fetch versions');
      setVersionsList(data.versions || []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPluginActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load Hangar versions',
      });
      setVersionsModalProject(null);
    } finally {
      if (versionsAbortRef.current === controller) {
        setLoadingVersions(false);
      }
    }
  };

  const handleInstall = async (slug: string, version?: string) => {
    setBusySlug(slug);
    setPluginActionMessage(null);
    try {
      await onInstallPlugin(slug, version);
      setPluginActionMessage({
        type: 'success',
        text: version
          ? `Downloaded and installed ${slug} v${version} from Hangar.`
          : `Downloaded and installed latest Velocity build of ${slug} from Hangar.`,
      });
      setVersionsModalProject(null);
    } catch (err) {
      setPluginActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to install ${slug}`,
      });
    } finally {
      setBusySlug(null);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    setPluginActionMessage(null);
    try {
      await onCheckUpdates();
      setPluginActionMessage({
        type: 'success',
        text: 'Synchronized version manifests with hangar.papermc.io.',
      });
    } catch (err) {
      setPluginActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Update check failed',
      });
    } finally {
      setCheckingUpdates(false);
    }
  };

  const outdatedCount = installedPlugins.filter((p) => p.updateAvailable).length;

  return (
    <div className="space-y-6">
      {/* Header & Segmented Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Hangar Plugin Manager</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Install, update, and toggle Velocity proxy plugins directly from{' '}
            <a
              href="https://hangar.papermc.io/?platform=VELOCITY"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 underline underline-offset-4"
            >
              hangar.papermc.io
            </a>
            .
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveView('installed')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'installed'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Installed ({installedPlugins.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveView('browse')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'browse'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Browse Hangar Registry
          </button>
        </div>
      </div>

      {pluginActionMessage && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
            pluginActionMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{pluginActionMessage.text}</span>
          <button
            type="button"
            onClick={() => setPluginActionMessage(null)}
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeView === 'installed' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={installedQuery}
                onChange={(e) => setInstalledQuery(e.target.value)}
                placeholder="Filter installed Velocity plugins..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-3">
              {outdatedCount > 0 && (
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  {outdatedCount} update{outdatedCount === 1 ? '' : 's'} available
                </span>
              )}
              <button
                type="button"
                disabled={checkingUpdates}
                onClick={handleCheckUpdates}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white dark:bg-[#111724] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
                {checkingUpdates ? 'Checking Hangar...' : 'Check Updates'}
              </button>
            </div>
          </div>

          <div className="px-4 py-2.5 rounded-lg bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                bridgeConnected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span>
              {bridgeConnected
                ? "Management Bridge connected — Hangar installs, toggles, updates, and uninstalls sync directly to Velocity's plugins directory."
                : 'Management Bridge not connected — plugins are staged locally in /data/plugins. Pair the companion plugin under Server & Bridge to push JARs directly to Velocity.'}
            </span>
          </div>

          <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
            {filteredInstalled.length === 0 ? (
              <div className="p-10 text-center">
                <Package className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {installedPlugins.length === 0
                    ? 'No Velocity plugins installed yet'
                    : 'No installed plugins match your filter'}
                </p>
                <p className="text-xs text-slate-500 mt-1 mb-4">
                  Browse the Hangar registry to download Velocity-compatible JAR builds.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveView('browse')}
                  className="px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors cursor-pointer"
                >
                  Browse Hangar Registry
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
                {filteredInstalled.map((plugin) => (
                  <div
                    key={plugin.slug}
                    className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/20 transition-colors"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <PluginAvatar url={plugin.avatarUrl} name={plugin.name} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{plugin.name}</h3>
                          <span className="text-xs text-slate-600 dark:text-slate-400">
                            by {plugin.owner} · {plugin.category.replace('_', ' ')}
                          </span>
                          <a
                            href={plugin.hangarUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${plugin.name} on Hangar`}
                            className="text-slate-400 dark:text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-1">
                          {plugin.description}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-500">
                          <span className="text-slate-700 dark:text-slate-300">v{plugin.installedVersion}</span>
                          <span>·</span>
                          <span>{plugin.fileName}{plugin.enabled ? '' : '.disabled'}</span>
                          <span>·</span>
                          <span>{formatBytes(plugin.sizeBytes)}</span>
                          {plugin.sha256Hash && (
                            <>
                              <span>·</span>
                              <span>sha256:{plugin.sha256Hash.slice(0, 10)}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {plugin.updateAvailable && plugin.latestVersion && (
                        <button
                          type="button"
                          disabled={busySlug === plugin.slug}
                          onClick={async () => {
                            setBusySlug(plugin.slug);
                            try {
                              await onUpdatePlugin(plugin.slug);
                              setPluginActionMessage({
                                type: 'success',
                                text: `Updated ${plugin.name} to v${plugin.latestVersion}.`,
                              });
                            } catch (err) {
                              setPluginActionMessage({
                                type: 'error',
                                text: err instanceof Error ? err.message : 'Update failed',
                              });
                            } finally {
                              setBusySlug(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                          Update to {plugin.latestVersion}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openVersionsModal(plugin.slug, plugin.name)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Versions
                      </button>

                      <button
                        type="button"
                        disabled={busySlug === plugin.slug}
                        onClick={async () => {
                          setBusySlug(plugin.slug);
                          try {
                            await onTogglePlugin(plugin.slug, !plugin.enabled);
                          } finally {
                            setBusySlug(null);
                          }
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                          plugin.enabled
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-slate-100 dark:bg-slate-800/60 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {plugin.enabled ? 'Enabled' : 'Disabled'}
                      </button>

                      <button
                        type="button"
                        disabled={busySlug === plugin.slug}
                        aria-label={`Uninstall ${plugin.name}`}
                        onClick={async () => {
                          setBusySlug(plugin.slug);
                          try {
                            await onUninstallPlugin(plugin.slug);
                            setPluginActionMessage({
                              type: 'success',
                              text: `Removed ${plugin.name} from plugins directory.`,
                            });
                          } finally {
                            setBusySlug(null);
                          }
                        }}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {bridgeConnected && remotePlugins.length > 0 && (
            <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Loaded Plugins Reported by Velocity
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live plugin containers currently active on the connected Velocity instance.
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {remotePlugins.length} loaded
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800/80 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-5 font-medium">Plugin</th>
                      <th className="py-2.5 px-3 font-medium">Version</th>
                      <th className="py-2.5 px-3 font-medium">Authors</th>
                      <th className="py-2.5 px-5 font-medium">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                    {remotePlugins.map((rp) => (
                      <tr key={rp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/20">
                        <td className="py-2.5 px-5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{rp.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{rp.id}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {rp.version || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                          {rp.authors || '—'}
                        </td>
                        <td className="py-2.5 px-5 text-slate-600 dark:text-slate-400 max-w-md truncate">
                          {rp.description || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Hangar Search, Category & Sort Controls */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={hangarQuery}
                onChange={(e) => setHangarQuery(e.target.value)}
                placeholder="Search Hangar for Velocity plugins (e.g. ViaVersion, LuckPerms, MiniMOTD)..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <select
              aria-label="Filter by category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setOffset(0);
              }}
              className="px-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort Hangar plugins"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setOffset(0);
              }}
              className="px-3 py-2 text-sm bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
            >
              <option value="-downloads">Most Downloads</option>
              <option value="-recent_downloads">Trending Downloads</option>
              <option value="-stars">Most Stars</option>
              <option value="-updated">Recently Updated</option>
            </select>
          </div>

          {registryError && (
            <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl p-4 flex items-center justify-between text-sm text-rose-800 dark:text-rose-200">
              <span>{registryError}</span>
              <button
                type="button"
                onClick={fetchHangarProjects}
                className="px-3 py-1 text-xs font-medium bg-rose-100 dark:bg-rose-900/50 hover:bg-rose-200 dark:hover:bg-rose-900 text-rose-800 dark:text-rose-100 rounded-md cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {loadingRegistry ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/80 rounded-xl p-5 h-44 animate-pulse"
                />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-10 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No Velocity plugins found on Hangar</p>
              <p className="text-xs text-slate-500 mt-1">
                Try broadening your search terms or clearing the category filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {projects.map((project) => {
                const installed = installedBySlug.get(project.slug.toLowerCase());
                const isBusy = busySlug === project.slug;
                return (
                  <div
                    key={project.id}
                    className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-xs dark:shadow-none"
                  >
                    <div>
                      <div className="flex items-start gap-3">
                        <PluginAvatar url={project.avatarUrl} name={project.name} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {project.name}
                            </h3>
                            <a
                              href={`https://hangar.papermc.io/${encodeURIComponent(
                                project.owner
                              )}/${encodeURIComponent(project.slug)}`}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`View ${project.name} on Hangar`}
                              className="text-slate-400 dark:text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                            {project.owner} · {project.category.replace('_', ' ')}
                          </div>
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 line-clamp-2 leading-relaxed">
                        {project.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-3">
                      <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                        <span>{formatCompactNumber(project.downloads)} downloads</span>
                        <span>{formatCompactNumber(project.stars)} stars</span>
                      </div>

                      <div className="flex items-center gap-2">
                        {installed ? (
                          <button
                            type="button"
                            disabled
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 rounded-lg"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Installed v{installed.installedVersion}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleInstall(project.slug)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {isBusy ? 'Installing...' : 'Install'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openVersionsModal(project.slug, project.name)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Versions
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalProjects > 12 && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-600 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                Showing {offset + 1}–{Math.min(offset + projects.length, totalProjects)} of{' '}
                {totalProjects.toLocaleString()} Velocity plugins
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={offset === 0 || loadingRegistry}
                  onClick={() => setOffset((o) => Math.max(0, o - 12))}
                  className="px-3 py-1.5 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={offset + 12 >= totalProjects || loadingRegistry}
                  onClick={() => setOffset((o) => o + 12)}
                  className="px-3 py-1.5 bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Version Selection Modal */}
      {versionsModalProject && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 dark:bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {versionsModalProject.name} — Velocity Builds
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Select a Release or Snapshot version from Hangar to download into plugins/
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  versionsAbortRef.current?.abort();
                  setVersionsModalProject(null);
                }}
                aria-label="Close version modal"
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/80 flex-1">
              {loadingVersions ? (
                <div className="p-8 text-center text-sm text-slate-600 dark:text-slate-400">
                  Fetching Velocity artifacts from hangar.papermc.io...
                </div>
              ) : versionsList.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-600 dark:text-slate-400">
                  No Velocity builds returned for this project.
                </div>
              ) : (
                versionsList.map((ver) => {
                  const currentInstalled = installedBySlug.get(
                    versionsModalProject.slug.toLowerCase()
                  );
                  const isCurrent = currentInstalled?.installedVersion === ver.name;
                  return (
                    <div
                      key={ver.id}
                      className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/20"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{ver.name}</span>
                          <span className="text-xs text-slate-600 dark:text-slate-400">
                            · {ver.channelName} · {formatBytes(ver.sizeBytes)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                          {new Date(ver.createdAt).toLocaleDateString()} · Author {ver.author}
                          {ver.dependencies.length > 0 &&
                            ` · Deps: ${ver.dependencies.map((d) => d.name).join(', ')}`}
                        </div>
                      </div>

                      {isCurrent ? (
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">
                          Active Build
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busySlug === versionsModalProject.slug}
                          onClick={() => handleInstall(versionsModalProject.slug, ver.name)}
                          className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {busySlug === versionsModalProject.slug ? 'Installing...' : 'Install Build'}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
