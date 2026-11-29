import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BackendServer,
  BackendsDelta,
  ConnectedPlayer,
  InstalledPlugin,
  PlayersDelta,
  PluginsDelta,
  ProxyConfig,
  VelocityDashboardState,
  WsServerMessage,
} from '../types/velocity';

export type WsConnectionState = 'connecting' | 'connected' | 'reconnecting';

function applyBackendsDelta(current: BackendServer[], delta: BackendsDelta): BackendServer[] {
  const removedSet = new Set(delta.removed ?? []);
  const updatesMap = new Map((delta.updated ?? []).map((u) => [u.id, u]));

  const next = current
    .filter((b) => !removedSet.has(b.id))
    .map((b) => {
      const patch = updatesMap.get(b.id);
      return patch ? { ...b, ...patch } : b;
    });

  if (delta.added && delta.added.length > 0) {
    const existingIds = new Set(next.map((b) => b.id));
    for (const node of delta.added) {
      if (!existingIds.has(node.id)) {
        next.push(node);
        existingIds.add(node.id);
      }
    }
  }

  return next;
}

function applyPlayersDelta(current: ConnectedPlayer[], delta: PlayersDelta): ConnectedPlayer[] {
  const removedSet = new Set(delta.removed ?? []);
  const updatesMap = new Map((delta.updated ?? []).map((u) => [u.uuid, u]));

  const next = current
    .filter((p) => !removedSet.has(p.uuid))
    .map((p) => {
      const patch = updatesMap.get(p.uuid);
      return patch ? { ...p, ...patch } : p;
    });

  let orderChanged = removedSet.size > 0;
  if (delta.added && delta.added.length > 0) {
    const existingUuids = new Set(next.map((p) => p.uuid));
    for (const player of delta.added) {
      if (!existingUuids.has(player.uuid)) {
        next.push(player);
        existingUuids.add(player.uuid);
        orderChanged = true;
      }
    }
  }

  if (orderChanged) {
    next.sort((a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));
  }

  return next;
}

function applyPluginsDelta(current: InstalledPlugin[], delta: PluginsDelta): InstalledPlugin[] {
  const removedSet = new Set((delta.removed ?? []).map((s) => s.toLowerCase()));
  const upsertMap = new Map(
    (delta.upserted ?? []).map((p) => [p.slug.toLowerCase(), p])
  );

  const next: InstalledPlugin[] = [];
  const seen = new Set<string>();

  for (const plugin of current) {
    const key = plugin.slug.toLowerCase();
    if (removedSet.has(key)) continue;
    const replacement = upsertMap.get(key);
    next.push(replacement ?? plugin);
    seen.add(key);
  }

  for (const [key, plugin] of upsertMap) {
    if (!seen.has(key) && !removedSet.has(key)) {
      next.push(plugin);
      seen.add(key);
    }
  }

  return next;
}

