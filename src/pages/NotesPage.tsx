import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Inbox, Languages, MonitorSmartphone, NotebookPen, Pin, Plus, SunMoon } from 'lucide-react';
import { db, createNote, deleteNoteCascade, duplicateNote, isBoardEmpty, isNoteEmpty } from '../db';
import { pluralize, useI18n, fill } from '../i18n';
import { useLive } from '../lib/useLive';
import type { NoteOrBoard } from '../types';
import { NoteCard } from '../components/NoteCard';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { LanguageDialog } from '../components/LanguageDialog';
import { ThemeDialog } from '../components/ThemeDialog';
import { ReceiveDialog } from '../components/ReceiveDialog';
import { ShareDialog } from '../components/ShareDialog';
import { DevicesDialog } from '../components/DevicesDialog';
import { PairDialog } from '../components/PairDialog';
import { toast } from '../lib/toast';

type Filter = 'all' | 'note' | 'board';

interface NotesPageProps {
  initialPairPin?: string;
  onPairLinkClose?: () => void;
}

export function NotesPage({ initialPairPin, onPairLinkClose }: NotesPageProps) {
  const navigate = useNavigate();
  const { m } = useI18n();
  const [filter, setFilter] = useState<Filter>('all');
  const [creating, setCreating] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [pairOpen, setPairOpen] = useState(Boolean(initialPairPin));
  const [pairPin, setPairPin] = useState<string | null>(initialPairPin ?? null);
  const [deleting, setDeleting] = useState<NoteOrBoard | null>(null);
  const [sharing, setSharing] = useState<NoteOrBoard | null>(null);

  useEffect(() => {
    if (!initialPairPin) return;
    setPairPin(initialPairPin);
    setPairOpen(true);
  }, [initialPairPin]);

  const closePairing = () => {
    setPairOpen(false);
    setPairPin(null);
    onPairLinkClose?.();
  };

  const notes = useLive(() => db.notes.filter((n) => !n.deletedAt).toArray(), [], [] as NoteOrBoard[]);
  const windows = useLive(() => db.windows.filter((w) => !w.deletedAt).toArray(), [], []);
  const pins = useLive(() => db.pins.filter((p) => !p.deletedAt).toArray(), [], []);
  const edges = useLive(() => db.edges.filter((e) => !e.deletedAt).toArray(), [], []);

  const list = useMemo(() => {
    // Drafts created by a tap on "Create" never show up in the list.
    const visible = notes.filter((n) =>
      n.kind === 'note' ? !isNoteEmpty(n.title, n.blocks) : !isBoardEmpty(n.title, windows, pins),
    );
    const sorted = visible.sort((a, b) => b.updatedAt - a.updatedAt);
    if (filter === 'all') return sorted;
    return sorted.filter((n) => n.kind === filter);
  }, [notes, windows, pins, filter]);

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
    if (copy) toast(note.kind === 'board' ? m.notes.duplicateBoardToast : m.notes.duplicateToast);
  };

  const remove = async () => {
    if (!deleting) return;
    await deleteNoteCascade(deleting.id);
    setDeleting(null);
    toast(m.notes.deletedToast);
  };

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <Pin size={19} strokeWidth={1.8} />
          <span>pin tool</span>
        </div>
        <div className="topbar-actions">
          <button className="icon-btn" title={m.language.button} aria-label={m.language.button} onClick={() => setLangOpen(true)}>
            <Languages size={19} strokeWidth={1.7} />
          </button>
          <button className="icon-btn" title={m.theme.button} aria-label={m.theme.button} onClick={() => setThemeOpen(true)}>
            <SunMoon size={19} strokeWidth={1.7} />
          </button>
          <button className="icon-btn" title={m.devices.button} aria-label={m.devices.button} onClick={() => setDevicesOpen(true)}>
            <MonitorSmartphone size={19} strokeWidth={1.7} />
          </button>
          <button className="icon-btn" title={m.notes.receive} aria-label={m.notes.receive} onClick={() => setReceiveOpen(true)}>
            <Inbox size={19} strokeWidth={1.7} />
          </button>
          <button className="icon-btn icon-btn-accent" title={m.common.create} aria-label={m.common.create} onClick={() => setCreating(true)}>
            <Plus size={21} strokeWidth={1.8} />
          </button>
        </div>
      </header>

      <div className="content">
        <div className="list-head">
          <div>
            <h1>{m.notes.title}</h1>
            <p className="muted small">
              {notes.length === 0
                ? m.notes.emptyCount
                : `${notes.length} ${pluralize(notes.length, 'record')}`}
            </p>
          </div>
          <div className="segmented" role="tablist" aria-label={m.notes.filter}>
            <button className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>
              {m.notes.all}
            </button>
            <button className={filter === 'note' ? 'is-active' : ''} onClick={() => setFilter('note')}>
              {m.notes.notes}
            </button>
            <button className={filter === 'board' ? 'is-active' : ''} onClick={() => setFilter('board')}>
              {m.notes.boards}
            </button>
          </div>
        </div>

        {list.length === 0 ? (
          <div className="empty">
            <div className="empty-icon">
              <Pin size={26} strokeWidth={1.4} />
            </div>
            <h2>
              {filter === 'board'
                ? m.notes.emptyBoardsTitle
                : filter === 'note'
                  ? m.notes.emptyNotesTitle
                  : m.notes.emptyAllTitle}
            </h2>
            <p className="muted">{m.notes.emptyAllText}</p>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> {m.notes.create}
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

      <button className="fab" onClick={() => setCreating(true)} aria-label={m.notes.fab} title={m.common.create}>
        <Plus size={24} strokeWidth={1.8} />
      </button>

      <Modal open={creating} title={m.notes.create} onClose={() => setCreating(false)}>
        <div className="create-options">
          <button className="create-option" onClick={() => create('note')}>
            <span className="create-option-icon">
              <NotebookPen size={22} strokeWidth={1.6} />
            </span>
            <span>
              <strong>{m.notes.createNote}</strong>
              <span className="muted small">{m.notes.createNoteHint}</span>
            </span>
          </button>
          <button className="create-option" onClick={() => create('board')}>
            <span className="create-option-icon">
              <Pin size={22} strokeWidth={1.6} />
            </span>
            <span>
              <strong>{m.notes.createBoard}</strong>
              <span className="muted small">{m.notes.createBoardHint}</span>
            </span>
          </button>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting?.kind === 'board' ? m.notes.deleteBoardTitle : m.notes.deleteTitle}
        message={
          deleting
            ? fill(deleting.kind === 'board' ? m.notes.deleteBoardMessage : m.notes.deleteMessage, {
                title: deleting.title || m.common.untitled,
              })
            : ''
        }
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />

      <LanguageDialog open={langOpen} onClose={() => setLangOpen(false)} />
      <ThemeDialog open={themeOpen} onClose={() => setThemeOpen(false)} />
      <ReceiveDialog open={receiveOpen} onClose={() => setReceiveOpen(false)} />
      <DevicesDialog
        open={devicesOpen}
        onClose={() => setDevicesOpen(false)}
        onPair={() => {
          setPairPin(null);
          setPairOpen(true);
        }}
      />
      <PairDialog open={pairOpen} initialPin={pairPin} onClose={closePairing} />
      <ShareDialog
        open={Boolean(sharing)}
        note={sharing}
        onClose={() => setSharing(null)}
        onPair={() => {
          setSharing(null);
          setPairPin(null);
          setPairOpen(true);
        }}
      />
    </div>
  );
}
