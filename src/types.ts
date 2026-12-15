export type ID = string;

export interface Meta {
  id: ID;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  rev: number;
  deletedAt?: number;
}

export type Block =
  | { id: ID; type: 'text'; text: string }
  | { id: ID; type: 'image'; imageId: ID }
  | { id: ID; type: 'file'; fileId: ID; name: string; mime: string; size: number };

export interface Note extends Meta {
  kind: 'note';
  title: string;
  blocks: Block[];
}

export interface Board extends Meta {
  kind: 'board';
  title: string;
}

export type NoteOrBoard = Note | Board;

export interface Win extends Meta {
  boardId: ID;
  x: number;
  y: number;
  width: number;
  collapsed: boolean;
  title: string;
  blocks: Block[];
}

export interface Pin extends Meta {
  boardId: ID;
  gx: number;
  gy: number;
}

export type NodeKind = 'window' | 'pin';

export interface Endpoint {
  kind: NodeKind;
  id: ID;
}

export interface Edge extends Meta {
  boardId: ID;
  a: Endpoint;
  b: Endpoint;
}

export interface ImageMeta {
  id: ID;
  mime: string;
  width: number;
  height: number;
  size: number;
}

export interface ImageRec extends ImageMeta {
  blob: Blob;
}

export interface FileMeta {
  id: ID;
  name: string;
  mime: string;
  size: number;
}

export interface FileRec extends FileMeta {
  blob: Blob;
}

export interface PairedDevice {
  id: ID;
  name: string;
  roomId: string;
  secret: string;
  pairedAt: number;
  lastSeenAt?: number;
  lastShareAt?: number;
  autoAccept?: boolean;
}

export interface KV {
  key: string;
  value: string;
}

export interface Snapshot {
  v: 1;
  notes: NoteOrBoard[];
  windows: Win[];
  pins: Pin[];
  edges: Edge[];
  images: ImageMeta[];
  files?: FileMeta[];
}
