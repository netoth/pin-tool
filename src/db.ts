import Dexie, { type Table } from 'dexie';
import type {
  Block,
  Board,
  Edge,
  Endpoint,
  FileMeta,
  FileRec,
  ID,
  ImageMeta,
  ImageRec,
  KV,
  Meta,
  Note,
  NoteOrBoard,
  PairedDevice,
  Pin,
  Snapshot,
  Win,
} from './types';
import { messages } from './i18n';

export const GRID = 24;
export const DEFAULT_WINDOW_WIDTH = 288;

class PinDB extends Dexie {
  notes!: Table<NoteOrBoard, string>;
  windows!: Table<Win, string>;
  pins!: Table<Pin, string>;
  edges!: Table<Edge, string>;
  images!: Table<ImageRec, string>;
  imageMeta!: Table<ImageMeta, string>;
  files!: Table<FileRec, string>;
  fileMeta!: Table<FileMeta, string>;
  meta!: Table<KV, string>;
  pairedDevices!: Table<PairedDevice, string>;

  constructor() {
    super('pintool');
    this.version(1).stores({
      notes: 'id, kind, updatedAt, deletedAt',
      windows: 'id, boardId, deletedAt',
      pins: 'id, boardId, deletedAt',
      edges: 'id, boardId, deletedAt',
      images: 'id',
      imageMeta: 'id',
      meta: 'key',
      peers: 'id',
    });
    // Full device sync is gone: drop its peer history and keep an address book
    // of devices that were explicitly paired for one-click sharing.
    this.version(2).stores({
      peers: null,
      pairedDevices: 'id, name, pairedAt, lastSeenAt',
    });
    // Version 2 shipped without nulling the old table, so drop it explicitly
    // for databases created by early builds of the pairing update.
    this.version(3).stores({
      peers: null,
    });
    // File attachments (separate from photos).
    this.version(4).stores({
      peers: null,
      files: 'id',
      fileMeta: 'id',
    });
  }
}

export const db = new PinDB();

/* ------------------------------------------------------------------ */
/* device identity                                                     */
/* ------------------------------------------------------------------ */

let DEVICE_ID = 'local';
let DEVICE_NAME = messages().common.device;

export function deviceId(): string {
  return DEVICE_ID;
}

export function deviceName(): string {
  return DEVICE_NAME;
}

function guessDeviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : messages().common.browser;
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : messages().common.deviceLower;
  return `${browser} · ${os}`;
}

export async function initDevice(): Promise<void> {
  let id = await db.meta.get('deviceId');
  if (!id) {
    id = { key: 'deviceId', value: crypto.randomUUID() };
    await db.meta.put(id);
  }
  DEVICE_ID = id.value;

  let name = await db.meta.get('deviceName');
  if (!name) {
    name = { key: 'deviceName', value: guessDeviceName() };
    await db.meta.put(name);
  }
  DEVICE_NAME = name.value;

  if (!(await db.meta.get('stun'))) {
    await db.meta.put({ key: 'stun', value: '1' });
  }
}

export async function setDeviceName(name: string): Promise<void> {
  DEVICE_NAME = name.trim() || guessDeviceName();
  await db.meta.put({ key: 'deviceName', value: DEVICE_NAME });
}

export async function getStunEnabled(): Promise<boolean> {
  const row = await db.meta.get('stun');
  return row ? row.value === '1' : true;
}

