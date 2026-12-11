import { buildSnapshot, db, mergeSnapshot, missingImageIds, putImage } from '../db';
import type { ImageMeta, Snapshot } from '../types';
import { fill, messages } from '../i18n';
import type { PeerLink } from './link';

interface Waiter<T> {
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

export interface SessionOptions {
  onStatus?: (text: string) => void;
  onRemoteChanged?: (count: number) => void;
  onRemoteImages?: (count: number) => void;
  onClosed?: () => void;
  /** Returns the data to send. Defaults to the whole database. */
  snapshot?: () => Promise<Snapshot | null>;
}

function waitFor<T>(
  ms: number,
  message: string,
  set: (waiter: Waiter<T>) => void,
  clear: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      clear();
      reject(new Error(message));
    }, ms);
    set({
      resolve: (value) => {
        window.clearTimeout(timer);
        clear();
        resolve(value);
      },
      reject: (err) => {
        window.clearTimeout(timer);
        clear();
        reject(err);
      },
    });
  });
}

export class SyncSession {
  private link: PeerLink;
  private opts: SessionOptions;
  private incoming: { meta: ImageMeta; chunks: ArrayBuffer[]; received: number } | null = null;
  private snapshotWaiter: Waiter<Snapshot> | null = null;
  private ackWaiter: Waiter<string[]> | null = null;
  private imagesWaiter: Waiter<void> | null = null;
  private pushWaiter: Waiter<void> | null = null;
  private receivingPush = false;
  private remoteImages = 0;
  private remoteReady = false;
  private readyWaiter: (() => void) | null = null;

  constructor(link: PeerLink, opts: SessionOptions = {}) {
    this.link = link;
    this.opts = opts;
    link.setHandlers(
      (data) => void this.handle(data),
      () => {
        this.fail(new Error(messages().errors.connectionClosed));
        this.opts.onClosed?.();
      },
    );
    this.send({ type: 'sync-ready' });
  }

  private markReady() {
    this.remoteReady = true;
    this.readyWaiter?.();
    this.readyWaiter = null;
  }

