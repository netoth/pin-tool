import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Link2, NotebookPen, Pin, Plus } from 'lucide-react';
import { db, createNote, deleteNoteCascade, duplicateNote } from '../db';
import { plural } from '../lib/format';
import { useLive } from '../lib/useLive';
import type { NoteOrBoard } from '../types';
import { NoteCard } from '../components/NoteCard';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SyncDialog } from '../components/SyncDialog';
import { ShareDialog } from '../components/ShareDialog';
import { toast } from '../lib/toast';

type Filter = 'all' | 'note' | 'board';

export function NotesPage() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const [creating, setCreating] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [deleting, setDeleting] = useState<NoteOrBoard | null>(null);
  const [sharing, setSharing] = useState<NoteOrBoard | null>(null);

  const notes = useLive(() => db.notes.filter((n) => !n.deletedAt).toArray(), [], [] as NoteOrBoard[]);
  const windows = useLive(() => db.windows.filter((w) => !w.deletedAt).toArray(), [], []);
  const pins = useLive(() => db.pins.filter((p) => !p.deletedAt).toArray(), [], []);
  const edges = useLive(() => db.edges.filter((e) => !e.deletedAt).toArray(), [], []);

  const list = useMemo(() => {
    const sorted = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
    if (filter === 'all') return sorted;
    return sorted.filter((n) => n.kind === filter);
  }, [notes, filter]);

  const open = (note: NoteOrBoard) => {
    navigate(note.kind === 'note' ? `/note/${note.id}` : `/board/${note.id}`);
  };

  const create = async (kind: 'note' | 'board') => {
    const note = await createNote(kind);
    setCreating(false);
    open(note);
  };

  const duplicate = async (note: NoteOrBoard) => {
    const copy = await duplicateNote(note.id);
    if (copy) toast('Заметка продублирована');
  };

  const remove = async () => {
    if (!deleting) return;
    await deleteNoteCascade(deleting.id);
    setDeleting(null);
    toast('Удалено');
  };

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <Pin size={19} strokeWidth={1.8} />
          <span>pin tool</span>
        </div>
        <div className="topbar-actions">
          <button className="icon-btn" title="Связка устройств" aria-label="Связка устройств" onClick={() => setSyncOpen(true)}>
            <Link2 size={19} strokeWidth={1.7} />
          </button>
          <button className="icon-btn icon-btn-accent" title="Создать" aria-label="Создать" onClick={() => setCreating(true)}>
            <Plus size={21} strokeWidth={1.8} />
          </button>
        </div>
      </header>

      <div className="content">
        <div className="list-head">
          <div>
            <h1>Заметки</h1>
            <p className="muted small">
              {notes.length === 0 ? 'Пока пусто' : `${notes.length} ${plural(notes.length, 'запись', 'записи', 'записей')}`}
            </p>
          </div>
          <div className="segmented" role="tablist" aria-label="Фильтр">
            <button className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>
              Все
            </button>
            <button className={filter === 'note' ? 'is-active' : ''} onClick={() => setFilter('note')}>
              Заметки
            </button>
            <button className={filter === 'board' ? 'is-active' : ''} onClick={() => setFilter('board')}>
              Пины
            </button>
          </div>
        </div>

        {list.length === 0 ? (
          <div className="empty">
            <div className="empty-icon">
              <Pin size={26} strokeWidth={1.4} />
            </div>
            <h2>{filter === 'board' ? 'Досок пока нет' : filter === 'note' ? 'Заметок пока нет' : 'Здесь пока пусто'}</h2>
            <p className="muted">Создайте заметку или доску с пинами.</p>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> Создать
            </button>
          </div>
        ) : (
          <div className="card-grid">
            {list.map((note) => {
              const boardWindows = note.kind === 'board' ? windows.filter((w) => w.boardId === note.id) : [];
              const boardPins = note.kind === 'board' ? pins.filter((p) => p.boardId === note.id) : [];
              const boardEdges = note.kind === 'board' ? edges.filter((e) => e.boardId === note.id) : [];
              return (
                <NoteCard
                  key={note.id}
                  note={note}
                  windows={boardWindows}
                  pins={boardPins}
                  edges={boardEdges}
                  onOpen={() => open(note)}
                  onEdit={() => open(note)}
                  onDuplicate={() => duplicate(note)}
                  onShare={() => setSharing(note)}
                  onDelete={() => setDeleting(note)}
                />
              );
            })}
          </div>
        )}
      </div>

      <button className="fab" onClick={() => setCreating(true)} aria-label="Создать заметку" title="Создать">
        <Plus size={24} strokeWidth={1.8} />
      </button>

      <Modal open={creating} title="Создать" onClose={() => setCreating(false)}>
        <div className="create-options">
          <button className="create-option" onClick={() => create('note')}>
            <span className="create-option-icon">
              <NotebookPen size={22} strokeWidth={1.6} />
            </span>
            <span>
              <strong>Заметка</strong>
              <span className="muted small">Текст и изображения</span>
            </span>
          </button>
          <button className="create-option" onClick={() => create('board')}>
            <span className="create-option-icon">
              <Pin size={22} strokeWidth={1.6} />
            </span>
            <span>
              <strong>Пины</strong>
              <span className="muted small">Холст с окнами и связями</span>
            </span>
          </button>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Удалить заметку?"
        message={deleting ? `«${deleting.title || 'Без названия'}» будет удалена. Это действие нельзя отменить.` : ''}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />

      <SyncDialog open={syncOpen} onClose={() => setSyncOpen(false)} />
      <ShareDialog open={Boolean(sharing)} note={sharing} onClose={() => setSharing(null)} />
    </div>
  );
}
