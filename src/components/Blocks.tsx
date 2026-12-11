import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { Block } from '../types';
import { useImageUrl } from '../lib/images';
import { useI18n } from '../i18n';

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
        return (
          <div className="block" key={block.id}>
            <ImageBlock imageId={block.imageId} onRemove={() => remove(block.id)} />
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
      {blocks.map((block) =>
        block.type === 'text' ? (
          block.text.trim() ? (
            <p className="block-text" key={block.id}>
              {block.text}
            </p>
          ) : null
        ) : (
          <ImageBlock key={block.id} imageId={block.imageId} />
        ),
      )}
    </div>
  );
}
