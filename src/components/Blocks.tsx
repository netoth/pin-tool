import { useLayoutEffect, useRef } from 'react';
import { Download, FileText, X } from 'lucide-react';
import type { Block } from '../types';
import { useImageUrl } from '../lib/images';
import { downloadFile, formatFileSize } from '../lib/files';
import { useI18n } from '../i18n';
import { toast } from '../lib/toast';

function ImageBlock({ imageId, onRemove }: { imageId: string; onRemove?: () => void }) {
  const { m } = useI18n();
  const url = useImageUrl(imageId);
  return (
    <div className="block-image">
      {url ? <img src={url} alt="" draggable={false} /> : <div className="block-image-placeholder" />}
      {onRemove && (
        <button className="block-remove" onClick={onRemove} aria-label={m.common.removeImage} title={m.common.removeImage}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}

function FileBlock({
  fileId,
  name,
  size,
  onRemove,
}: {
  fileId: string;
  name: string;
  size: number;
  onRemove?: () => void;
}) {
  const { m } = useI18n();
  return (
    <div className="block-file">
      <button
        className="block-file-main"
        onClick={() => void downloadFile(fileId, name).catch(() => toast(m.errors.fileMissing, 'error'))}
        title={m.common.download}
        aria-label={`${m.common.download}: ${name}`}
      >
        <span className="block-file-icon">
          <FileText size={18} />
        </span>
        <span className="block-file-meta">
          <span className="block-file-name">{name || m.common.file}</span>
          <span className="block-file-size">{formatFileSize(size)}</span>
        </span>
        <Download size={15} className="block-file-download" />
      </button>
      {onRemove && (
        <button className="block-remove block-remove-file" onClick={onRemove} aria-label={m.common.removeFile} title={m.common.removeFile}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}

function TextBlock({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      className="block-text-input"
      value={value}
      placeholder={placeholder}
      autoFocus={autoFocus}
      rows={1}
      onChange={(e) => onChange(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}

export function BlockEditor({
  blocks,
  onChange,
  placeholder,
  autoFocus,
}: {
  blocks: Block[];
  onChange: (blocks: Block[]) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const { m } = useI18n();
  let firstText = true;

  const update = (id: string, next: Block) => {
    onChange(blocks.map((b) => (b.id === id ? next : b)));
  };

  const remove = (id: string) => {
    onChange(blocks.filter((b) => b.id !== id));
  };

  return (
    <div className="blocks blocks-editor">
      {blocks.map((block) => {
        if (block.type === 'text') {
          const isFirst = firstText;
          firstText = false;
          return (
            <div className="block block-text" key={block.id}>
              <TextBlock
                value={block.text}
                onChange={(text) => update(block.id, { ...block, text })}
                placeholder={placeholder}
                autoFocus={autoFocus && isFirst}
              />
              {blocks.length > 1 && (
                <button className="block-remove block-remove-text" onClick={() => remove(block.id)} aria-label={m.common.removeBlock} title={m.common.removeBlock}>
                  <X size={12} />
                </button>
              )}
            </div>
          );
        }
        if (block.type === 'image') {
          return (
            <div className="block" key={block.id}>
              <ImageBlock imageId={block.imageId} onRemove={() => remove(block.id)} />
            </div>
          );
        }
        return (
          <div className="block" key={block.id}>
            <FileBlock fileId={block.fileId} name={block.name} size={block.size} onRemove={() => remove(block.id)} />
          </div>
        );
      })}
      {blocks.length === 0 && <p className="muted blocks-empty">{m.editor.emptyBlocks}</p>}
    </div>
  );
}

export function BlockView({ blocks }: { blocks: Block[] }) {
  return (
    <div className="blocks blocks-view">
      {blocks.map((block) => {
        if (block.type === 'text') {
          return block.text.trim() ? (
            <p className="block-text" key={block.id}>
              {block.text}
            </p>
          ) : null;
        }
        if (block.type === 'image') return <ImageBlock key={block.id} imageId={block.imageId} />;
        return <FileBlock key={block.id} fileId={block.fileId} name={block.name} size={block.size} />;
      })}
    </div>
  );
}
