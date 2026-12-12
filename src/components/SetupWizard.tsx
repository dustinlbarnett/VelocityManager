import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Moon,
  RefreshCw,
  Server,
  Sun,
  Upload,
} from 'lucide-react';
import type {
  ConfigBackupPayload,
  SetupTestResult,
  VelocityDashboardState,
} from '../types/velocity';
import type { ThemeMode } from '../hooks/useTheme';
import { parseConfigBackupFile } from '../utils/backupParser';
import { formatVersionDisplay, isBetaVersion } from '../utils/appVersion';

interface SetupWizardProps {
  theme: ThemeMode;
  appVersion?: string;
  onToggleTheme: () => void;
  onSetupComplete: (result: {
    token: string;
    username: string;
    state: VelocityDashboardState;
  }) => void;
}

export function SetupWizard({ theme, appVersion, onToggleTheme, onSetupComplete }: SetupWizardProps) {
  const [step, setStep] = useState<1 | 2>(1);

  // Step 1: Velocity endpoint
  const [name, setName] = useState('velocity-proxy');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('25577');
  const [probeIntervalMs, setProbeIntervalMs] = useState('5000');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SetupTestResult | null>(null);
  const [step1Error, setStep1Error] = useState<string | null>(null);
  const [importedBackends, setImportedBackends] = useState<ConfigBackupPayload['backends']>([]);
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: Admin credentials
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [step2Error, setStep2Error] = useState<string | null>(null);

  const validateStep1Fields = (): boolean => {
    const trimmedHost = host.trim();
    const parsedPort = Number(port);
    if (!name.trim()) {
      setStep1Error('Enter a proxy label.');
      return false;
    }
    if (!trimmedHost) {
      setStep1Error('Enter the Velocity proxy hostname or IP address.');
      return false;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setStep1Error('Port must be a whole number between 1 and 65535.');
      return false;
    }
    return true;
  };

  const handleTestConnection = async () => {
    setStep1Error(null);
    setTestResult(null);
    if (!validateStep1Fields()) return;

    setTesting(true);
    try {
      const res = await fetch('/api/setup/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: host.trim(),
          port: Number(port),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || 'Connection test failed');
      }
      setTestResult(data as SetupTestResult);
    } catch (err) {
      setStep1Error(err instanceof Error ? err.message : 'Unable to test Velocity endpoint');
    } finally {
      setTesting(false);
    }
  };

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setStep1Error(null);
    if (!validateStep1Fields()) return;
    setStep(2);
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStep1Error(null);
    setTestResult(null);
    try {
      const parsed = await parseConfigBackupFile(file);
      setName(parsed.proxy.name);
      setHost(parsed.proxy.host);
      setPort(String(parsed.proxy.port));
      setProbeIntervalMs(String(parsed.proxy.probeIntervalMs));
      setImportedBackends(parsed.backends);
      setImportedFileName(file.name);
    } catch (err) {
      setStep1Error(err instanceof Error ? err.message : 'Unable to import backup file');
    }
  };

  const handleCompleteSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setStep2Error(null);

    const cleanUser = username.trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(cleanUser)) {
      setStep2Error('Username must be 3–32 characters using letters, numbers, ".", "_", or "-".');
      return;
    }
    if (password.length < 8) {
      setStep2Error('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setStep2Error('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/setup/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'VelocityManager',
        },
        body: JSON.stringify({
          name: name.trim(),
          host: host.trim(),
          port: Number(port),
          probeIntervalMs: Number(probeIntervalMs),
          backends: importedBackends,
          username: cleanUser,
          password,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || 'Setup failed');
      }
      onSetupComplete(
        data as { token: string; username: string; state: VelocityDashboardState }
      );
    } catch (err) {
      setStep2Error(err instanceof Error ? err.message : 'Failed to save configuration');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0A0E17] text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0A0E17]/95 flex items-center justify-between gap-8 shrink-0">
        <div className="flex items-center gap-2">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            VelocityManager
          </span>
          {isBetaVersion(appVersion) && (
            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25 shrink-0">
              Beta
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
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
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-xl bg-white dark:bg-[#111724] border border-slate-200 dark:border-slate-800/90 rounded-xl p-6 sm:p-8 space-y-6">
          {/* Header & Step Progress */}
          <div className="space-y-2 border-b border-slate-200 dark:border-slate-800/80 pb-5">
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span className={step === 1 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                01. Your Velocity Server
              </span>
              <span aria-hidden="true">·</span>
              <span className={step === 2 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                02. Administrator Account
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {step === 1 ? 'Configure Your Velocity Server' : 'Create Administrator Account'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {step === 1
                ? 'Set up management and health monitoring for a Velocity server you control. After setup, pair the VelocityManagerBridge plugin for direct console, player, plugin, and backend control.'
                : 'Set a local username and password to protect administrative control of your Velocity server.'}
            </p>
          </div>

          {step === 1 ? (
            <form onSubmit={handleNextStep} className="space-y-5">
              {step1Error && (
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-lg bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-sm text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{step1Error}</span>
                </div>
              )}

              {importedFileName && (
                <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-100">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="truncate">
                      Loaded <span className="font-mono">{importedFileName}</span> ({importedBackends.length} backend server{importedBackends.length === 1 ? '' : 's'})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setImportedFileName(null);
                      setImportedBackends([]);
                    }}
                    className="text-emerald-700 dark:text-emerald-300 hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Server Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="velocity-proxy"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Health Check Interval
                  </label>
                  <select
                    value={probeIntervalMs}
                    onChange={(e) => setProbeIntervalMs(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 font-mono tabular-nums cursor-pointer"
                  >
                    <option value="5000">5s (Default)</option>
                    <option value="10000">10s</option>
                    <option value="15000">15s</option>
                    <option value="30000">30s</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Velocity Host / IP
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => {
                      setHost(e.target.value);
                      setTestResult(null);
                    }}
                    placeholder="127.0.0.1"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Velocity Port
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value);
                      setTestResult(null);
                    }}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 font-mono tabular-nums focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {testResult && (
                <div
                  className={`p-4 rounded-lg border text-xs space-y-1.5 ${
                    testResult.reachable
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-100'
                      : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      {testResult.reachable ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      {testResult.reachable
                        ? 'Connected to Velocity endpoint'
                        : 'Endpoint did not respond yet'}
                    </span>
                    {testResult.reachable && (
                      <span className="font-mono tabular-nums">
                        {testResult.latencyMs.toFixed(1)} ms
                      </span>
                    )}
                  </div>
                  {testResult.reachable ? (
                    <div className="text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                      {testResult.version || 'Unknown version'} · {testResult.onlinePlayers}/
                      {testResult.maxPlayers} players
                      {testResult.motd ? ` · ${testResult.motd}` : ''}
                    </div>
                  ) : (
                    <div className="text-slate-700 dark:text-slate-300">
                      {testResult.error || 'Connection failed'}. You can still save this target now
                      and start Velocity afterward.
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportBackup}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTestConnection}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${testing ? 'animate-spin' : ''}`} />
                    {testing ? 'Testing...' : 'Test Connection'}
                  </button>

                  <button
                    type="button"
                    onClick={() => backupInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Import Backup
                  </button>
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Continue
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCompleteSetup} className="space-y-5">
              <div className="flex items-center justify-between gap-3 py-2.5 px-3.5 rounded-lg bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex items-center gap-2 min-w-0 text-slate-700 dark:text-slate-300">
                  <Server className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate font-mono tabular-nums">
                    {name.trim()} · {host.trim()}:{port} · {Number(probeIntervalMs) / 1000}s
                    {importedBackends.length > 0
                      ? ` · ${importedBackends.length} backend${importedBackends.length === 1 ? '' : 's'}`
                      : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Edit Target
                </button>
              </div>

              {step2Error && (
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-lg bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/60 text-sm text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{step2Error}</span>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Administrator Username
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    3–32 characters (letters, numbers, ".", "_", or "-").
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full pl-3 pr-10 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Confirm Password
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0A0E17] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  {submitting ? 'Saving Setup...' : 'Complete Setup'}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      <footer className="py-4 px-6 text-center text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
        VelocityManager · {formatVersionDisplay(appVersion)}
      </footer>
    </div>
  );
}