export function useVelocitySocket() {
  const [state, setState] = useState<VelocityDashboardState | null>(null);
  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(Date.now());
  const [actionError, setActionError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const disposedRef = useRef<boolean>(false);
  const hasWsInitRef = useRef<boolean>(false);

  const fetchInitialSnapshot = useCallback(async (signal: AbortSignal) => {
    try {
      const res = await fetch('/api/state', { signal });
      if (res.ok) {
        const snapshot = (await res.json()) as VelocityDashboardState;
        if (!disposedRef.current && !hasWsInitRef.current) {
          setState((prev) => prev ?? snapshot);
          setLastUpdatedAt(Date.now());
        }
      }
    } catch {
      // Aborted or WebSocket will hydrate once connected
    }
  }, []);

  const connect = useCallback(() => {
    if (disposedRef.current) return;

    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      retryRef.current = 0;
      setWsState('connected');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as WsServerMessage;
        setLastUpdatedAt(Date.now());

        if (msg.type === 'state:init') {
          hasWsInitRef.current = true;
          setState(msg.payload);
        } else if (msg.type === 'telemetry:tick') {
          setState((prev) => {
            if (!prev) return prev;
            const d = msg.payload;
            const nextHistory = d.latencyPoint
              ? [...prev.latencyHistory, d.latencyPoint].slice(-60)
              : prev.latencyHistory;
            return {
              ...prev,
              status: d.status ?? prev.status,
              onlineSince: d.onlineSince !== undefined ? d.onlineSince : prev.onlineSince,
              uptimeSeconds: d.uptimeSeconds ?? prev.uptimeSeconds,
              lastProbeAt: d.lastProbeAt !== undefined ? d.lastProbeAt : prev.lastProbeAt,
              lastProbeError:
                d.lastProbeError !== undefined ? d.lastProbeError : prev.lastProbeError,
              metrics: d.metrics ? { ...prev.metrics, ...d.metrics } : prev.metrics,
              latencyHistory: nextHistory,
              backends: d.backends ? applyBackendsDelta(prev.backends, d.backends) : prev.backends,
              players: d.players ? applyPlayersDelta(prev.players, d.players) : prev.players,
              config: d.configPatch ? { ...prev.config, ...d.configPatch } : prev.config,
            };
          });
        } else if (msg.type === 'proxy:status') {
          setState((prev) => {
            if (!prev) return prev;
            const p = msg.payload;
            return {
              ...prev,
              status: p.status,
              onlineSince: p.onlineSince !== undefined ? p.onlineSince : prev.onlineSince,
              uptimeSeconds: p.uptimeSeconds ?? prev.uptimeSeconds,
              lastProbeAt: p.lastProbeAt !== undefined ? p.lastProbeAt : prev.lastProbeAt,
              lastProbeError:
                p.lastProbeError !== undefined ? p.lastProbeError : prev.lastProbeError,
              metrics: p.metrics ? { ...prev.metrics, ...p.metrics } : prev.metrics,
              config: p.configPatch ? { ...prev.config, ...p.configPatch } : prev.config,
            };
          });
        } else if (msg.type === 'backends:delta') {
          setState((prev) =>
            prev ? { ...prev, backends: applyBackendsDelta(prev.backends, msg.payload) } : prev
          );
        } else if (msg.type === 'players:delta') {
          setState((prev) =>
            prev ? { ...prev, players: applyPlayersDelta(prev.players, msg.payload) } : prev
          );
        } else if (msg.type === 'plugins:delta') {
          setState((prev) =>
            prev ? { ...prev, plugins: applyPluginsDelta(prev.plugins, msg.payload) } : prev
          );
        } else if (msg.type === 'config:updated') {
          setState((prev) => (prev ? { ...prev, config: msg.payload } : prev));
        } else if (msg.type === 'event:new') {
          setState((prev) => {
            if (!prev) return prev;
            if (prev.events.some((e) => e.id === msg.payload.id)) return prev;
            return {
              ...prev,
              events: [msg.payload, ...prev.events].slice(0, 40),
            };
          });
        } else if (msg.type === 'log:new') {
          setState((prev) => {
            if (!prev) return prev;
            if (prev.logs.some((l) => l.id === msg.payload.id)) return prev;
            return {
              ...prev,
              logs: [...prev.logs, msg.payload].slice(-250),
            };
          });
        } else if (msg.type === 'logs:cleared') {
          setState((prev) =>
            prev
              ? {
                  ...prev,
                  logs: msg.payload?.initialLog ? [msg.payload.initialLog] : [],
                }
              : prev
          );
        } else if (msg.type === 'velocityUpdate:updated') {
          setState((prev) => (prev ? { ...prev, velocityUpdate: msg.payload } : prev));
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      if (disposedRef.current) return;
      setWsState('reconnecting');
      const delay = Math.min(8000, 1000 * Math.pow(2, retryRef.current));
      retryRef.current += 1;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(connect, delay);
    };

    ws.onerror = () => {
      ws.close();
    };
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    hasWsInitRef.current = false;
    const controller = new AbortController();
    fetchInitialSnapshot(controller.signal);
    connect();

    return () => {
      disposedRef.current = true;
      controller.abort();
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect, fetchInitialSnapshot]);

  const requestJson = useCallback(async <T,>(url: string, options?: RequestInit): Promise<T> => {
    setActionError(null);
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data as { error?: string }).error || `Request failed (${res.status})`;
      setActionError(msg);
      throw new Error(msg);
    }
    return data as T;
  }, []);

  const probeNow = useCallback(
    () =>
      requestJson<{ ok: boolean; state: VelocityDashboardState }>('/api/proxy/probe', {
        method: 'POST',
      }),
    [requestJson]
  );

  const setMonitoringPaused = useCallback(
    (paused: boolean) =>
      requestJson<{ ok: boolean; state: VelocityDashboardState }>('/api/proxy/monitoring', {
        method: 'POST',
        body: JSON.stringify({ paused }),
      }),
    [requestJson]
  );

  const updateProxyConfig = useCallback(
    (patch: Partial<ProxyConfig>) =>
      requestJson('/api/proxy/config', {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    [requestJson]
  );

  const addBackendNode = useCallback(
    (input: { name: string; host: string; port: number; maxPlayers: number }) =>
      requestJson<{ ok: boolean; node: BackendServer }>('/api/backends', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    [requestJson]
  );

  const pingBackendNode = useCallback(
    (id: string) =>
      requestJson<{ ok: boolean; node: BackendServer }>(`/api/backends/${encodeURIComponent(id)}/ping`, {
        method: 'POST',
      }),
    [requestJson]
  );

  const removeBackendNode = useCallback(
    (id: string) =>
      requestJson(`/api/backends/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    [requestJson]
  );

  const installPlugin = useCallback(
    (slug: string, version?: string) =>
      requestJson<{ ok: boolean; plugin: InstalledPlugin; plugins: InstalledPlugin[] }>(
        '/api/plugins/install',
        {
          method: 'POST',
          body: JSON.stringify({ slug, version }),
        }
      ),
    [requestJson]
  );

  const togglePlugin = useCallback(
    (slug: string, enabled: boolean) =>
      requestJson<{ ok: boolean; plugin: InstalledPlugin; plugins: InstalledPlugin[] }>(
        `/api/plugins/${encodeURIComponent(slug)}/toggle`,
        {
          method: 'POST',
          body: JSON.stringify({ enabled }),
        }
      ),
    [requestJson]
  );

  const updatePlugin = useCallback(
    (slug: string) =>
      requestJson<{ ok: boolean; plugin: InstalledPlugin; plugins: InstalledPlugin[] }>(
        `/api/plugins/${encodeURIComponent(slug)}/update`,
        {
          method: 'POST',
        }
      ),
    [requestJson]
  );

  const checkPluginUpdates = useCallback(
    () =>
      requestJson<{ ok: boolean; plugins: InstalledPlugin[] }>('/api/plugins/check-updates', {
        method: 'POST',
      }),
    [requestJson]
  );

  const uninstallPlugin = useCallback(
    (slug: string) =>
      requestJson<{ ok: boolean; plugins: InstalledPlugin[] }>(
        `/api/plugins/${encodeURIComponent(slug)}`,
        {
          method: 'DELETE',
        }
      ),
    [requestJson]
  );

  const sendConsoleCommand = useCallback(
    (command: string) =>
      requestJson('/api/console/command', {
        method: 'POST',
        body: JSON.stringify({ command }),
      }),
    [requestJson]
  );

  const clearConsoleLogs = useCallback(
    () =>
      requestJson('/api/console/clear', {
        method: 'POST',
      }),
    [requestJson]
  );

  const checkAllUpdates = useCallback(
    () =>
      requestJson('/api/updates/check', {
        method: 'POST',
      }),
    [requestJson]
  );

  return {
    state,
    wsState,
    lastUpdatedAt,
    actionError,
    clearError: () => setActionError(null),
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
  };
}
