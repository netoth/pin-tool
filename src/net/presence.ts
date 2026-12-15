import {
  joinRoom,
  type MessageAction,
  type PeerJoinContext,
  type PeerLeaveContext,
  type Room,
  type RoomError,
} from '@trystero-p2p/nostr';
import { liveQuery } from 'dexie';
import {
  buildSnapshotForNote,
  db,
  deviceId,
  deviceName,
  mergeSnapshot,
  missingFileIds,
  missingImageIds,
  newId,
  putFile,
  putImage,
} from '../db';
import { fill, messages } from '../i18n';
import type { FileMeta, PairedDevice, Snapshot } from '../types';
import { toast } from '../lib/toast';
import { netRoomConfig } from './config';

const PRESENCE_ACTION = 'pt-presence';
const OFFER_ACTION = 'pt-share-offer';
const REPLY_ACTION = 'pt-share-reply';
const IMAGE_ACTION = 'pt-share-image';
const FILE_ACTION = 'pt-share-file';

const OFFER_TIMEOUT_MS = 2 * 60_000;
const COMPLETE_TIMEOUT_MS = 90_000;
const PROMPT_TIMEOUT_MS = 3 * 60_000;

export interface IncomingShare {
  transfer: string;
  deviceId: string;
  deviceName: string;
  kind: 'note' | 'board';
  title: string;
  entities: number;
  images: number;
  files: number;
  snapshot: Snapshot;
}

export interface DevicesSnapshot {
  online: Readonly<Record<string, true>>;
  errors: Readonly<Record<string, string>>;
  pending: IncomingShare | null;
  version: number;
}

export interface SendStatus {
  phase: 'waiting' | 'sending' | 'finishing';
  sent?: number;
  total?: number;
}

export interface SendResult {
  entities: number;
  images: number;
  files: number;
}

interface PresenceMessage {
  v: 1;
  deviceId: string;
  name: string;
}

interface OfferMessage {
  v: 1;
  transfer: string;
  kind: 'note' | 'board';
  title: string;
  snapshot: Snapshot;
}

interface ReplyMessage {
  v: 1;
  transfer: string;
  accepted?: boolean;
  missing?: string[];
  missingFiles?: string[];
  imagesDone?: boolean;
  complete?: boolean;
}

interface ImageMetaMessage {
  v: 1;
  transfer: string;
  imageId: string;
}

interface FileMetaMessage {
  v: 1;
  transfer: string;
  fileId: string;
}

interface Waiter<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

interface OutgoingTransfer {
  transfer: string;
  waiter: Waiter<ReplyMessage> | null;
}

interface IncomingTransfer {
  transfer: string;
  snapshot: Snapshot;
  missingImages: Set<string>;
  missingFiles: Set<string>;
  receivedImages: number;
  receivedFiles: number;
  changed: number;
}

interface ChannelEvents {
  changed: () => void;
  offer: (share: IncomingShare) => void;
  offerClosed: (transfer: string) => void;
  received: (share: IncomingShare, changed: number, images: number) => void;
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : messages().common.genericError;
}

function countEntities(snapshot: Snapshot): number {
  return snapshot.notes.length + snapshot.windows.length + snapshot.pins.length + snapshot.edges.length;
}

function waitForReply<T>(set: (waiter: Waiter<T>) => void, ms: number, text: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(text));
    }, ms);
    set({
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
  });
}

/**
 * A live connection to one paired device. The room id and password are the
 * credentials exchanged during pairing, so only the two paired devices can
 * find each other.
 */
class DeviceChannel {
  readonly id: string;
  online = false;
  error = '';

