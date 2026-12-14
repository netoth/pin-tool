import { joinRoom, type MessageAction, type PeerJoinContext, type PeerLeaveContext, type Room, type RoomError } from '@trystero-p2p/nostr';
import { db, deviceId, deviceName } from '../db';
import { messages } from '../i18n';
import type { PairedDevice } from '../types';
import { netRoomConfig } from './config';

/** A pairing PIN is only a short-lived room hint, never the pairing secret. */
export const PAIR_TTL_MS = 3 * 60_000;
export const PAIR_PIN_LENGTH = 6;

const PAIR_ROOM_PREFIX = 'pair-';

interface HelloMessage {
  v: 1;
  deviceId: string;
  name: string;
}

interface ConfirmMessage {
  v: 1;
  ok: boolean;
}

interface PairMessage {
  v: 1;
  roomId: string;
  secret: string;
}

export interface PairPeer {
  peerId: string;
  userId: string;
  deviceId: string;
  name: string;
}

export interface PairCallbacks {
  onPeer?: (peer: PairPeer) => void;
  onSas?: (code: string, peer: PairPeer) => void;
  onPeerConfirmed?: () => void;
  onPaired: (device: PairedDevice) => void;
  onPeerLeft?: () => void;
  onExpire?: () => void;
  onError: (error: Error) => void;
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : messages().common.genericError;
}

function randomToken(bytes: number): string {
  const buffer = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = '';
  for (const byte of buffer) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function makePairPin(): string {
  const [a, b, c, d] = crypto.getRandomValues(new Uint8Array(4));
  const value = (((a << 24) | (b << 16) | (c << 8) | d) >>> 0) % 1_000_000;
  return String(value).padStart(PAIR_PIN_LENGTH, '0');
}

export function normalizePin(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\s+/g, '');
  return new RegExp(`^\\d{${PAIR_PIN_LENGTH}}$`).test(digits) ? digits : null;
}

/** Accepts either a bare PIN or a full #/pair/<pin> link (for QR scans). */
export function extractPairPin(value: string): string | null {
  const direct = normalizePin(value);
  if (direct) return direct;
  const match = /#\/?pair\/(\d{6})/.exec(value);
  return match ? match[1] : null;
}

export function pairLink(pin: string): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}#/pair/${pin}`;
}

export function formatPairPin(pin: string): string {
  return `${pin.slice(0, 3)} ${pin.slice(3)}`;
}

function pairRoomId(pin: string): string {
  return `${PAIR_ROOM_PREFIX}${pin}`;
}

/**
 * Short authentication string derived from both self-certifying identities.
 * The P-256 identity is bound to the DTLS fingerprint, so matching codes on
 * both screens rule out a signalling relay substituting its own peer.
 */
