import pako from 'pako';
import { messages } from '../i18n';

export interface DeviceInfo {
  deviceId: string;
  name: string;
}

export interface SignalPayload {
  v: 1;
  kind: 'offer' | 'answer';
  sdp: string;
  device: DeviceInfo;
  share?: boolean;
}

const PREFIX = 'PT1.';

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const withPad = padded + '='.repeat((4 - (padded.length % 4)) % 4);
  const bin = atob(withPad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeSignal(payload: SignalPayload): string {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  return PREFIX + bytesToB64Url(pako.deflate(json));
}

export function decodeSignal(code: string): SignalPayload {
  const trimmed = code.trim().replace(/\s+/g, '');
  if (!trimmed.startsWith(PREFIX)) throw new Error(messages().errors.notPinToolCode);
  let parsed: unknown;
  try {
    const json = pako.inflate(b64UrlToBytes(trimmed.slice(PREFIX.length)), { to: 'string' });
    parsed = JSON.parse(json);
  } catch {
    throw new Error(messages().errors.corruptedCode);
  }
  const payload = parsed as SignalPayload;
  if (
    !payload ||
    payload.v !== 1 ||
    (payload.kind !== 'offer' && payload.kind !== 'answer') ||
    typeof payload.sdp !== 'string' ||
    !payload.device?.deviceId
  ) {
    throw new Error(messages().errors.wrongCode);
  }
  return payload;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

function waitForIce(pc: RTCPeerConnection, timeout = 2500): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let timer = 0;
    const finish = () => {
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    pc.addEventListener('icegatheringstatechange', check);
    timer = window.setTimeout(finish, timeout);
  });
}

function fingerprint(sdp?: string): string | null {
  const match = /a=fingerprint:sha-256 ([0-9a-fA-F:]+)/.exec(sdp ?? '');
  return match ? match[1].toLowerCase() : null;
}

export class PeerLink {
  readonly pc: RTCPeerConnection;
  dc: RTCDataChannel | null = null;
  remote: DeviceInfo | null = null;
  private openPromise: Promise<RTCDataChannel>;
  private resolveOpen: (dc: RTCDataChannel) => void = () => undefined;
  private rejectOpen: (err: Error) => void = () => undefined;
  private onMessage: ((data: string | ArrayBuffer) => void) | null = null;
  private onClosed: (() => void) | null = null;
  private closed = false;

  constructor(pc: RTCPeerConnection) {
    this.pc = pc;
    this.openPromise = new Promise((resolve, reject) => {
      this.resolveOpen = resolve;
      this.rejectOpen = reject;
    });
    // avoid unhandled rejection when nobody awaits the promise
    this.openPromise.catch(() => undefined);

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'failed' || state === 'closed' || (state === 'disconnected' && this.dc?.readyState !== 'open')) {
        this.fail(new Error(messages().errors.connectionInterrupted));
      }
    };
  }

  attach(dc: RTCDataChannel) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => {
      this.resolveOpen(dc);
    };
    dc.onclose = () => this.fail(new Error(messages().errors.channelClosed));
    dc.onmessage = (event) => {
      this.onMessage?.(event.data as string | ArrayBuffer);
    };
  }

  setHandlers(onMessage: (data: string | ArrayBuffer) => void, onClosed?: () => void) {
    this.onMessage = onMessage;
    this.onClosed = onClosed ?? null;
  }

  private fail(err: Error) {
    if (this.closed) return;
    this.closed = true;
    this.rejectOpen(err);
    this.onClosed?.();
  }

  waitOpen(timeoutMs = 25000): Promise<RTCDataChannel> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error(messages().errors.connectFailed)), timeoutMs);
      this.openPromise.then(
        (dc) => {
          window.clearTimeout(timer);
          resolve(dc);
        },
        (err) => {
          window.clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  async applyAnswer(code: string): Promise<DeviceInfo> {
    const payload = decodeSignal(code);
    if (payload.kind !== 'answer') throw new Error(messages().errors.notAnswerCode);
    this.remote = payload.device;
    await this.pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
    return payload.device;
  }

  async computeSafetyCode(): Promise<string> {
    const local = fingerprint(this.pc.localDescription?.sdp);
    const remote = fingerprint(this.pc.remoteDescription?.sdp);
    if (!local || !remote) return '';
    const parts = [local, remote].sort();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|')));
    return Array.from(new Uint8Array(digest).slice(0, 3))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }

  sendText(text: string) {
    if (this.dc?.readyState === 'open') this.dc.send(text);
  }

  async sendBinary(data: ArrayBuffer) {
    const dc = this.dc;
    if (!dc || dc.readyState !== 'open') return;
    let guard = 0;
    while (dc.bufferedAmount > 1_000_000 && guard++ < 2000) {
      await new Promise((r) => window.setTimeout(r, 15));
    }
    dc.send(data);
  }

  close() {
    this.closed = true;
    try {
      this.dc?.close();
    } catch {
      /* ignore */
    }
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
  }
}

export async function createOffer(
  device: DeviceInfo,
  stun: boolean,
  share = false,
): Promise<{ link: PeerLink; code: string }> {
  const pc = new RTCPeerConnection({ iceServers: stun ? ICE_SERVERS : [] });
  const link = new PeerLink(pc);
  link.attach(pc.createDataChannel('pin-tool-sync', { ordered: true }));
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIce(pc);
  if (!pc.localDescription) throw new Error(messages().errors.offerCreateFailed);
  const code = encodeSignal({ v: 1, kind: 'offer', sdp: pc.localDescription.sdp, device, share });
  return { link, code };
}

export async function acceptOffer(
  code: string,
  device: DeviceInfo,
  stun: boolean,
): Promise<{ link: PeerLink; answerCode: string; remote: DeviceInfo; share: boolean }> {
  const payload = decodeSignal(code);
  if (payload.kind !== 'offer') throw new Error(messages().errors.needOfferCode);
  const pc = new RTCPeerConnection({ iceServers: stun ? ICE_SERVERS : [] });
  const link = new PeerLink(pc);
  link.remote = payload.device;
  pc.ondatachannel = (event) => link.attach(event.channel);
  await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIce(pc);
  if (!pc.localDescription) throw new Error(messages().errors.answerCreateFailed);
  const answerCode = encodeSignal({ v: 1, kind: 'answer', sdp: pc.localDescription.sdp, device });
  return { link, answerCode, remote: payload.device, share: Boolean(payload.share) };
}