  private device: PairedDevice;
  private events: ChannelEvents;
  private room: Room | null = null;
  private presenceAction: MessageAction<PresenceMessage> | null = null;
  private offerAction: MessageAction<OfferMessage> | null = null;
  private replyAction: MessageAction<ReplyMessage> | null = null;
  private imageAction: MessageAction<Blob> | null = null;
  private fileAction: MessageAction<Blob> | null = null;
  private unsubs: Array<() => void> = [];
  private peerId: string | null = null;
  private started = false;
  private closed = false;
  private lastSeenWrite = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private outgoing: OutgoingTransfer | null = null;
  private incoming: IncomingTransfer | null = null;
  private pending: IncomingShare | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(device: PairedDevice, events: ChannelEvents) {
    this.device = device;
    this.id = device.id;
    this.events = events;
  }

  update(device: PairedDevice): void {
    this.device = device;
  }

  needsReconnect(device: PairedDevice): boolean {
    return device.roomId !== this.device.roomId || device.secret !== this.device.secret;
  }

  get autoAccept(): boolean {
    return this.device.autoAccept === true;
  }

  async connect(): Promise<void> {
    if (this.started || this.closed) return;
    this.started = true;
    try {
      const config = await netRoomConfig({ password: this.device.secret, maxUsers: 2 });
      if (this.closed) return;
      const room = joinRoom(config, this.device.roomId);
      this.room = room;
      this.presenceAction = room.makeAction<PresenceMessage>(PRESENCE_ACTION);
      this.offerAction = room.makeAction<OfferMessage>(OFFER_ACTION);
      this.replyAction = room.makeAction<ReplyMessage>(REPLY_ACTION);
      this.imageAction = room.makeAction<Blob>(IMAGE_ACTION);
      this.fileAction = room.makeAction<Blob>(FILE_ACTION);

      this.presenceAction.onMessage((data, context) => this.handlePresence(data, context.peerId));
      this.offerAction.onMessage((data, context) => {
        if (context.peerId === this.peerId) void this.handleOffer(data);
      });
      this.replyAction.onMessage((data, context) => {
        if (context.peerId === this.peerId) this.handleReply(data);
      });
      this.imageAction.onMessage((data, context) => {
        if (context.peerId === this.peerId) void this.handleImage(data, context.metadata);
      });
      this.fileAction.onMessage((data, context) => {
        if (context.peerId === this.peerId) void this.handleFile(data, context.metadata);
      });

      this.unsubs.push(
        room.onPeerJoin((context) => void this.handlePeerJoin(context), { replay: true }),
        room.onPeerLeave((context) => this.handlePeerLeave(context)),
        room.onError((roomError) => this.handleRoomError(roomError)),
      );
      await room.ready;
    } catch (error) {
      this.started = false;
      if (this.closed) return;
      this.error = errText(error);
      this.events.changed();
      this.scheduleRetry();
    }
  }

