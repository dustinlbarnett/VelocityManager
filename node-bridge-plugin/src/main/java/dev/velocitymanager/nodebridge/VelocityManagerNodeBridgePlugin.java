package dev.velocitymanager.nodebridge;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.LoggerContext;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Configuration;
import org.apache.logging.log4j.core.config.Property;
import org.apache.logging.log4j.core.layout.PatternLayout;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;

import java.lang.reflect.Method;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class VelocityManagerNodeBridgePlugin extends JavaPlugin {

    private static final Gson GSON = new Gson();
    private static final String APPENDER_NAME = "VelocityManagerNodeBridgeAppender";
    private static final int MAX_BUFFERED_LOGS = 120;

    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "velocitymanager-node-bridge");
        t.setDaemon(true);
        return t;
    });

    private final HttpClient httpClient = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(10))
        .build();

    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);
    private final AtomicBoolean authenticated = new AtomicBoolean(false);
    private final AtomicBoolean reconnectScheduled = new AtomicBoolean(false);
    private final Deque<JsonObject> pendingLogQueue = new ArrayDeque<>();

    private volatile WebSocket socket;
    private volatile String bridgeUrl = "";
    private volatile String nodeToken = "";
    private int reconnectDelaySec = 3;
    private ConsoleLogAppender logAppender;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        reloadConfig();

        this.bridgeUrl = getConfig().getString("bridge-url", "").trim();
        this.nodeToken = getConfig().getString("node-token", "").trim();

        attachLogAppender();

        if (bridgeUrl.isBlank() || nodeToken.isBlank()) {
            getLogger().warning("VelocityManagerNodeBridge is unconfigured. Set bridge-url and node-token in plugins/VelocityManagerNodeBridge/config.yml.");
            return;
        }

        scheduler.schedule(this::connect, 500, TimeUnit.MILLISECONDS);
        scheduler.scheduleAtFixedRate(this::sendHeartbeatSafe, 15, 15, TimeUnit.SECONDS);
    }

    @Override
    public void onDisable() {
        shuttingDown.set(true);
        authenticated.set(false);
        detachLogAppender();

        WebSocket current = this.socket;
        if (current != null) {
            try {
                current.sendClose(WebSocket.NORMAL_CLOSURE, "Server shutting down");
            } catch (Exception ignored) {
            }
        }
        scheduler.shutdownNow();
    }

    private void attachLogAppender() {
        try {
            LoggerContext ctx = (LoggerContext) LogManager.getContext(false);
            Configuration config = ctx.getConfiguration();
            if (config.getAppender(APPENDER_NAME) != null) {
                config.getRootLogger().removeAppender(APPENDER_NAME);
            }
            this.logAppender = new ConsoleLogAppender();
            this.logAppender.start();
            config.addAppender(this.logAppender);
            config.getRootLogger().addAppender(this.logAppender, Level.INFO, null);
            ctx.updateLoggers();
        } catch (Throwable ex) {
            getLogger().warning("Unable to attach Log4j2 console appender: " + ex.getMessage());
        }
    }

    private void detachLogAppender() {
        if (this.logAppender == null) return;
        try {
            LoggerContext ctx = (LoggerContext) LogManager.getContext(false);
            Configuration config = ctx.getConfiguration();
            config.getRootLogger().removeAppender(APPENDER_NAME);
            this.logAppender.stop();
            ctx.updateLoggers();
        } catch (Throwable ignored) {
        } finally {
            this.logAppender = null;
        }
    }

    private synchronized void connect() {
        reconnectScheduled.set(false);
        if (shuttingDown.get() || bridgeUrl.isBlank() || nodeToken.isBlank()) {
            return;
        }
        try {
            URI uri = URI.create(bridgeUrl);
            httpClient.newWebSocketBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .buildAsync(uri, new NodeBridgeListener())
                .whenComplete((ws, err) -> {
                    if (err != null) {
                        getLogger().warning("Unable to connect to VelocityManager node bridge (" + bridgeUrl + "): " + err.getMessage());
                        scheduleReconnect();
                        return;
                    }
                    this.socket = ws;
                    JsonObject auth = new JsonObject();
                    auth.addProperty("type", "node:auth");
                    auth.addProperty("token", nodeToken);
                    auth.addProperty("serverSoftware", Bukkit.getName() + " " + Bukkit.getMinecraftVersion());
                    auth.addProperty("pluginVersion", getPluginMeta().getVersion());
                    sendJson(auth);
                });
        } catch (Exception ex) {
            getLogger().warning("Invalid VelocityManager node bridge URL " + bridgeUrl + ": " + ex.getMessage());
            scheduleReconnect();
        }
    }

    private synchronized void scheduleReconnect() {
        authenticated.set(false);
        this.socket = null;
        if (shuttingDown.get() || !reconnectScheduled.compareAndSet(false, true)) {
            return;
        }
        int delay = reconnectDelaySec;
        reconnectDelaySec = Math.min(20, reconnectDelaySec * 2);
        scheduler.schedule(this::connect, delay, TimeUnit.SECONDS);
    }

    private void sendJson(JsonObject obj) {
        WebSocket ws = this.socket;
        if (ws != null) {
            try {
                ws.sendText(GSON.toJson(obj), true);
            } catch (Exception ignored) {
            }
        }
    }

    private void enqueueOrSendLog(String level, String source, String message, long timestamp) {
        if (shuttingDown.get() || message == null || message.isBlank()) return;

        JsonObject payload = new JsonObject();
        payload.addProperty("level", level);
        payload.addProperty("source", source);
        payload.addProperty("message", message.length() > 2000 ? message.substring(0, 2000) : message);
        payload.addProperty("timestamp", timestamp);

        JsonObject wrapper = new JsonObject();
        wrapper.addProperty("type", "node:log");
        wrapper.add("payload", payload);

        if (authenticated.get() && this.socket != null) {
            sendJson(wrapper);
            return;
        }

        synchronized (pendingLogQueue) {
            if (pendingLogQueue.size() >= MAX_BUFFERED_LOGS) {
                pendingLogQueue.pollFirst();
            }
            pendingLogQueue.addLast(wrapper);
        }
    }

    private void flushPendingLogs() {
        synchronized (pendingLogQueue) {
            while (!pendingLogQueue.isEmpty() && authenticated.get() && this.socket != null) {
                sendJson(pendingLogQueue.pollFirst());
            }
        }
    }

    private void sendHeartbeatSafe() {
        if (!authenticated.get() || shuttingDown.get()) return;
        try {
            JsonObject payload = new JsonObject();
            payload.addProperty("serverSoftware", Bukkit.getName() + " " + Bukkit.getMinecraftVersion());
            payload.addProperty("pluginVersion", getPluginMeta().getVersion());
            payload.addProperty("onlinePlayers", Bukkit.getOnlinePlayers().size());
            payload.addProperty("maxPlayers", Bukkit.getMaxPlayers());

            JsonObject wrapper = new JsonObject();
            wrapper.addProperty("type", "node:heartbeat");
            wrapper.add("payload", payload);
            sendJson(wrapper);
        } catch (Throwable ignored) {
        }
    }

    private void handleRpc(JsonObject msg) {
        String id = msg.has("id") ? msg.get("id").getAsString() : "";
        String action = msg.has("action") ? msg.get("action").getAsString() : "";
        JsonObject params = msg.has("params") && msg.get("params").isJsonObject()
            ? msg.getAsJsonObject("params")
            : new JsonObject();

        if (!"command.execute".equals(action)) {
            sendRpcResult(id, false, "Unsupported node bridge action: " + action);
            return;
        }

        String command = params.has("command") ? params.get("command").getAsString().trim() : "";
        if (command.isEmpty()) {
            sendRpcResult(id, false, "Command cannot be empty");
            return;
        }
        String cleanCmd = command.startsWith("/") ? command.substring(1).trim() : command;
        if (cleanCmd.isEmpty()) {
            sendRpcResult(id, false, "Command cannot be empty");
            return;
        }

        runOnServerThread(() -> {
            try {
                boolean executed = Bukkit.dispatchCommand(Bukkit.getConsoleSender(), cleanCmd);
                sendRpcResult(
                    id,
                    executed,
                    executed ? "Dispatched command: " + cleanCmd : "Unknown or rejected command: " + cleanCmd
                );
            } catch (Throwable ex) {
                sendRpcResult(id, false, "Command execution failed: " + ex.getMessage());
            }
        });
    }

    private void runOnServerThread(Runnable task) {
        // Use Folia's GlobalRegionScheduler when present; fall back to standard Bukkit scheduler on Paper/Spigot
        try {
            Method getGlobalScheduler = Bukkit.class.getMethod("getGlobalRegionScheduler");
            Object globalScheduler = getGlobalScheduler.invoke(null);
            Method execute = globalScheduler.getClass().getMethod("execute", org.bukkit.plugin.Plugin.class, Runnable.class);
            execute.invoke(globalScheduler, this, task);
            return;
        } catch (Throwable ignored) {
        }
        Bukkit.getScheduler().runTask(this, task);
    }

    private void sendRpcResult(String id, boolean ok, String message) {
        JsonObject res = new JsonObject();
        res.addProperty("type", "node:rpc:result");
        res.addProperty("id", id);
        res.addProperty("ok", ok);
        res.addProperty("message", message);
        sendJson(res);
    }

    private final class ConsoleLogAppender extends AbstractAppender {

        private ConsoleLogAppender() {
            super(
                APPENDER_NAME,
                null,
                PatternLayout.newBuilder().withPattern("%msg%n").build(),
                true,
                Property.EMPTY_ARRAY
            );
        }

        @Override
        public void append(LogEvent event) {
            if (event == null || shuttingDown.get()) return;
            String loggerName = event.getLoggerName() != null ? event.getLoggerName() : "";
            // Prevent feedback loop from this plugin's own bridge connection warnings
            if (loggerName.contains("VelocityManagerNodeBridge")) {
                return;
            }

            String rawMessage = event.getMessage() != null ? event.getMessage().getFormattedMessage() : "";
            if (rawMessage == null || rawMessage.isBlank()) return;

            StringBuilder full = new StringBuilder(rawMessage.trim());
            Throwable thrown = event.getThrown();
            if (thrown != null) {
                full.append(" [").append(thrown.getClass().getSimpleName());
                if (thrown.getMessage() != null && !thrown.getMessage().isBlank()) {
                    full.append(": ").append(thrown.getMessage());
                }
                full.append(']');
            }

            Level log4jLevel = event.getLevel();
            String mappedLevel = "INFO";
            if (log4jLevel != null) {
                if (log4jLevel.isMoreSpecificThan(Level.ERROR)) {
                    mappedLevel = "ERROR";
                } else if (log4jLevel.isMoreSpecificThan(Level.WARN)) {
                    mappedLevel = "WARN";
                }
            }

            String shortSource = loggerName;
            int lastDot = shortSource.lastIndexOf('.');
            if (lastDot >= 0 && lastDot < shortSource.length() - 1) {
                shortSource = shortSource.substring(lastDot + 1);
            }
            if (shortSource.isBlank()) {
                shortSource = "Server";
            } else if (shortSource.length() > 32) {
                shortSource = shortSource.substring(0, 32);
            }

            enqueueOrSendLog(mappedLevel, shortSource, full.toString(), event.getTimeMillis());
        }
    }

    private final class NodeBridgeListener implements WebSocket.Listener {

        private final StringBuilder partial = new StringBuilder();

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            partial.append(data);
            if (last) {
                String text = partial.toString();
                partial.setLength(0);
                scheduler.execute(() -> handleTextFrame(text));
            }
            webSocket.request(1);
            return null;
        }

        private void handleTextFrame(String text) {
            try {
                JsonObject msg = JsonParser.parseString(text).getAsJsonObject();
                String type = msg.has("type") ? msg.get("type").getAsString() : "";
                switch (type) {
                    case "node:auth:ok" -> {
                        authenticated.set(true);
                        reconnectDelaySec = 3;
                        String serverName = msg.has("serverName") ? msg.get("serverName").getAsString() : "backend";
                        getLogger().info("Connected to VelocityManager node bridge as \"" + serverName + "\"");
                        flushPendingLogs();
                        sendHeartbeatSafe();
                    }
                    case "node:auth:error" -> {
                        String err = msg.has("error") ? msg.get("error").getAsString() : "Authentication failed";
                        getLogger().warning("VelocityManager node bridge auth rejected: " + err);
                        authenticated.set(false);
                    }
                    case "node:rpc" -> handleRpc(msg);
                    default -> {
                    }
                }
            } catch (Exception ex) {
                getLogger().warning("Malformed node bridge frame: " + ex.getMessage());
            }
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            authenticated.set(false);
            if (!shuttingDown.get()) {
                getLogger().info("Disconnected from VelocityManager node bridge (" + statusCode + "): " + reason);
                scheduleReconnect();
            }
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            authenticated.set(false);
            if (!shuttingDown.get()) {
                getLogger().warning("VelocityManager node bridge socket error: " + error.getMessage());
                scheduleReconnect();
            }
        }
    }
}
