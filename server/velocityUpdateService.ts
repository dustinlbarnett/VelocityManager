import type { VelocityUpdateStatus } from '../src/types/velocity.ts';

const PAPERMC_VELOCITY_URL = 'https://fill.papermc.io/v3/projects/velocity';

interface FillProjectResponse {
  versions?: Record<string, string[]>;
}

interface FillBuild {
  id: number;
  channel?: string;
  time?: string;
}

function parseCurrentVelocityString(raw: string): {
  version: string;
  build: number | null;
  major: string | null;
} {
  const cleaned = raw.replace(/^Velocity\s+/i, '').trim();
  const buildMatch = cleaned.match(/(?:\(b?(\d+)\)|#(\d+)|-(\d+))$/i);
  const build = buildMatch
    ? Number(buildMatch[1] || buildMatch[2] || buildMatch[3])
    : null;
  const versionOnly = cleaned
    .replace(/\s*\(b?\d+\)\s*$/i, '')
    .replace(/\s*#\d+\s*$/i, '')
    .trim();
  const majorMatch = versionOnly.match(/^(\d+)\./);
  return {
    version: versionOnly || cleaned,
    build: Number.isFinite(build) ? build : null,
    major: majorMatch ? `${majorMatch[1]}.0.0` : null,
  };
}

function pickLatestStable(list: string[]): string | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  const stable = list.find((v) => !v.toUpperCase().includes('SNAPSHOT'));
  return stable || list[0] || null;
}

async function fetchLatestBuildId(version: string): Promise<number | null> {
  try {
    const res = await fetch(
      `${PAPERMC_VELOCITY_URL}/versions/${encodeURIComponent(version)}/builds`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'VelocityManager-Dashboard/1.0',
        },
        signal: AbortSignal.timeout(7000),
      }
    );
    if (!res.ok) return null;
    const builds = (await res.json()) as FillBuild[];
    if (!Array.isArray(builds) || builds.length === 0) return null;
    return builds[0]?.id ?? null;
  } catch {
    return null;
  }
}

export async function checkVelocityVersion(
  currentRawVersion: string
): Promise<VelocityUpdateStatus> {
  const checkedAt = Date.now();
  const parsed = parseCurrentVelocityString(currentRawVersion);

  try {
    const res = await fetch(PAPERMC_VELOCITY_URL, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'VelocityManager-Dashboard/1.0',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      throw new Error(`PaperMC API responded with HTTP ${res.status}`);
    }

    const data = (await res.json()) as FillProjectResponse;
    const versionsMap = data.versions || {};

    // Determine highest major family (e.g. "4.0.0", "3.0.0")
    const familyKeys = Object.keys(versionsMap).sort((a, b) =>
      b.localeCompare(a, undefined, { numeric: true })
    );
    const topFamily = familyKeys[0];
    const latestOverallVer = topFamily ? pickLatestStable(versionsMap[topFamily] || []) : null;

    const branchKey =
      parsed.major && versionsMap[parsed.major] ? parsed.major : topFamily;
    const latestBranchVer = branchKey ? pickLatestStable(versionsMap[branchKey] || []) : null;

    const [overallBuild, branchBuild] = await Promise.all([
      latestOverallVer ? fetchLatestBuildId(latestOverallVer) : Promise.resolve(null),
      latestBranchVer && latestBranchVer !== latestOverallVer
        ? fetchLatestBuildId(latestBranchVer)
        : Promise.resolve(null),
    ]);

    const formatVer = (ver: string | null, build: number | null) =>
      ver ? (build !== null ? `${ver} (b${build})` : ver) : null;

    const latestFormatted = formatVer(latestOverallVer, overallBuild);
    const branchFormatted =
      latestBranchVer === latestOverallVer
        ? latestFormatted
        : formatVer(latestBranchVer, branchBuild);

    const hasCurrentVersion = Boolean(currentRawVersion.trim());
    const sameVersion =
      hasCurrentVersion &&
      Boolean(latestOverallVer) &&
      parsed.version.toLowerCase() === latestOverallVer!.toLowerCase();
    const sameBuild =
      sameVersion &&
      (overallBuild === null || parsed.build === null || parsed.build >= overallBuild);

    const outdated =
      hasCurrentVersion && Boolean(latestOverallVer) && !(sameVersion && sameBuild);

    return {
      currentVersion: currentRawVersion,
      latestVersion: latestFormatted,
      latestBranchVersion: branchFormatted,
      outdated,
      checkedAt,
      error: null,
    };
  } catch (err) {
    return {
      currentVersion: currentRawVersion,
      latestVersion: null,
      latestBranchVersion: null,
      outdated: false,
      checkedAt,
      error: err instanceof Error ? err.message : 'Unable to reach PaperMC Fill API',
    };
  }
}
