import { useState } from 'react';
import { Copy, MoreHorizontal, Pencil, Pin, Share2, Trash2 } from 'lucide-react';
import type { Edge, NoteOrBoard, Pin as PinType, Win } from '../types';
import { firstImage, firstWords, formatWhen } from '../lib/format';
import { useImageUrl } from '../lib/images';
import { pluralize, useI18n } from '../i18n';
import { BoardPreview } from './BoardPreview';

interface NoteCardProps {
  note: NoteOrBoard;
  windows: Win[];
  pins: PinType[];
  edges: Edge[];
  onOpen: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onShare: () => void;
  onDelete: () => void;
}

function CoverImage({ imageId }: { imageId: string }) {
  const url = useImageUrl(imageId);
  return <div className="card-cover">{url ? <img src={url} alt="" draggable={false} /> : null}</div>;
}

export function NoteCard({ note, windows, pins, edges, onOpen, onEdit, onDuplicate, onShare, onDelete }: NoteCardProps) {
  const { m } = useI18n();
  const [menu, setMenu] = useState(false);

  const isBoard = note.kind === 'board';
  const noteBlocks = note.kind === 'note' ? note.blocks : [];
  const title = note.title.trim();
  const snippet = firstWords(noteBlocks, 14);
  const img = firstImage(noteBlocks);
  const files = noteBlocks.filter((b) => b.type === 'file').length;
  const label = title || snippet || m.common.untitled;

  return (
    <article
      className={`card ${menu ? 'is-menu-open' : ''}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
      }}
      tabIndex={0}
      role="button"
      aria-label={label}
    >
      {isBoard && (
        <div className="card-board-media">
          <BoardPreview windows={windows} pins={pins} edges={edges} />
        </div>
      )}

      <div className="card-body">
        <div className="card-title">
          {isBoard && <Pin size={14} className="card-kind-icon" />}
          <span>{label}</span>
        </div>
        {!isBoard && snippet && (
          <p className="card-snippet" title={title ? snippet : undefined}>
            {snippet}
          </p>
        )}
        <div className="card-meta">
          {isBoard ? (
            <span>
              {windows.filter((w) => !w.deletedAt).length}{' '}
              {pluralize(windows.filter((w) => !w.deletedAt).length, 'window')} ·{' '}
              {pins.filter((p) => !p.deletedAt).length} {pluralize(pins.filter((p) => !p.deletedAt).length, 'pin')}
            </span>
          ) : (
            <span>
              {formatWhen(note.updatedAt)}
              {files ? ` · ${files} ${m.common.file.toLowerCase()}` : ''}
            </span>
          )}
        </div>
      </div>

      {!isBoard && img && <CoverImage imageId={img} />}

      <button
        className="card-menu-trigger"
        aria-label={m.notes.actions}
        title={m.notes.actionsTitle}
        onClick={(e) => {
          e.stopPropagation();
          setMenu((v) => !v);
        }}
      >
        <MoreHorizontal size={17} />
      </button>

      {menu && (
        <div
          className="card-actions"
          onClick={(e) => {
            e.stopPropagation();
            setMenu(false);
          }}
        >
          <button
            className="icon-btn"
            title={m.common.edit}
            aria-label={m.common.edit}
            onClick={(e) => {
              e.stopPropagation();
              setMenu(false);
              onEdit();
            }}
          >
            <Pencil size={18} strokeWidth={1.7} />
          </button>
          <button
            className="icon-btn"
            title={m.common.duplicate}
            aria-label={m.common.duplicate}
            onClick={(e) => {
              e.stopPropagation();
              setMenu(false);
              onDuplicate();
            }}
          >
            <Copy size={18} strokeWidth={1.7} />
          </button>
          <button
            className="icon-btn"
            title={m.common.share}
            aria-label={m.common.share}
            onClick={(e) => {
              e.stopPropagation();
              setMenu(false);
              onShare();
            }}
          >
            <Share2 size={18} strokeWidth={1.7} />
          </button>
          <button
            className="icon-btn is-danger"
            title={m.common.delete}
            aria-label={m.common.delete}
            onClick={(e) => {
              e.stopPropagation();
              setMenu(false);
              onDelete();
            }}
          >
            <Trash2 size={18} strokeWidth={1.7} />
          </button>
        </div>
      )}
    </article>
  );
}