export async function setStunEnabled(on: boolean): Promise<void> {
  await db.meta.put({ key: 'stun', value: on ? '1' : '0' });
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

export function newId(): string {
  return crypto.randomUUID();
}

function freshMeta(): Pick<Meta, 'createdAt' | 'updatedAt' | 'updatedBy' | 'rev'> {
  const now = Date.now();
  return { createdAt: now, updatedAt: now, updatedBy: DEVICE_ID, rev: 1 };
}

export function patchMeta(meta: Meta): Pick<Meta, 'updatedAt' | 'updatedBy' | 'rev'> {
  return { updatedAt: Date.now(), updatedBy: DEVICE_ID, rev: meta.rev + 1 };
}

export function cloneBlocks(blocks: Note['blocks']): Note['blocks'] {
  return blocks.map((b) => {
    if (b.type === 'text') return { id: newId(), type: 'text', text: b.text };
    if (b.type === 'image') return { id: newId(), type: 'image', imageId: b.imageId };
    return { id: newId(), type: 'file', fileId: b.fileId, name: b.name, mime: b.mime, size: b.size };
  });
}

export function endpointKey(e: Endpoint): string {
  return `${e.kind === 'window' ? 'w' : 'p'}:${e.id}`;
}

export function canonicalPair(a: Endpoint, b: Endpoint): [string, string] {
  const ka = endpointKey(a);
  const kb = endpointKey(b);
  return ka <= kb ? [ka, kb] : [kb, ka];
}

export function nodeKey(kind: Endpoint['kind'], id: string): string {
  return `${kind === 'window' ? 'w' : 'p'}:${id}`;
}

/* ------------------------------------------------------------------ */
/* notes & boards                                                      */
/* ------------------------------------------------------------------ */

export async function createNote(kind: 'note' | 'board'): Promise<NoteOrBoard> {
  const base: Meta = { id: newId(), ...freshMeta() };
  if (kind === 'note') {
    const note: Note = {
      ...base,
      kind: 'note',
      title: '',
      blocks: [{ id: newId(), type: 'text', text: '' }],
    };
    await db.notes.put(note);
    return note;
  }
  const board: Board = { ...base, kind: 'board', title: '' };
  await db.notes.put(board);
  return board;
}

/** A title makes a note meaningful even when its text block is still blank. */
export function isNoteEmpty(title: string, blocks: Block[]): boolean {
  if (title.trim()) return false;
  return blocks.every((block) => (block.type === 'text' ? !block.text.trim() : false));
}

/** A board is empty until it has a title or at least one object on it. */
export function isBoardEmpty(title: string, windows: Win[], pins: Pin[]): boolean {
  if (title.trim()) return false;
  return !windows.some((w) => !w.deletedAt) && !pins.some((p) => !p.deletedAt);
}

/** Soft-deletes everything belonging to a note. Must run inside a transaction
 *  that includes notes, windows, pins and edges. */
async function markNoteDeletedTx(note: NoteOrBoard, now: number): Promise<void> {
  await db.notes.put({ ...note, deletedAt: now, ...patchMeta(note) });
  const windows = await db.windows.where('boardId').equals(note.id).toArray();
  for (const w of windows) {
    if (!w.deletedAt) await db.windows.put({ ...w, deletedAt: now, ...patchMeta(w) });
  }
  const pins = await db.pins.where('boardId').equals(note.id).toArray();
  for (const p of pins) {
    if (!p.deletedAt) await db.pins.put({ ...p, deletedAt: now, ...patchMeta(p) });
  }
  const edges = await db.edges.where('boardId').equals(note.id).toArray();
  for (const e of edges) {
    if (!e.deletedAt) await db.edges.put({ ...e, deletedAt: now, ...patchMeta(e) });
  }
}

/** Removes notes/boards that were created but never given a title or content.
 *  Called once on startup to clean up drafts left by a closed app. */
export async function pruneEmptyNotes(): Promise<void> {
  const live = await db.notes.filter((n) => !n.deletedAt).toArray();
  if (!live.length) return;
  const [windows, pins] = await Promise.all([
    db.windows.filter((w) => !w.deletedAt).toArray(),
    db.pins.filter((p) => !p.deletedAt).toArray(),
  ]);
  await db.transaction('rw', db.notes, db.windows, db.pins, db.edges, async () => {
    for (const note of live) {
      const current = await db.notes.get(note.id);
      if (!current || current.deletedAt) continue;
      const empty =
        current.kind === 'note'
          ? isNoteEmpty(current.title, current.blocks)
          : isBoardEmpty(
              current.title,
              windows.filter((w) => w.boardId === current.id),
              pins.filter((p) => p.boardId === current.id),
            );
      if (empty) await markNoteDeletedTx(current, Date.now());
    }
  });
}

export async function updateNote(
  id: ID,
  patch: Partial<Pick<Note, 'title' | 'blocks'>> & { title?: string },
): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const note = await db.notes.get(id);
    if (!note || note.deletedAt) return;
    await db.notes.put({ ...note, ...patch, ...patchMeta(note) } as NoteOrBoard);
  });
}

