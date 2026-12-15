export const APP_VERSION = __APP_VERSION__;
export const RELEASES_URL = 'https://github.com/netoth/pin-tool/releases/latest';
export const RELEASE_API_URL = 'https://api.github.com/repos/netoth/pin-tool/releases/latest';

export interface ReleaseInfo {
  version: string;
  url: string;
  name: string;
}

function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '');
}

function compareVersions(a: string, b: string): number {
  const pa = normalizeVersion(a).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, current = APP_VERSION): boolean {
  return compareVersions(candidate, current) > 0;
}

export async function fetchLatestRelease(signal?: AbortSignal): Promise<ReleaseInfo | null> {
  try {
    const res = await fetch(RELEASE_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tag_name?: string; html_url?: string; name?: string; draft?: boolean; prerelease?: boolean };
    if (data.draft || data.prerelease) return null;
    const version = normalizeVersion(data.tag_name ?? '');
    if (!version) return null;
    return {
      version,
      url: data.html_url || RELEASES_URL,
      name: data.name || `v${version}`,
    };
  } catch {
    return null;
  }
}