  private disposeRoom(): void {
    for (const unsubscribe of this.unsubs.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // Listeners can already be gone after a relay failure.
      }
    }
    this.room?.leave().catch(() => undefined);
    this.room = null;
    this.presenceAction = null;
    this.offerAction = null;
    this.replyAction = null;
    this.imageAction = null;
    this.fileAction = null;
    this.peerId = null;
    this.online = false;
  }

  private scheduleRetry(): void {
    if (this.closed || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.closed) return;
      this.disposeRoom();
      this.started = false;
      void this.connect();
    }, 20_000);
  }

  private announce(): void {
    if (!this.presenceAction || !this.peerId) return;
    this.presenceAction
      .send({ v: 1, deviceId: deviceId(), name: deviceName() }, { target: this.peerId })
      .catch(() => undefined);
  }

  private async handlePeerJoin(context: PeerJoinContext): Promise<void> {
    if (this.closed) return;
    this.peerId = context.peerId;
    this.announce();
  }

  private handlePresence(data: PresenceMessage, peerId: string): void {
    if (this.closed) return;
    if (data && data.deviceId && data.deviceId !== this.device.id) {
      this.error = messages().devices.identityMismatch;
      this.events.changed();
      return;
    }
    if (!data || data.v !== 1 || typeof data.deviceId !== 'string') return;
    if (this.peerId && this.peerId !== peerId) return;
    // Presence can arrive before the replayed join event; accept the peer id
    // from the message instead of dropping the announcement.
    this.peerId = peerId;
    const wasOnline = this.online;
    this.online = true;
    this.error = '';
    const now = Date.now();
    if (now - this.lastSeenWrite > 60_000) {
      this.lastSeenWrite = now;
      void db.pairedDevices.update(this.id, { lastSeenAt: now }).catch(() => undefined);
    }
    if (!wasOnline) this.events.changed();
  }

  private handlePeerLeave(context: PeerLeaveContext): void {
    if (context.peerId !== this.peerId) return;
    this.peerId = null;
    const wasOnline = this.online;
    this.online = false;
    this.failOutgoing(new Error(messages().devices.offline));
    this.incoming = null;
    const pending = this.pending;
    if (pending) {
      this.clearPending();
      this.events.offerClosed(pending.transfer);
      toast(messages().devices.offline, 'error');
    }
    if (wasOnline) this.events.changed();
  }

  private handleRoomError(error: RoomError): void {
    if (this.closed) return;
    if (error.code === 'relay-failed') {
      this.error = messages().pair.relayFailed;
    } else if (error.code === 'room-full') {
      this.error = messages().devices.busy;
    } else if (error.code === 'identity-failed') {
      this.error = messages().errors.initDevice;
    } else {
      this.error = messages().pair.networkError;
    }
    console.warn('[pin-tool] device room error', error.code, error.message);
    this.online = false;
    this.events.changed();
    if (error.code === 'relay-failed') this.scheduleRetry();
  }

  private failOutgoing(error: Error): void {
    const outgoing = this.outgoing;
    this.outgoing = null;
    outgoing?.waiter?.reject(error);
  }

  /* ---------------------------------------------------------- outgoing */

  async sendSnapshot(snapshot: Snapshot, onStatus?: (status: SendStatus) => void): Promise<SendResult> {
    if (!this.online || !this.peerId) throw new Error(messages().devices.offline);
    if (this.outgoing || this.incoming || this.pending) throw new Error(messages().devices.busy);
    const offer = this.offerAction;
    const reply = this.replyAction;
    const image = this.imageAction;
    const fileAction = this.fileAction;
    if (!offer || !reply || !image || !fileAction) throw new Error(messages().pair.networkError);

    const transfer = newId();
    const note = snapshot.notes[0];
    if (!note) throw new Error(messages().share.nothingToSend);

    this.outgoing = { transfer, waiter: null };
    try {
      onStatus?.({ phase: 'waiting' });
      // Register the waiter before sending: a busy device declines instantly,
      // and the reply must not be dropped.
      const acceptedReply = waitForReply<ReplyMessage>(
        (waiter) => {
          if (this.outgoing?.transfer === transfer) this.outgoing.waiter = waiter;
        },
        OFFER_TIMEOUT_MS,
        messages().share.noAnswer,
      );
      try {
        await offer.send(
          { v: 1, transfer, kind: note.kind, title: note.title, snapshot },
          { target: this.peerId },
        );
      } catch (error) {
        acceptedReply.catch(() => undefined);
        throw error;
      }
      const accepted = await acceptedReply;
      if (!accepted.accepted) throw new Error(messages().share.peerDeclined);

      const missingImages = accepted.missing ?? [];
      const missingFiles = accepted.missingFiles ?? [];
      let sentImages = 0;
      for (const imageId of missingImages) {
        const rec = await db.images.get(imageId);
        const meta = snapshot.images.find((item) => item.id === imageId);
        if (!rec || !meta) continue;
        onStatus?.({ phase: 'sending', sent: sentImages, total: missingImages.length + missingFiles.length });
        await image.send(rec.blob, {
          target: this.peerId ?? undefined,
          metadata: { v: 1, transfer, imageId } satisfies ImageMetaMessage,
        });
        sentImages += 1;
      }

      let sentFiles = 0;
      for (const fileId of missingFiles) {
        const rec = await db.files.get(fileId);
        const meta = (snapshot.files ?? []).find((item) => item.id === fileId);
        if (!rec || !meta) continue;
        onStatus?.({ phase: 'sending', sent: sentImages + sentFiles, total: missingImages.length + missingFiles.length });
        await fileAction.send(rec.blob, {
          target: this.peerId ?? undefined,
          metadata: { v: 1, transfer, fileId } satisfies FileMetaMessage,
        });
        sentFiles += 1;
      }

      onStatus?.({ phase: 'finishing', sent: sentImages + sentFiles, total: missingImages.length + missingFiles.length });
      const done = waitForReply<ReplyMessage>(
        (waiter) => {
          if (this.outgoing?.transfer === transfer) this.outgoing.waiter = waiter;
        },
        COMPLETE_TIMEOUT_MS,
        messages().errors.deviceNoConfirm,
      );
      await reply.send({ v: 1, transfer, imagesDone: true }, { target: this.peerId });
      await done;

      await db.pairedDevices.update(this.id, { lastShareAt: Date.now() }).catch(() => undefined);
      return { entities: countEntities(snapshot), images: sentImages, files: sentFiles };
    } finally {
      if (this.outgoing?.transfer === transfer) this.outgoing = null;
    }
  }

  /* ---------------------------------------------------------- incoming */

  async handleOffer(data: OfferMessage): Promise<void> {
    if (this.closed) return;
    if (!data || data.v !== 1 || typeof data.transfer !== 'string' || !data.snapshot) return;
    const note = data.snapshot.notes[0];
    if (!note || !this.offerAction || !this.replyAction) return;

    if (this.incoming || this.outgoing || this.pending) {
      this.replyAction
        .send({ v: 1, transfer: data.transfer, accepted: false }, { target: this.peerId ?? undefined })
        .catch(() => undefined);
      return;
    }

    const share: IncomingShare = {
      transfer: data.transfer,
      deviceId: this.id,
      deviceName: this.device.name,
      kind: note.kind,
      title: note.title,
      entities: countEntities(data.snapshot),
      images: (data.snapshot.images ?? []).length,
      files: (data.snapshot.files ?? []).length,
      snapshot: data.snapshot,
    };

    if (this.autoAccept) {
      await this.acceptOffer(share);
      return;
    }

    this.pending = share;
    this.events.offer(share);
    this.pendingTimer = setTimeout(() => {
      if (!this.pending) return;
      this.clearPending();
      this.events.offerClosed(share.transfer);
      this.replyAction
        ?.send({ v: 1, transfer: share.transfer, accepted: false }, { target: this.peerId ?? undefined })
        .catch(() => undefined);
    }, PROMPT_TIMEOUT_MS);
  }

  async respond(transfer: string, accepted: boolean): Promise<void> {
    const share = this.pending;
    if (!share || share.transfer !== transfer) return;
    this.clearPending();
    this.events.offerClosed(transfer);
    if (!accepted) {
      this.replyAction
        ?.send({ v: 1, transfer, accepted: false }, { target: this.peerId ?? undefined })
        .catch(() => undefined);
      return;
    }
    await this.acceptOffer(share);
  }

  private clearPending(): void {
    this.pending = null;
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  private async acceptOffer(share: IncomingShare): Promise<void> {
    const reply = this.replyAction;
    if (!reply) return;
    try {
      const changed = await mergeSnapshot(share.snapshot);
      const missingImages = await missingImageIds(share.snapshot.images.map((item) => item.id));
      const missingFiles = await missingFileIds((share.snapshot.files ?? []).map((item) => item.id));
      this.incoming = {
        transfer: share.transfer,
        snapshot: share.snapshot,
        missingImages: new Set(missingImages),
        missingFiles: new Set(missingFiles),
        receivedImages: 0,
        receivedFiles: 0,
        changed,
      };
      await reply.send(
        { v: 1, transfer: share.transfer, accepted: true, missing: missingImages, missingFiles },
        { target: this.peerId ?? undefined },
      );
      this.events.changed();
    } catch (error) {
      await reply
        .send({ v: 1, transfer: share.transfer, accepted: false }, { target: this.peerId ?? undefined })
        .catch(() => undefined);
      toast(errText(error), 'error');
    }
  }

  private async handleImage(blob: Blob, metadata: unknown): Promise<void> {
    const incoming = this.incoming;
    if (!incoming || !blob) return;
    const meta = metadata as ImageMetaMessage | undefined;
    if (!meta || meta.v !== 1 || meta.transfer !== incoming.transfer || typeof meta.imageId !== 'string') return;
    if (!incoming.missingImages.has(meta.imageId)) return;
    const imageMeta = incoming.snapshot.images.find((item) => item.id === meta.imageId);
    if (!imageMeta) return;
    try {
      await putImage(blob, imageMeta, meta.imageId);
      incoming.missingImages.delete(meta.imageId);
      incoming.receivedImages += 1;
      this.events.changed();
    } catch (error) {
      console.warn('[pin-tool] image save failed', error);
    }
  }

  private async handleFile(blob: Blob, metadata: unknown): Promise<void> {
    const incoming = this.incoming;
    if (!incoming || !blob) return;
    const meta = metadata as FileMetaMessage | undefined;
    if (!meta || meta.v !== 1 || meta.transfer !== incoming.transfer || typeof meta.fileId !== 'string') return;
    if (!incoming.missingFiles.has(meta.fileId)) return;
    const fileMeta = (incoming.snapshot.files ?? []).find((item) => item.id === meta.fileId);
    if (!fileMeta) return;
    try {
      await putFile(blob, fileMeta, meta.fileId);
      incoming.missingFiles.delete(meta.fileId);
      incoming.receivedFiles += 1;
      this.events.changed();
    } catch (error) {
      console.warn('[pin-tool] file save failed', error);
    }
  }

  private handleReply(data: ReplyMessage): void {
    if (!data || data.v !== 1) return;
    if (this.outgoing?.transfer === data.transfer) {
      this.outgoing.waiter?.resolve(data);
      this.outgoing.waiter = null;
      return;
    }
    const incoming = this.incoming;
    if (!incoming || incoming.transfer !== data.transfer) return;
    if (data.imagesDone) {
      void this.completeIncoming(incoming);
    }
  }

  private async completeIncoming(incoming: IncomingTransfer): Promise<void> {
    if (this.incoming?.transfer !== incoming.transfer) return;
    // The completion notice may arrive while the last blob is still being
    // written to IndexedDB. Keep accepting until all expected blobs have
    // landed, then confirm.
    const started = Date.now();
    while ((incoming.missingImages.size > 0 || incoming.missingFiles.size > 0) && Date.now() - started < 8_000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (this.incoming?.transfer !== incoming.transfer) return;
    this.incoming = null;
    const assets = incoming.receivedImages + incoming.receivedFiles;
    this.replyAction
      ?.send({ v: 1, transfer: incoming.transfer, complete: true }, { target: this.peerId ?? undefined })
      .catch(() => undefined);
    await db.pairedDevices.update(this.id, { lastShareAt: Date.now() }).catch(() => undefined);
    const note = incoming.snapshot.notes[0];
    const share: IncomingShare = {
      transfer: incoming.transfer,
      deviceId: this.id,
      deviceName: this.device.name,
      kind: note?.kind ?? 'note',
      title: note?.title ?? '',
      entities: countEntities(incoming.snapshot),
      images: (incoming.snapshot.images ?? []).length,
      files: (incoming.snapshot.files ?? []).length,
      snapshot: incoming.snapshot,
    };
    this.events.received(share, incoming.changed, assets);
    this.events.changed();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.clearPending();
    this.failOutgoing(new Error(messages().errors.disconnected));
    this.incoming = null;
    this.online = false;
    this.disposeRoom();
    this.events.changed();
  }
}

class PresenceManager {
  private channels = new Map<string, DeviceChannel>();
  private subscription: { unsubscribe: () => void } | null = null;
  private listeners = new Set<() => void>();
  private pending: IncomingShare | null = null;
  private started = false;
  private snapshot: DevicesSnapshot = { online: {}, errors: {}, pending: null, version: 0 };

  start(): void {
    if (this.started) return;
    this.started = true;
    this.subscription = liveQuery(() => db.pairedDevices.toArray()).subscribe({
      next: (devices) => this.sync(devices),
      error: (error) => console.warn('[pin-tool] paired devices lookup failed', error),
    });
  }

  private sync(devices: PairedDevice[]): void {
    const present = new Set(devices.map((device) => device.id));
    for (const [id, channel] of this.channels) {
      if (!present.has(id)) {
        channel.close();
        this.channels.delete(id);
      }
    }
    for (const device of devices) {
      const channel = this.channels.get(device.id);
      if (!channel) {
        const created = new DeviceChannel(device, this.events);
        this.channels.set(device.id, created);
        void created.connect();
        continue;
      }
      if (channel.needsReconnect(device)) {
        channel.close();
        const created = new DeviceChannel(device, this.events);
        this.channels.set(device.id, created);
        void created.connect();
      } else {
        channel.update(device);
      }
    }
    this.publish();
  }

  private events: ChannelEvents = {
    changed: () => this.publish(),
    offer: (share) => {
      if (this.pending) {
        const channel = this.channels.get(share.deviceId);
        void channel?.respond(share.transfer, false);
        return;
      }
      this.pending = share;
      this.publish();
    },
    offerClosed: (transfer) => {
      if (this.pending?.transfer === transfer) {
        this.pending = null;
        this.publish();
      }
    },
    received: (share) => {
      const name = share.deviceName || messages().common.device;
      toast(fill(messages().share.receivedToast, { name }));
    },
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DevicesSnapshot => this.snapshot;

  private publish(): void {
    const online: Record<string, true> = {};
    const errors: Record<string, string> = {};
    for (const [id, channel] of this.channels) {
      if (channel.online) online[id] = true;
      if (channel.error) errors[id] = channel.error;
    }
    this.snapshot = {
      online,
      errors,
      pending: this.pending,
      version: this.snapshot.version + 1,
    };
    for (const listener of this.listeners) listener();
  }

  async send(deviceIdValue: string, noteId: string, onStatus?: (status: SendStatus) => void): Promise<SendResult> {
    const channel = this.channels.get(deviceIdValue);
    if (!channel) throw new Error(messages().devices.notPaired);
    const snapshot = await buildSnapshotForNote(noteId);
    if (!snapshot) throw new Error(messages().share.nothingToSend);
    return channel.sendSnapshot(snapshot, onStatus);
  }

  async acceptPending(): Promise<void> {
    const pending = this.pending;
    if (!pending) return;
    const channel = this.channels.get(pending.deviceId);
    if (!channel) return;
    await channel.respond(pending.transfer, true);
  }

  declinePending(): void {
    const pending = this.pending;
    if (!pending) return;
    void this.respond(pending.transfer, false);
  }

  private async respond(transfer: string, accepted: boolean): Promise<void> {
    const pending = this.pending;
    if (!pending || pending.transfer !== transfer) return;
    const channel = this.channels.get(pending.deviceId);
    this.pending = null;
    this.publish();
    if (channel) await channel.respond(transfer, accepted);
  }
}

export const presence = new PresenceManager();