  private waitReady(timeout = 15_000): Promise<void> {
    if (this.remoteReady) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const ping = () => this.send({ type: 'sync-ready' });
      ping();
      const interval = window.setInterval(ping, 900);
      const timer = window.setTimeout(() => {
        window.clearInterval(interval);
        this.readyWaiter = null;
        reject(new Error(messages().errors.deviceNotReady));
      }, timeout);
      this.readyWaiter = () => {
        window.clearTimeout(timer);
        window.clearInterval(interval);
        resolve();
      };
    });
  }

  /** Resolves when the other side has created its session and can accept messages. */
  waitRemoteReady(timeout = 15_000): Promise<void> {
    return this.waitReady(timeout);
  }

  private async getSnapshot(): Promise<Snapshot> {
    const snapshot = this.opts.snapshot ? await this.opts.snapshot() : await buildSnapshot();
    if (!snapshot) throw new Error(messages().errors.nothingToSend);
    return snapshot;
  }

  private send(message: unknown) {
    this.link.sendText(JSON.stringify(message));
  }

  private fail(err: Error) {
    this.snapshotWaiter?.reject(err);
    this.ackWaiter?.reject(err);
    this.imagesWaiter?.reject(err);
    this.pushWaiter?.reject(err);
  }

  private async handle(data: string | ArrayBuffer) {
    if (typeof data !== 'string') {
      this.onChunk(data);
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (message.type) {
      case 'sync-ready': {
        this.markReady();
        this.send({ type: 'sync-ready-ack' });
        break;
      }
      case 'sync-ready-ack': {
        this.markReady();
        break;
      }
      case 'snapshot-request': {
        this.opts.onStatus?.(messages().sync.requestingData);
        const snapshot = await this.getSnapshot();
        this.send({ type: 'snapshot', data: snapshot, pull: true });
        break;
      }
      case 'snapshot': {
        const snapshot = message.data as Snapshot;
        if (message.pull) {
          this.snapshotWaiter?.resolve(snapshot);
        } else {
          this.receivingPush = true;
          const changed = await mergeSnapshot(snapshot);
          this.opts.onRemoteChanged?.(changed);
          const missing = await missingImageIds(snapshot.images.map((i) => i.id));
          this.send({ type: 'snapshot-ack', missing });
        }
        break;
      }
      case 'snapshot-ack': {
        this.ackWaiter?.resolve((message.missing as string[]) ?? []);
        break;
      }
      case 'images-request': {
        const ids = (message.ids as string[]) ?? [];
        this.opts.onStatus?.(fill(messages().sync.sendingImages, { count: ids.length }));
        await this.sendImages(ids);
        this.send({ type: 'images-done' });
        break;
      }
      case 'images-done': {
        this.imagesWaiter?.resolve();
        if (this.receivingPush) {
          this.receivingPush = false;
          this.opts.onRemoteImages?.(this.remoteImages);
          this.remoteImages = 0;
          this.send({ type: 'push-complete' });
        }
        break;
      }
      case 'push-complete': {
        this.pushWaiter?.resolve();
        break;
      }
      case 'image-start': {
        this.incoming = { meta: message.meta as ImageMeta, chunks: [], received: 0 };
        break;
      }
      case 'image-end': {
        await this.finishImage(String(message.id));
        break;
      }
      default:
        break;
    }
  }

  private onChunk(data: ArrayBuffer) {
    if (!this.incoming) return;
    this.incoming.chunks.push(data);
    this.incoming.received += data.byteLength;
  }

  private async finishImage(id: string) {
    const incoming = this.incoming;
    this.incoming = null;
    if (!incoming || incoming.meta.id !== id) return;
    const blob = new Blob(incoming.chunks, { type: incoming.meta.mime });
    await putImage(
      blob,
      {
        mime: incoming.meta.mime,
        width: incoming.meta.width,
        height: incoming.meta.height,
        size: incoming.meta.size,
      },
      incoming.meta.id,
    );
    this.remoteImages++;
    this.opts.onStatus?.(fill(messages().sync.imageReceivedKb, { kb: Math.round(incoming.received / 1024) }));
  }

  private async sendImages(ids: string[]) {
    for (const id of ids) {
      const rec = await db.images.get(id);
      const meta = await db.imageMeta.get(id);
      if (!rec || !meta) continue;
      this.send({ type: 'image-start', meta });
      const buffer = await rec.blob.arrayBuffer();
      const chunk = 48 * 1024;
      for (let offset = 0; offset < buffer.byteLength; offset += chunk) {
        await this.link.sendBinary(buffer.slice(offset, Math.min(offset + chunk, buffer.byteLength)));
      }
      this.send({ type: 'image-end', id });
    }
  }

  async push(): Promise<{ entities: number; images: number }> {
    const snapshot = await this.getSnapshot();
    this.opts.onStatus?.(messages().sync.sendingData);
    await this.waitRemoteReady();

    const ack = waitFor<string[]>(
      30_000,
      messages().errors.deviceNoResponse,
      (w) => (this.ackWaiter = w),
      () => (this.ackWaiter = null),
    );
    this.send({ type: 'snapshot', data: snapshot });
    const missing = await ack;

    if (missing.length > 0) {
      this.opts.onStatus?.(fill(messages().sync.sendingImages, { count: missing.length }));
      await this.sendImages(missing);
    }
    this.send({ type: 'images-done' });

    await waitFor<void>(
      90_000,
      messages().errors.deviceNoConfirm,
      (w) => (this.pushWaiter = w),
      () => (this.pushWaiter = null),
    );

    return {
      entities: snapshot.notes.length + snapshot.windows.length + snapshot.pins.length + snapshot.edges.length,
      images: missing.length,
    };
  }

  async pull(): Promise<{ changed: number; images: number }> {
    this.opts.onStatus?.(messages().sync.fetchingData);
    await this.waitRemoteReady();
    const response = waitFor<Snapshot>(
      30_000,
      messages().errors.deviceNoResponse,
      (w) => (this.snapshotWaiter = w),
      () => (this.snapshotWaiter = null),
    );
    this.send({ type: 'snapshot-request' });
    const snapshot = await response;

    this.opts.onStatus?.(messages().sync.merging);
    const changed = await mergeSnapshot(snapshot);
    this.opts.onRemoteChanged?.(changed);

    const missing = await missingImageIds(snapshot.images.map((i) => i.id));
    let images = 0;
    if (missing.length > 0) {
      this.opts.onStatus?.(fill(messages().sync.receivingImages, { count: missing.length }));
      const done = waitFor<void>(
        90_000,
        messages().errors.imagesNotReceived,
        (w) => (this.imagesWaiter = w),
        () => (this.imagesWaiter = null),
      );
      this.send({ type: 'images-request', ids: missing });
      await done;
      images = missing.length;
    }

    return { changed, images };
  }

  dispose() {
    this.fail(new Error(messages().errors.disconnected));
    this.link.close();
  }
}
