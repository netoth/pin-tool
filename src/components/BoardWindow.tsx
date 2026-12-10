import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, ImagePlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { Block, Win } from '../types';
import { firstWords } from '../lib/format';
import { importImage } from '../lib/images';
import { toast } from '../lib/toast';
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
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [importing, setImporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const title = win.title.trim();
  const collapsedLabel = title || firstWords(win.blocks, 6) || 'Окно';
  const hasContent =
    win.blocks.some((b) => b.type === 'image') || win.blocks.some((b) => b.type === 'text' && b.text.trim());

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
        toast(`Не удалось добавить «${file.name}»`, 'error');
      }
    }
    if (added.length) onPatch({ blocks: [...win.blocks, ...added] });
    setImporting(false);
    if (fileRef.current) fileRef.current.value = '';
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
              title={win.collapsed ? 'Развернуть' : 'Свернуть'}
              aria-label={win.collapsed ? 'Развернуть' : 'Свернуть'}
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
              title="Меню окна"
              aria-label="Меню окна"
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
        aria-label="Потянуть связь"
        title="Потянуть связь к другому окну или пину"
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
            title="Редактировать"
            aria-label="Редактировать"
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
            title="Дублировать"
            aria-label="Дублировать"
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
            title="Удалить"
            aria-label="Удалить"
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
          {hasContent ? <BlockView blocks={win.blocks} /> : <p className="muted small">Пустое окно</p>}
        </div>
      )}

      {!win.collapsed && editing && (
        <div className="win-body win-edit" onPointerDown={(e) => e.stopPropagation()}>
          <input
            className="win-title-input"
            value={win.title}
            onChange={(e) => onPatch({ title: e.target.value })}
            placeholder="Заголовок окна"
            aria-label="Заголовок окна"
          />
          <BlockEditor
            blocks={win.blocks}
            onChange={(blocks) => onPatch({ blocks })}
            placeholder="Текст…"
            autoFocus
          />
          <div className="win-edit-tools">
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={importing}>
              <ImagePlus size={14} /> {importing ? '…' : 'Изображение'}
            </button>
            <button className="btn btn-sm btn-primary" onClick={onDone}>
              Готово
            </button>
          </div>
        </div>
      )}

      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => addImages(e.target.files)} />
    </div>
  );
}