export async function updateBoardTitle(id: ID, title: string): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const board = await db.notes.get(id);
    if (!board || board.deletedAt) return;
    await db.notes.put({ ...board, title, ...patchMeta(board) });
  });
}

export async function deleteNoteCascade(id: ID): Promise<void> {
  await db.transaction('rw', db.notes, db.windows, db.pins, db.edges, async () => {
    const note = await db.notes.get(id);
    if (!note || note.deletedAt) return;
    await markNoteDeletedTx(note, Date.now());
  });
}

export async function duplicateNote(id: ID): Promise<NoteOrBoard | null> {
  return db.transaction('rw', db.notes, db.windows, db.pins, db.edges, async () => {
    const src = await db.notes.get(id);
    if (!src || src.deletedAt) return null;
    const base: Meta = { id: newId(), ...freshMeta() };
    const now = Date.now();

    if (src.kind === 'note') {
      const copy: Note = { ...src, ...base, blocks: cloneBlocks(src.blocks), createdAt: now };
      await db.notes.put(copy);
      return copy;
    }

    const boardId = base.id;
    const copy: Board = { ...src, ...base, createdAt: now };
    await db.notes.put(copy);

    const windows = await db.windows.where('boardId').equals(id).toArray();
    const idMap = new Map<string, string>();
    for (const w of windows) {
      if (w.deletedAt) continue;
      const nid = newId();
      idMap.set(w.id, nid);
      const nw: Win = {
        ...w,
        ...freshMeta(),
        id: nid,
        boardId,
        blocks: cloneBlocks(w.blocks),
        createdAt: now,
      };
      await db.windows.put(nw);
    }

    const pins = await db.pins.where('boardId').equals(id).toArray();
    for (const p of pins) {
      if (p.deletedAt) continue;
      const np: Pin = { ...p, ...freshMeta(), id: newId(), boardId, createdAt: now };
      await db.pins.put(np);
    }

    const edges = await db.edges.where('boardId').equals(id).toArray();
    for (const e of edges) {
      if (e.deletedAt) continue;
      if (e.a.kind !== 'window' || e.b.kind !== 'window') continue;
      const na = idMap.get(e.a.id);
      const nb = idMap.get(e.b.id);
      if (!na || !nb) continue;
      const ne: Edge = {
        ...e,
        ...freshMeta(),
        id: newId(),
        boardId,
        a: { kind: 'window', id: na },
        b: { kind: 'window', id: nb },
        createdAt: now,
      };
      await db.edges.put(ne);
    }
    return copy;
  });
}

/* ------------------------------------------------------------------ */
/* windows                                                             */
/* ------------------------------------------------------------------ */

export async function createWindow(boardId: ID, x: number, y: number): Promise<Win> {
  const win: Win = {
    id: newId(),
    ...freshMeta(),
    boardId,
    x: Math.round(x / GRID) * GRID,
    y: Math.round(y / GRID) * GRID,
    width: DEFAULT_WINDOW_WIDTH,
    collapsed: false,
    title: '',
    blocks: [{ id: newId(), type: 'text', text: '' }],
  };
  await db.windows.put(win);
  return win;
}

export async function saveWindow(win: Win): Promise<void> {
  await db.windows.put({ ...win, ...patchMeta(win) });
}

export async function saveWindowPosition(win: Win, x: number, y: number): Promise<void> {
  await db.windows.put({ ...win, x, y, ...patchMeta(win) });
}

export async function updateWindowContent(
  id: ID,
  patch: Partial<Pick<Win, 'title' | 'blocks' | 'collapsed'>>,
): Promise<void> {
  await db.transaction('rw', db.windows, async () => {
    const win = await db.windows.get(id);
    if (!win || win.deletedAt) return;
    await db.windows.put({ ...win, ...patch, ...patchMeta(win) });
  });
}

