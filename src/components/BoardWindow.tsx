import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, ImagePlus, MoreHorizontal, Paperclip, Pencil, Trash2 } from 'lucide-react';
import type { Block, Win } from '../types';
import { firstWords } from '../lib/format';
import { importImage } from '../lib/images';
import { importFile } from '../lib/files';
import { toast } from '../lib/toast';
import { fill, useI18n } from '../i18n';
import { BlockEditor, BlockView } from './Blocks';
import { newId } from '../db';

interface BoardWindowProps {
  win: Win;
  selected: boolean;
  editing: boolean;
  highlighted: boolean;
  onRaise: () => void;
  onBarDown: (e: React.PointerEvent, win: Win) => void;
  onDotDown: (e: React.PointerEvent, win: Win) => void;
  onTouch: () => void;
  onSelect: () => void;
  onEdit: () => void;
  onDone: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onPatch: (patch: Partial<Pick<Win, 'title' | 'blocks' | 'collapsed'>>) => void;
  onToggleCollapse: () => void;
}

export function BoardWindow({
  win,
  selected,
  editing,
  highlighted,
  onRaise,
  onBarDown,
  onDotDown,
  onTouch,
  onSelect,
  onEdit,
  onDone,
  onDuplicate,
  onDelete,
  onPatch,
  onToggleCollapse,
}: BoardWindowProps) {
  const { m } = useI18n();
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [importing, setImporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const title = win.title.trim();
  const collapsedLabel = title || firstWords(win.blocks, 6) || m.window.defaultTitle;
  const hasContent = win.blocks.some((b) =>
    b.type === 'image' || b.type === 'file' || (b.type === 'text' && b.text.trim()),
  );

  useEffect(() => {
    if (!selected && menuOpen) setMenuOpen(false);
  }, [selected, menuOpen]);

  const addImages = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setImporting(true);
    const added: Block[] = [];
    for (const file of Array.from(files)) {
      try {
        const meta = await importImage(file);
        added.push({ id: newId(), type: 'image', imageId: meta.id });
      } catch {
        toast(fill(m.window.addImageError, { name: file.name }), 'error');
      }
    }
    if (added.length) onPatch({ blocks: [...win.blocks, ...added] });
    setImporting(false);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const addFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setImporting(true);
    const added: Block[] = [];
    for (const file of Array.from(files)) {
      try {
        const meta = await importFile(file);
        added.push({ id: newId(), type: 'file', fileId: meta.id, name: meta.name, mime: meta.mime, size: meta.size });
      } catch (err) {
        const message = err instanceof Error ? err.message : fill(m.window.addFileError, { name: file.name });
        toast(message || fill(m.window.addFileError, { name: file.name }), 'error');
      }
    }
    if (added.length) onPatch({ blocks: [...win.blocks, ...added] });
    setImporting(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div
      className={`win ${win.collapsed ? 'is-collapsed' : ''} ${selected ? 'is-selected' : ''} ${
        editing ? 'is-editing' : ''
      } ${highlighted ? 'is-fresh' : ''}`}
      style={{ left: win.x, top: win.y, width: win.width }}
      data-node={`w:${win.id}`}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerDownCapture={(e) => {
        onRaise();
        if (highlighted) onTouch();
        if (menuOpen) {
          const target = e.target as Element | null;
          const insideMenu = menuRef.current?.contains(e.target as Node);
          const onTrigger = target?.closest?.('.win-menu-trigger');
          if (!insideMenu && !onTrigger) setMenuOpen(false);
        }
      }}
    >
      <div
        className="win-bar"
        onPointerDown={(e) => onBarDown(e, win)}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest('button')) return;
          onToggleCollapse();
        }}
      >
        {selected && (
          <>
            <button
              className="win-collapse"
              title={win.collapsed ? m.window.expand : m.window.collapse}
              aria-label={win.collapsed ? m.window.expand : m.window.collapse}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse();
              }}
            >
              {win.collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </button>
            <button
              className="win-menu-trigger"
              title={m.window.menu}
              aria-label={m.window.menu}
              aria-expanded={menuOpen}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((v) => !v);
              }}
            >
              <MoreHorizontal size={14} />
            </button>
          </>
        )}
        {win.collapsed && <span className="win-collapsed-label">{collapsedLabel}</span>}
      </div>

      <button
        className="win-dot"
        aria-label={m.window.pullConnection}
        title={m.window.pullConnectionTitle}
        onPointerDown={(e) => {
          e.stopPropagation();
          onDotDown(e, win);
        }}
      >
        <span />
      </button>

      {selected && menuOpen && (
        <div className="win-menu" ref={menuRef} onPointerDown={(e) => e.stopPropagation()}>
          <button
            className="icon-btn"
            title={m.common.edit}
            aria-label={m.common.edit}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
              onEdit();
            }}
          >
            <Pencil size={17} strokeWidth={1.7} />
          </button>
          <button
            className="icon-btn"
            title={m.common.duplicate}
            aria-label={m.common.duplicate}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
              onDuplicate();
            }}
          >
            <Copy size={17} strokeWidth={1.7} />
          </button>
          <button
            className="icon-btn is-danger"
            title={m.common.delete}
            aria-label={m.common.delete}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
              onDelete();
            }}
          >
            <Trash2 size={17} strokeWidth={1.7} />
          </button>
        </div>
      )}

      {!win.collapsed && !editing && (
        <div
          className="win-body"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
        >
          {title && <h3 className="win-title">{title}</h3>}
          {hasContent ? <BlockView blocks={win.blocks} /> : <p className="muted small">{m.window.empty}</p>}
        </div>
      )}

      {!win.collapsed && editing && (
        <div className="win-body win-edit" onPointerDown={(e) => e.stopPropagation()}>
          <input
            className="win-title-input"
            value={win.title}
            onChange={(e) => onPatch({ title: e.target.value })}
            placeholder={m.window.titlePlaceholder}
            aria-label={m.window.titlePlaceholder}
          />
          <BlockEditor
            blocks={win.blocks}
            onChange={(blocks) => onPatch({ blocks })}
            placeholder={m.window.textPlaceholder}
            autoFocus
          />
          <div className="win-edit-tools">
            <button className="btn btn-sm" onClick={() => imageInputRef.current?.click()} disabled={importing}>
              <ImagePlus size={14} /> {importing ? '…' : m.common.image}
            </button>
            <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              <Paperclip size={14} /> {importing ? '…' : m.common.file}
            </button>
            <button className="btn btn-sm btn-primary" onClick={onDone}>
              {m.window.done}
            </button>
          </div>
        </div>
      )}

      <input ref={imageInputRef} type="file" accept="image/*" multiple hidden onChange={(e) => addImages(e.target.files)} />
      <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} />
    </div>
  );
}
