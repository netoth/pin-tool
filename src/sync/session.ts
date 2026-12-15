import { db, mergeSnapshot, missingFileIds, missingImageIds, putFile, putImage } from '../db';
import type { FileMeta, ImageMeta, Snapshot } from '../types';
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
  private incomingImage: { meta: ImageMeta; chunks: ArrayBuffer[]; received: number } | null = null;
  private incomingFile: { meta: FileMeta; chunks: ArrayBuffer[]; received: number } | null = null;
  private ackWaiter: Waiter<{ images: string[]; files: string[] }> | null = null;
  private pushWaiter: Waiter<void> | null = null;
  private receivingPush = false;
  private remoteImages = 0;
  private remoteFiles = 0;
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
    const snapshot = await this.opts.snapshot?.();
    if (!snapshot) throw new Error(messages().errors.nothingToSend);
    return snapshot;
  }

  private send(message: unknown) {
    this.link.sendText(JSON.stringify(message));
  }

  private fail(err: Error) {
    this.ackWaiter?.reject(err);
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
      case 'snapshot': {
        const snapshot = message.data as Snapshot;
        this.receivingPush = true;
        const changed = await mergeSnapshot(snapshot);
        this.opts.onRemoteChanged?.(changed);
        const missingImages = await missingImageIds((snapshot.images ?? []).map((i) => i.id));
        const missingFiles = await missingFileIds((snapshot.files ?? []).map((f) => f.id));
        this.send({ type: 'snapshot-ack', missing: missingImages, missingFiles });
        break;
      }
      case 'snapshot-ack': {
        this.ackWaiter?.resolve({
          images: (message.missing as string[]) ?? [],
          files: (message.missingFiles as string[]) ?? [],
        });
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
        if (this.receivingPush) {
          this.receivingPush = false;
          this.opts.onRemoteImages?.(this.remoteImages + this.remoteFiles);
          this.remoteImages = 0;
          this.remoteFiles = 0;
          this.send({ type: 'push-complete' });
        }
        break;
      }
      case 'push-complete': {
        this.pushWaiter?.resolve();
        break;
      }
      case 'image-start': {
        this.incomingImage = { meta: message.meta as ImageMeta, chunks: [], received: 0 };
        break;
      }
      case 'image-end': {
        await this.finishImage(String(message.id));
        break;
      }
      case 'file-start': {
        this.incomingFile = { meta: message.meta as FileMeta, chunks: [], received: 0 };
        break;
      }
      case 'file-end': {
        await this.finishFile(String(message.id));
        break;
      }
      default:
        break;
    }
  }

  private onChunk(data: ArrayBuffer) {
    if (this.incomingImage) {
      this.incomingImage.chunks.push(data);
      this.incomingImage.received += data.byteLength;
      return;
    }
    if (this.incomingFile) {
      this.incomingFile.chunks.push(data);
      this.incomingFile.received += data.byteLength;
    }
  }

  private async finishImage(id: string) {
    const incoming = this.incomingImage;
    this.incomingImage = null;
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

  private async finishFile(id: string) {
    const incoming = this.incomingFile;
    this.incomingFile = null;
    if (!incoming || incoming.meta.id !== id) return;
    const blob = new Blob(incoming.chunks, { type: incoming.meta.mime || 'application/octet-stream' });
    await putFile(
      blob,
      {
        name: incoming.meta.name,
        mime: incoming.meta.mime,
        size: incoming.meta.size,
      },
      incoming.meta.id,
    );
    this.remoteFiles++;
    this.opts.onStatus?.(fill(messages().sync.fileReceived, { name: incoming.meta.name || messages().common.file }));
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

  private async sendFiles(ids: string[]) {
    for (const id of ids) {
      const rec = await db.files.get(id);
      const meta = await db.fileMeta.get(id);
      if (!rec || !meta) continue;
      this.send({ type: 'file-start', meta });
      const buffer = await rec.blob.arrayBuffer();
      const chunk = 48 * 1024;
      for (let offset = 0; offset < buffer.byteLength; offset += chunk) {
        await this.link.sendBinary(buffer.slice(offset, Math.min(offset + chunk, buffer.byteLength)));
      }
      this.send({ type: 'file-end', id });
    }
  }

  async push(): Promise<{ entities: number; images: number; files: number }> {
    const snapshot = await this.getSnapshot();
    this.opts.onStatus?.(messages().sync.sendingData);
    await this.waitRemoteReady();

    const ack = waitFor<{ images: string[]; files: string[] }>(
      30_000,
      messages().errors.deviceNoResponse,
      (w) => (this.ackWaiter = w),
      () => (this.ackWaiter = null),
    );
    this.send({ type: 'snapshot', data: snapshot });
    const missing = await ack;

    if (missing.images.length > 0) {
      this.opts.onStatus?.(fill(messages().sync.sendingImages, { count: missing.images.length }));
      await this.sendImages(missing.images);
    }
    if (missing.files.length > 0) {
      this.opts.onStatus?.(fill(messages().sync.sendingFiles, { count: missing.files.length }));
      await this.sendFiles(missing.files);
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
      images: missing.images.length,
      files: missing.files.length,
    };
  }

  dispose() {
    this.fail(new Error(messages().errors.disconnected));
    this.link.close();
  }
}
