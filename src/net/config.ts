import type { JoinRoomConfig, TurnServerConfig } from '@trystero-p2p/nostr';
import { getStunEnabled } from '../db';

/**
 * Every pin tool device derives its signalling topics from this id. Changing it
 * silently breaks every existing pairing, so treat it as a protocol constant.
 */
export const APP_ID = 'pin-tool';

const RELAYS_KEY = 'pt:relays';
const TURN_KEY = 'pt:turn';

/**
 * Public relays are frequently unreachable in some networks. The list can be
 * replaced at runtime from the Devices dialog (stored in localStorage) or at
 * build time with VITE_RELAY_URLS, without touching the source code.
 */
export function parseRelayUrls(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((value) => value.trim())
    .filter((value) => /^wss?:\/\/\S+$/i.test(value));
}

export function readRelayText(): string {
  try {
    return localStorage.getItem(RELAYS_KEY) ?? '';
  } catch {
    return '';
  }
}

export function readRelayUrls(): string[] {
  const stored = parseRelayUrls(readRelayText());
  if (stored.length > 0) return stored;
  return parseRelayUrls(import.meta.env.VITE_RELAY_URLS ?? '');
}

export function writeRelayText(text: string): void {
  try {
    const trimmed = text.trim();
    if (trimmed) localStorage.setItem(RELAYS_KEY, trimmed);
    else localStorage.removeItem(RELAYS_KEY);
  } catch {
    // Private mode may forbid writes; the rest of the app keeps working.
  }
}

export function resetRelayText(): void {
  writeRelayText('');
}

function parseTurnUrls(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((value) => value.trim())
    .filter((value) => /^turns?:\/\/\S+$/i.test(value));
}

function isTurnServer(value: unknown): value is TurnServerConfig {
  if (!value || typeof value !== 'object') return false;
  const urls = (value as TurnServerConfig).urls;
  return typeof urls === 'string' || (Array.isArray(urls) && urls.every((url) => typeof url === 'string'));
}

/**
 * Optional TURN relays for strict NATs: either a JSON array in localStorage
 * (`pt:turn`, [{ urls, username, credential }]) or VITE_TURN_URLS /
 * VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL at build time.
 */
export function readTurnServers(): TurnServerConfig[] {
  try {
    const raw = localStorage.getItem(TURN_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const servers = parsed.filter(isTurnServer);
        if (servers.length > 0) return servers;
      }
    }
  } catch {
    // Fall through to the build-time configuration.
  }

  const urls = parseTurnUrls(import.meta.env.VITE_TURN_URLS ?? '');
  if (urls.length === 0) return [];

  const server: TurnServerConfig = { urls };
  const username = import.meta.env.VITE_TURN_USERNAME;
  const credential = import.meta.env.VITE_TURN_CREDENTIAL;
  if (username) server.username = username;
  if (credential) server.credential = credential;
  return [server];
}

/**
 * Builds the trystero config shared by pairing, presence and transfer rooms.
 */
export async function netRoomConfig(extra: Partial<JoinRoomConfig> = {}): Promise<JoinRoomConfig> {
  const stun = await getStunEnabled().catch(() => true);
  const relays = readRelayUrls();
  const turn = readTurnServers();

  const config: JoinRoomConfig = { appId: APP_ID, identity: 'local', ...extra };

  if (!stun) {
    config.rtcConfig = { ...(config.rtcConfig ?? {}), iceServers: config.rtcConfig?.iceServers ?? [] };
  }
  if (turn.length > 0) {
    config.turnConfig = [...(config.turnConfig ?? []), ...turn];
  }
  if (relays.length > 0) {
    config.relayConfig = { ...(config.relayConfig ?? {}), urls: relays, redundancy: relays.length };
  }
  return config;
}