export async function deleteWindowCascade(boardId: ID, id: ID): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.windows, db.edges, async () => {
    const win = await db.windows.get(id);
    if (!win || win.deletedAt) return;
    await db.windows.put({ ...win, deletedAt: now, ...patchMeta(win) });
    const edges = await db.edges.where('boardId').equals(boardId).toArray();
    for (const e of edges) {
      if (e.deletedAt) continue;
      if ((e.a.kind === 'window' && e.a.id === id) || (e.b.kind === 'window' && e.b.id === id)) {
        await db.edges.put({ ...e, deletedAt: now, ...patchMeta(e) });
      }
    }
  });
}

export async function duplicateWindow(boardId: ID, id: ID): Promise<Win | null> {
  return db.transaction('rw', db.windows, async () => {
    const src = await db.windows.get(id);
    if (!src || src.deletedAt) return null;
    const copy: Win = {
      ...src,
      ...freshMeta(),
      id: newId(),
      boardId,
      x: src.x + GRID * 2,
      y: src.y + GRID * 2,
      blocks: cloneBlocks(src.blocks),
      createdAt: Date.now(),
    };
    await db.windows.put(copy);
    return copy;
  });
}

/* ------------------------------------------------------------------ */
/* pins & edges                                                        */
/* ------------------------------------------------------------------ */

export async function savePinPosition(pin: Pin, gx: number, gy: number): Promise<void> {
  await db.transaction('rw', db.pins, async () => {
    const current = await db.pins.get(pin.id);
    if (!current || current.deletedAt) return;
    await db.pins.put({ ...current, gx, gy, ...patchMeta(current) });
  });
}

export async function createPin(boardId: ID, gx: number, gy: number): Promise<Pin | null> {
  return db.transaction('rw', db.pins, async () => {
    const existing = await db.pins.where({ boardId }).toArray();
    if (existing.some((p) => !p.deletedAt && p.gx === gx && p.gy === gy)) return null;
    const pin: Pin = { id: newId(), ...freshMeta(), boardId, gx, gy };
    await db.pins.put(pin);
    return pin;
  });
}

export async function deletePinCascade(boardId: ID, id: ID): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.pins, db.edges, async () => {
    const pin = await db.pins.get(id);
    if (!pin || pin.deletedAt) return;
    await db.pins.put({ ...pin, deletedAt: now, ...patchMeta(pin) });
    const edges = await db.edges.where('boardId').equals(boardId).toArray();
    for (const e of edges) {
      if (e.deletedAt) continue;
      if ((e.a.kind === 'pin' && e.a.id === id) || (e.b.kind === 'pin' && e.b.id === id)) {
        await db.edges.put({ ...e, deletedAt: now, ...patchMeta(e) });
      }
    }
  });
}

export async function toggleEdge(boardId: ID, a: Endpoint, b: Endpoint): Promise<'added' | 'removed' | 'ignored'> {
  if (a.kind === b.kind && a.id === b.id) return 'ignored';
  const [ka, kb] = canonicalPair(a, b);
  if (ka === kb) return 'ignored';
  return db.transaction('rw', db.edges, async () => {
    const edges = await db.edges.where('boardId').equals(boardId).toArray();
    const found = edges.find(
      (e) => !e.deletedAt && canonicalPair(e.a, e.b)[0] === ka && canonicalPair(e.a, e.b)[1] === kb,
    );
    if (found) {
      await db.edges.put({ ...found, deletedAt: Date.now(), ...patchMeta(found) });
      return 'removed';
    }
    const edge: Edge = { id: newId(), ...freshMeta(), boardId, a, b };
    await db.edges.put(edge);
    return 'added';
  });
}

export async function deleteEdge(id: ID): Promise<void> {
  await db.transaction('rw', db.edges, async () => {
    const edge = await db.edges.get(id);
    if (!edge || edge.deletedAt) return;
    await db.edges.put({ ...edge, deletedAt: Date.now(), ...patchMeta(edge) });
  });
}

/* ------------------------------------------------------------------ */
/* snapshot / merge (sharing)                                          */
/* ------------------------------------------------------------------ */