export async function safetyCode(a: string, b: string): Promise<string> {
  const parts = [a, b].sort();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`pin-tool-pair|${parts[0]}|${parts[1]}`));
  return Array.from(new Uint8Array(digest).slice(0, 3))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export class PairSession {
  readonly pin: string;
  readonly expiresAt: number;

  private readonly room: Room;
  private readonly callbacks: PairCallbacks;
  private readonly hello: MessageAction<HelloMessage>;
  private readonly confirm: MessageAction<ConfirmMessage>;
  private readonly pair: MessageAction<PairMessage>;
  private readonly self = { userId: '', deviceId: deviceId(), name: deviceName() };
  private readonly unsubs: Array<() => void> = [];
  private peer: PairPeer | null = null;
  private selfConfirmed = false;
  private peerConfirmed = false;
  private paired = false;
  private closed = false;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(pin: string, room: Room, callbacks: PairCallbacks, ttlMs: number) {
    this.pin = pin;
    this.callbacks = callbacks;
    this.room = room;
    this.expiresAt = Date.now() + ttlMs;
    this.hello = room.makeAction<HelloMessage>('pt-pair-hello');
    this.confirm = room.makeAction<ConfirmMessage>('pt-pair-confirm');
    this.pair = room.makeAction<PairMessage>('pt-pair-data');
  }

  /** Joins the ephemeral PIN room and starts listening for the second device. */
  static async open(pin: string, callbacks: PairCallbacks, ttlMs = PAIR_TTL_MS): Promise<PairSession> {
    const config = await netRoomConfig({ maxUsers: 2 });
    const room = joinRoom(config, pairRoomId(pin));
    try {
      await room.ready;
    } catch (error) {
      await room.leave().catch(() => undefined);
      throw error;
    }
    const session = new PairSession(pin, room, callbacks, ttlMs);
    await session.init();
    return session;
  }

  private async init(): Promise<void> {
    const self = await this.room.getSelf();
    this.self.userId = self.userId;

    this.hello.onMessage((data, context) => {
      if (this.closed || this.peer) return;
      if (!data || data.v !== 1 || typeof data.deviceId !== 'string') return;
      const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : messages().common.device;
      this.adoptPeer(context.peerId, context.userId, data.deviceId, name);
    });

    this.confirm.onMessage((data, context) => {
      if (this.closed || !this.peer || context.userId !== this.peer.userId) return;
      if (!data || data.v !== 1) return;
      if (!data.ok) {
        this.callbacks.onError(new Error(messages().pair.declined));
        this.close();
        return;
      }
      this.peerConfirmed = true;
      this.callbacks.onPeerConfirmed?.();
      void this.maybeFinish();
    });

    this.pair.onMessage((data, context) => {
      if (this.closed || this.paired || !this.peer || context.userId !== this.peer.userId) return;
      // Credentials are only trusted after both sides compared the SAS code.
      if (!this.selfConfirmed || !this.peerConfirmed) return;
      if (!data || data.v !== 1 || typeof data.roomId !== 'string' || typeof data.secret !== 'string') return;
      if (!data.roomId || !data.secret) return;
      this.paired = true;
      void this.save({
        id: this.peer.deviceId,
        name: this.peer.name,
        roomId: data.roomId,
        secret: data.secret,
        pairedAt: Date.now(),
      }).then(
        (device) => this.callbacks.onPaired(device),
        (error) => {
          this.paired = false;
          this.callbacks.onError(new Error(errText(error)));
        },
      );
    });

    this.unsubs.push(
      this.room.onPeerJoin((context) => void this.greet(context), { replay: true }),
      this.room.onPeerLeave((context) => this.handlePeerLeave(context)),
      this.room.onError((error) => this.handleRoomError(error)),
    );

    this.expiryTimer = setTimeout(() => {
      if (this.paired) return;
      this.callbacks.onExpire?.();
      this.close();
    }, Math.max(5_000, this.expiresAt - Date.now()));
  }

  private async greet(context: PeerJoinContext): Promise<void> {
    if (this.closed || this.peer) return;
    try {
      await this.hello.send({ v: 1, deviceId: this.self.deviceId, name: this.self.name }, { target: context.peerId });
    } catch {
      // The peer also greets us on join; a failed first hello is not fatal.
    }
  }

  private adoptPeer(peerId: string, userId: string, id: string, name: string): void {
    if (id === this.self.deviceId) {
      this.callbacks.onError(new Error(messages().pair.sameDevice));
      this.close();
      return;
    }
    this.peer = { peerId, userId, deviceId: id, name };
    this.callbacks.onPeer?.(this.peer);
    void safetyCode(this.self.userId, userId).then(
      (code) => {
        if (this.closed || !this.peer) return;
        this.callbacks.onSas?.(code, this.peer);
      },
      (error) => this.callbacks.onError(new Error(errText(error))),
    );
  }

  private isIssuer(): boolean {
    const peer = this.peer;
    if (!peer) return false;
    if (this.self.userId !== peer.userId) return this.self.userId < peer.userId;
    return this.self.deviceId < peer.deviceId;
  }

  /** Called when the user confirms that the SAS code matches the other screen. */
  confirmMatch(): void {
    const peer = this.peer;
    if (this.closed || !peer || this.selfConfirmed) return;
    this.selfConfirmed = true;
    this.confirm.send({ v: 1, ok: true }, { target: peer.peerId }).catch((error) => {
      this.selfConfirmed = false;
      this.callbacks.onError(new Error(errText(error)));
    });
    void this.maybeFinish();
  }

  /** Explicitly refuses the pairing; the other device shows the same event. */
  decline(): void {
    const peer = this.peer;
    if (!this.closed && peer && !this.paired) {
      this.confirm.send({ v: 1, ok: false }, { target: peer.peerId }).catch(() => undefined);
    }
    this.close();
  }

  private async maybeFinish(): Promise<void> {
    const peer = this.peer;
    if (this.closed || this.paired || !peer || !this.selfConfirmed || !this.peerConfirmed) return;
    if (!this.isIssuer()) return;

    this.paired = true;
    try {
      const roomId = randomToken(18);
      const secret = randomToken(32);
      const device = await this.save({ id: peer.deviceId, name: peer.name, roomId, secret, pairedAt: Date.now() });
      await this.pair.send({ v: 1, roomId, secret }, { target: peer.peerId });
      this.callbacks.onPaired(device);
    } catch (error) {
      this.paired = false;
      this.callbacks.onError(new Error(errText(error)));
    }
  }

  private async save(device: PairedDevice): Promise<PairedDevice> {
    await db.pairedDevices.put(device);
    return device;
  }

  private handlePeerLeave(context: PeerLeaveContext): void {
    if (!this.peer || context.userId !== this.peer.userId) return;
    this.peer = null;
    this.selfConfirmed = false;
    this.peerConfirmed = false;
    if (!this.paired) this.callbacks.onPeerLeft?.();
  }

  private handleRoomError(error: RoomError): void {
    if (this.closed) return;
    console.warn('[pin-tool] pairing room error', error.code, error.message);
    const text =
      error.code === 'relay-failed'
        ? messages().pair.relayFailed
        : error.code === 'room-full'
          ? messages().pair.roomFull
          : error.code === 'identity-failed'
            ? messages().errors.initDevice
            : messages().pair.networkError;
    this.callbacks.onError(new Error(text));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    for (const unsubscribe of this.unsubs.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // Listeners may already be gone after a relay failure.
      }
    }
    this.room.leave().catch(() => undefined);
  }
}
