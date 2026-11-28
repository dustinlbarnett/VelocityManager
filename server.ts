import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type { WsServerMessage } from './src/types/velocity.ts';
import {
  checkAllPluginUpdates,
  getHangarProjectVersions,
  installHangarPlugin,
  searchHangarProjects,
  seedDefaultPluginsIfEmpty,
  togglePluginEnabled,
  uninstallPlugin,
} from './server/hangarService.ts';
import { checkVelocityVersion } from './server/velocityUpdateService.ts';
import { VelocityTelemetryEngine } from './server/velocityEngine.ts';
import { RateLimitedTelemetryScheduler } from './server/telemetryScheduler.ts';

const PORT = Number(process.env.PORT) || 3000;

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const initialPlugins = await seedDefaultPluginsIfEmpty();
  let broadcast: (message: WsServerMessage) => void = () => undefined;

  const engine = new VelocityTelemetryEngine(initialPlugins, (statusPayload) => {
    broadcast({ type: 'proxy:status', payload: statusPayload });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqPath = (request.url || '').split('?')[0];
    if (reqPath === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  broadcast = (message: WsServerMessage): void => {
    if (wss.clients.size === 0) return;
    let raw: string | null = null;
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        if (raw === null) raw = JSON.stringify(message);
        client.send(raw);
      }
    }
  };

  function broadcastAll(messages: WsServerMessage[]): void {
    for (const message of messages) {
      broadcast(message);
    }
  }

  interface HeartbeatSocket extends WebSocket {
    isAlive?: boolean;
  }

  const hasActiveClients = (excluding?: WebSocket): boolean => {
    for (const client of wss.clients) {
      if (
        client !== excluding &&
        (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING)
      ) {
        return true;
      }
    }
    return false;
  };

  // Rate-limited recursive scheduler pushing incremental telemetry deltas;
  // pauses automatically when no dashboard clients are connected.
  const telemetryScheduler = new RateLimitedTelemetryScheduler({
    intervalMs: engine.getProbeIntervalMs(),
    minIntervalMs: engine.getMode() === 'external' ? 5_000 : 1_000,
    onTick: async () => {
      const tick = await engine.tick();
      if (wss.clients.size > 0) {
        broadcast({
          type: 'telemetry:tick',
          payload: tick.tickDelta,
        });
        if (tick.newEvent) {
          broadcast({ type: 'event:new', payload: tick.newEvent });
        }
        if (tick.newLog) {
          broadcast({ type: 'log:new', payload: tick.newLog });
        }
      }
    },
    onError: (err) => {
      console.error('Telemetry tick error:', err);
    },
  });

  telemetryScheduler.start({ paused: true });

  wss.on('connection', (ws: HeartbeatSocket) => {
    const wasIdle = !hasActiveClients(ws);
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('close', () => {
      if (!hasActiveClients(ws)) {
        telemetryScheduler.pause();
      }
    });

    const initPayload: WsServerMessage = {
      type: 'state:init',
      payload: engine.getState(),
    };
    ws.send(JSON.stringify(initPayload));

    if (wasIdle) {
      void telemetryScheduler.resume(true);
    }
  });

  // Reap stale/half-open WebSocket connections via recursive 30s timeout
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let heartbeatStopped = false;
  const scheduleHeartbeat = () => {
    if (heartbeatStopped) return;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = null;
      if (heartbeatStopped) return;
      for (const client of wss.clients) {
        const sock = client as HeartbeatSocket;
        if (sock.isAlive === false) {
          sock.terminate();
          continue;
        }
        sock.isAlive = false;
        if (sock.readyState === WebSocket.OPEN) {
          sock.ping();
        }
      }
      if (!hasActiveClients()) {
        telemetryScheduler.pause();
      }
      scheduleHeartbeat();
    }, 30_000);
  };
  scheduleHeartbeat();

  wss.on('close', () => {
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
  });

  // Run initial background check against PaperMC Fill v3 and Hangar API and push incremental deltas
  Promise.all([
    checkVelocityVersion(engine.getCurrentVersion()),
    checkAllPluginUpdates().catch(() => initialPlugins),
  ])
    .then(([velStatus, updatedPlugins]) => {
      engine.setVelocityUpdate(velStatus);
      const pluginsDelta = engine.setPlugins(updatedPlugins);
      broadcast({ type: 'velocityUpdate:updated', payload: velStatus });
      if (pluginsDelta) {
        broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      }
    })
    .catch(() => undefined);

  // Health & full snapshot
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, clients: wss.clients.size });
  });

  app.get('/api/state', (_req, res) => {
    res.json(engine.getState());
  });

  // Proxy actions & target configuration
  app.post('/api/proxy/action', (req, res) => {
    const action = req.body?.action;
    if (action !== 'reload' && action !== 'restart' && action !== 'start' && action !== 'stop') {
      res.status(400).json({ error: 'Invalid proxy action' });
      return;
    }
    const { messages } = engine.performProxyAction(action);
    broadcastAll(messages);
    res.json({ ok: true, state: engine.getState() });
  });

  app.post('/api/proxy/upgrade', async (_req, res) => {
    try {
      if (engine.getMode() !== 'managed') {
        res.status(400).json({ error: 'Remote external proxies cannot be upgraded from this panel.' });
        return;
      }
      const latest = await checkVelocityVersion(engine.getCurrentVersion());
      if (!latest.latestVersion) {
        res.status(502).json({ error: latest.error || 'Could not resolve latest Velocity release from PaperMC' });
        return;
      }
      const { messages } = engine.applyVelocityUpgrade(latest.latestVersion);
      broadcastAll(messages);
      res.json({ ok: true, state: engine.getState() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Proxy upgrade failed',
      });
    }
  });

  app.post('/api/updates/check', async (_req, res) => {
    try {
      const currentVersion = engine.getCurrentVersion();
      const [velStatus, allPlugins] = await Promise.all([
        checkVelocityVersion(currentVersion),
        checkAllPluginUpdates(),
      ]);
      engine.setVelocityUpdate(velStatus);
      const pluginsDelta = engine.setPlugins(allPlugins);

      const outdatedPlugins = allPlugins.filter((p) => p.updateAvailable).length;
      const summary = `${velStatus.outdated ? 'Velocity update available' : 'Velocity up to date'} · ${outdatedPlugins} plugin update${outdatedPlugins === 1 ? '' : 's'} available`;
      const evt = engine.addEvent(
        'proxy',
        velStatus.outdated || outdatedPlugins > 0 ? 'warning' : 'success',
        summary
      );

      broadcast({ type: 'velocityUpdate:updated', payload: velStatus });
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });

      res.json({ ok: true, velocityUpdate: velStatus, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to check updates',
      });
    }
  });

  app.put('/api/proxy/config', async (req, res) => {
    try {
      const prevState = engine.getState().config;
      const updated = await engine.updateConfig(req.body || {});
      const targetChanged =
        prevState.mode !== updated.mode ||
        prevState.host !== updated.host ||
        prevState.port !== updated.port;

      telemetryScheduler.configure({
        intervalMs: updated.probeIntervalMs,
        minIntervalMs: updated.mode === 'external' ? 5_000 : 1_000,
      });

      broadcast({ type: 'config:updated', payload: updated });
      // Trigger serialized rate-limited tick through the scheduler so no concurrent probes occur
      await telemetryScheduler.triggerNow({ allowTargetSwitchBurst: targetChanged });
      res.json({ ok: true, config: updated, state: engine.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid proxy config' });
    }
  });

  // Backend servers management
  app.post('/api/backends', async (req, res) => {
    try {
      const { node, messages } = await engine.addBackendServer({
        name: String(req.body?.name || ''),
        host: String(req.body?.host || ''),
        port: Number(req.body?.port || 25565),
        maxPlayers: Number(req.body?.maxPlayers || 100),
        isExternalProbe: Boolean(req.body?.isExternalProbe),
      });
      broadcastAll(messages);
      res.status(201).json({ ok: true, node });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add backend node' });
    }
  });

  app.post('/api/backends/:id/ping', async (req, res) => {
    try {
      const { node, messages } = await engine.pingBackendServer(req.params.id);
      broadcastAll(messages);
      res.json({ ok: true, node });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backend node not found' });
    }
  });

  app.delete('/api/backends/:id', (req, res) => {
    try {
      const { messages } = engine.removeBackendServer(req.params.id);
      broadcastAll(messages);
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backend node not found' });
    }
  });

  // Player session actions
  app.post('/api/players/:uuid/transfer', (req, res) => {
    try {
      const { player, messages } = engine.transferPlayer(
        req.params.uuid,
        String(req.body?.server || '')
      );
      broadcastAll(messages);
      res.json({ ok: true, player });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer failed' });
    }
  });

  app.post('/api/players/:uuid/kick', (req, res) => {
    try {
      const { username, messages } = engine.kickPlayer(req.params.uuid);
      broadcastAll(messages);
      res.json({ ok: true, username });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Player not found' });
    }
  });

  // Velocity Console / Terminal commands & log management
  app.post('/api/console/command', async (req, res) => {
    try {
      const command = String(req.body?.command || '');
      const result = await engine.executeCommand(command);
      broadcastAll(result.incrementalMessages);
      res.json({ ok: true, logs: result.outputLogs });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Command execution failed',
      });
    }
  });

  app.post('/api/console/clear', (_req, res) => {
    const initialLog = engine.clearLogs();
    broadcast({ type: 'logs:cleared', payload: { initialLog } });
    res.json({ ok: true });
  });

  // Hangar API v1 live proxy endpoints
  app.get('/api/hangar/projects', async (req, res) => {
    try {
      const data = await searchHangarProjects({
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 18,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to query Hangar API',
      });
    }
  });

  app.get('/api/hangar/projects/:slug/versions', async (req, res) => {
    try {
      const versions = await getHangarProjectVersions(req.params.slug, 15);
      res.json({ versions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to fetch versions from Hangar',
      });
    }
  });

  // Installed plugins lifecycle
  app.post('/api/plugins/install', async (req, res) => {
    try {
      const slug = String(req.body?.slug || '');
      const version = req.body?.version ? String(req.body.version) : undefined;
      const { plugin, allPlugins } = await installHangarPlugin(slug, version);
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        'plugin',
        'success',
        `Installed ${plugin.name} v${plugin.installedVersion} from Hangar (${plugin.fileName})`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.status(201).json({ ok: true, plugin, plugins: allPlugins });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to install Hangar plugin',
      });
    }
  });

  app.post('/api/plugins/:slug/toggle', async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      const { plugin, allPlugins } = await togglePluginEnabled(req.params.slug, enabled);
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        'plugin',
        'info',
        `${enabled ? 'Enabled' : 'Disabled'} plugin ${plugin.name} (${plugin.fileName}${enabled ? '' : '.disabled'})`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, plugin, plugins: allPlugins });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to toggle plugin',
      });
    }
  });

  app.post('/api/plugins/:slug/update', async (req, res) => {
    try {
      const { plugin, allPlugins } = await installHangarPlugin(req.params.slug);
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent(
        'plugin',
        'success',
        `Updated ${plugin.name} to v${plugin.installedVersion} from Hangar`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, plugin, plugins: allPlugins });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update plugin',
      });
    }
  });

  app.post('/api/plugins/check-updates', async (_req, res) => {
    try {
      const allPlugins = await checkAllPluginUpdates();
      const pluginsDelta = engine.setPlugins(allPlugins);
      const outdated = allPlugins.filter((p) => p.updateAvailable).length;
      const evt = engine.addEvent(
        'plugin',
        outdated > 0 ? 'warning' : 'info',
        `Checked Hangar for updates across ${allPlugins.length} plugins (${outdated} update${outdated === 1 ? '' : 's'} available)`
      );
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, plugins: allPlugins });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to check Hangar updates',
      });
    }
  });

  app.delete('/api/plugins/:slug', async (req, res) => {
    try {
      const allPlugins = await uninstallPlugin(req.params.slug);
      const pluginsDelta = engine.setPlugins(allPlugins);
      const evt = engine.addEvent('plugin', 'warning', `Uninstalled plugin ${req.params.slug}`);
      if (pluginsDelta) broadcast({ type: 'plugins:delta', payload: pluginsDelta });
      broadcast({ type: 'event:new', payload: evt });
      const latestLog = engine.getLatestLog();
      if (latestLog) broadcast({ type: 'log:new', payload: latestLog });
      res.json({ ok: true, plugins: allPlugins });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Plugin not found',
      });
    }
  });

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server },
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`VelocityManager server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    telemetryScheduler.stop();
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
    engine.dispose();
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    wss.close();
    const forceTimer = setTimeout(() => process.exit(0), 3000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
