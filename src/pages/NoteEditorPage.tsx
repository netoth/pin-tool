import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ImagePlus, Paperclip, Plus, Trash2 } from 'lucide-react';
import type { Block, Note } from '../types';
import { db, deleteNoteCascade, isNoteEmpty, newId, updateNote } from '../db';
import { BlockEditor } from '../components/Blocks';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { importImage } from '../lib/images';
import { importFile } from '../lib/files';
import { debounce } from '../lib/format';
import { fill, messages, useI18n } from '../i18n';
import { toast } from '../lib/toast';

export function NoteEditorPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { m } = useI18n();
  const [loaded, setLoaded] = useState(false);
  const [title, setTitle] = useState('');
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [saving, setSaving] = useState<'saved' | 'saving'>('saved');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importing, setImporting] = useState(false);

  const titleRef = useRef(title);
  const blocksRef = useRef(blocks);
  const loadedRef = useRef(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  titleRef.current = title;
  blocksRef.current = blocks;

  const saveRef = useRef(
    debounce((noteId: string, nextTitle: string, nextBlocks: Block[]) => {
      // A blank note is a draft: it is removed when the editor is left, not saved.
      if (isNoteEmpty(nextTitle, nextBlocks)) {
        setSaving('saved');
        return;
      }
      updateNote(noteId, { title: nextTitle, blocks: nextBlocks })
        .then(() => setSaving('saved'))
        .catch(() => toast(messages().editor.saveError, 'error'));
    }, 450),
  );

  useEffect(() => {
    let alive = true;
    db.notes.get(id).then((note) => {
      if (!alive) return;
      if (!note || note.deletedAt) {
        navigate('/', { replace: true });
        return;
      }
      if (note.kind === 'board') {
        navigate(`/board/${note.id}`, { replace: true });
        return;
      }
      setTitle(note.title);
      setBlocks(note.blocks.length ? note.blocks : [{ id: newId(), type: 'text', text: '' }]);
      loadedRef.current = true;
      setLoaded(true);
    });
    return () => {
      alive = false;
      saveRef.current.cancel();
      if (loadedRef.current) {
        if (isNoteEmpty(titleRef.current, blocksRef.current)) {
          deleteNoteCascade(id).catch(() => undefined);
        } else {
          updateNote(id, { title: titleRef.current, blocks: blocksRef.current }).catch(() => undefined);
        }
      }
    };
  }, [id, navigate]);

  const touch = () => setSaving('saving');

  const changeTitle = (value: string) => {
    setTitle(value);
    touch();
    saveRef.current(id, value, blocksRef.current);
  };

  const changeBlocks = (next: Block[]) => {
    setBlocks(next);
    touch();
    saveRef.current(id, titleRef.current, next);
  };

  const addText = () => {
    changeBlocks([...blocks, { id: newId(), type: 'text', text: '' }]);
  };

  const addImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    const added: Block[] = [];
    for (const file of Array.from(files)) {
      try {
        const meta = await importImage(file);
        added.push({ id: newId(), type: 'image', imageId: meta.id });
      } catch {
        toast(fill(messages().editor.addImageError, { name: file.name }), 'error');
      }
    }
    if (added.length) changeBlocks([...blocksRef.current, ...added]);
    setImporting(false);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const addFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    const added: Block[] = [];
    for (const file of Array.from(files)) {
      try {
        const meta = await importFile(file);
        added.push({ id: newId(), type: 'file', fileId: meta.id, name: meta.name, mime: meta.mime, size: meta.size });
      } catch (err) {
        const message = err instanceof Error ? err.message : fill(messages().editor.addFileError, { name: file.name });
        toast(message || fill(messages().editor.addFileError, { name: file.name }), 'error');
      }
    }
    if (added.length) changeBlocks([...blocksRef.current, ...added]);
    setImporting(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const remove = async () => {
    await deleteNoteCascade(id);
    toast(messages().editor.deleted);
    navigate('/', { replace: true });
  };

  if (!loaded) {
    return <div className="page page-loading">{m.common.loading}</div>;
  }

  return (
    <div className="page editor-page">
      <header className="topbar">
        <button className="icon-btn" onClick={() => navigate('/')} aria-label={m.common.back} title={m.common.back}>
          <ArrowLeft size={19} />
        </button>
        <div className="topbar-title">
          <span className={`save-dot ${saving === 'saving' ? 'is-saving' : ''}`} />
          {saving === 'saving' ? m.editor.saving : m.editor.saved}
        </div>
        <div className="topbar-actions">
          <button className="icon-btn" title={m.common.addImage} aria-label={m.common.addImage} onClick={() => imageInputRef.current?.click()}>
            <ImagePlus size={19} />
          </button>
          <button className="icon-btn" title={m.common.addFile} aria-label={m.common.addFile} onClick={() => fileInputRef.current?.click()}>
            <Paperclip size={18} />
          </button>
          <button className="icon-btn is-danger" title={m.common.delete} aria-label={m.common.delete} onClick={() => setConfirmDelete(true)}>
            <Trash2 size={18} />
          </button>
        </div>
      </header>

      <div className="editor-shell">
        <input
          className="title-input"
          value={title}
          onChange={(e) => changeTitle(e.target.value)}
          placeholder={m.editor.titlePlaceholder}
          aria-label={m.editor.titleLabel}
        />

        <BlockEditor blocks={blocks} onChange={changeBlocks} placeholder={m.editor.textPlaceholder} autoFocus />

        <div className="editor-tools">
          <button className="btn" onClick={addText}>
            <Plus size={15} /> {m.editor.addText}
          </button>
          <button className="btn" onClick={() => imageInputRef.current?.click()} disabled={importing}>
            <ImagePlus size={15} /> {importing ? m.editor.processing : m.editor.image}
          </button>
          <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            <Paperclip size={15} /> {importing ? m.editor.processing : m.editor.file}
          </button>
        </div>
      </div>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => addImages(e.target.files)}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => addFiles(e.target.files)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title={m.editor.deleteTitle}
        message={fill(m.editor.deleteMessage, { title: title || m.common.untitled })}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