export async function buildSnapshotForNote(noteId: ID): Promise<Snapshot | null> {
  const note = await db.notes.get(noteId);
  if (!note || note.deletedAt) return null;

  let windows: Win[] = [];
  let pins: Pin[] = [];
  let edges: Edge[] = [];
  if (note.kind === 'board') {
    const [allWins, allPins, allEdges] = await Promise.all([
      db.windows.where('boardId').equals(noteId).toArray(),
      db.pins.where('boardId').equals(noteId).toArray(),
      db.edges.where('boardId').equals(noteId).toArray(),
    ]);
    windows = allWins.filter((x) => !x.deletedAt);
    pins = allPins.filter((x) => !x.deletedAt);
    edges = allEdges.filter((x) => !x.deletedAt);
  }

  const imageIds = new Set<string>();
  const fileIds = new Set<string>();
  const collect = (blocks: { type: string; imageId?: string; fileId?: string }[]) => {
    for (const block of blocks) {
      if (block.type === 'image' && block.imageId) imageIds.add(block.imageId);
      if (block.type === 'file' && block.fileId) fileIds.add(block.fileId);
    }
  };
  if (note.kind === 'note') collect(note.blocks);
  for (const win of windows) collect(win.blocks);

  const images: ImageMeta[] = [];
  for (const imageId of imageIds) {
    const meta = await db.imageMeta.get(imageId);
    if (meta) images.push(meta);
  }

  const files: FileMeta[] = [];
  for (const fileId of fileIds) {
    const meta = await db.fileMeta.get(fileId);
    if (meta) files.push(meta);
  }

  return { v: 1, notes: [note], windows, pins, edges, images, files };
}

function isNewer(remote: Meta, local: Meta | undefined): boolean {
  if (!local) return true;
  if (remote.updatedAt !== local.updatedAt) return remote.updatedAt > local.updatedAt;
  return remote.updatedBy > local.updatedBy;
}

async function mergeTable<T extends Meta>(table: Table<T, string>, incoming: T[]): Promise<number> {
  let changed = 0;
  for (const remote of incoming) {
    const local = await table.get(remote.id);
    if (isNewer(remote, local)) {
      await table.put(remote);
      changed++;
    }
  }
  return changed;
}

export async function mergeSnapshot(snapshot: Snapshot): Promise<number> {
  let changed = 0;
  await db.transaction('rw', [db.notes, db.windows, db.pins, db.edges, db.imageMeta, db.fileMeta], async () => {
    changed += await mergeTable(db.notes, snapshot.notes);
    changed += await mergeTable(db.windows, snapshot.windows);
    changed += await mergeTable(db.pins, snapshot.pins);
    changed += await mergeTable(db.edges, snapshot.edges);
    for (const meta of snapshot.images ?? []) {
      if (!(await db.imageMeta.get(meta.id))) {
        await db.imageMeta.put(meta);
        changed++;
      }
    }
    for (const meta of snapshot.files ?? []) {
      if (!(await db.fileMeta.get(meta.id))) {
        await db.fileMeta.put(meta);
        changed++;
      }
    }
  });
  return changed;
}

export async function missingImageIds(ids: string[]): Promise<string[]> {
  const missing: string[] = [];
  for (const id of ids) {
    if (!(await db.images.get(id))) missing.push(id);
  }
  return missing;
}

export async function missingFileIds(ids: string[]): Promise<string[]> {
  const missing: string[] = [];
  for (const id of ids) {
    if (!(await db.files.get(id))) missing.push(id);
  }
  return missing;
}

export async function putImage(blob: Blob, meta: Omit<ImageMeta, 'id'>, id: string): Promise<void> {
  await db.transaction('rw', db.images, db.imageMeta, async () => {
    await db.images.put({ ...meta, id, blob });
    await db.imageMeta.put({ ...meta, id });
  });
}

export async function putFile(blob: Blob, meta: Omit<FileMeta, 'id'>, id: string): Promise<void> {
  await db.transaction('rw', db.files, db.fileMeta, async () => {
    await db.files.put({ ...meta, id, blob });
    await db.fileMeta.put({ ...meta, id });
  });
}

