import { Inbox } from 'lucide-react';
import { fill, useI18n } from '../i18n';
import { useDevices } from '../lib/useDevices';
import { presence } from '../net/presence';
import { Modal } from './Modal';

/**
 * Incoming transfers from paired devices ask for confirmation here unless the
 * device is set to accept automatically in the Devices dialog.
 */
export function IncomingShareDialog() {
  const { m } = useI18n();
  const { pending } = useDevices();
  if (!pending) return null;

  const label = pending.title.trim() || m.common.untitled;
  const name = pending.deviceName || m.common.device;

  return (
    <Modal
      open
      title={m.share.incomingTitle}
      onClose={() => presence.declinePending()}
      footer={
        <>
          <button className="btn" onClick={() => presence.declinePending()}>
            {m.share.decline}
          </button>
          <button className="btn btn-primary" onClick={() => void presence.acceptPending()} autoFocus>
            {m.share.accept}
          </button>
        </>
      }
    >
      <div className="sync-panel">
        <div className="share-note">
          <span className="share-note-icon">
            <Inbox size={18} strokeWidth={1.7} />
          </span>
          <div>
            <strong>{label}</strong>
            <span className="muted small">{pending.kind === 'board' ? m.common.board : m.common.note}</span>
          </div>
        </div>
        <p className="step-note">{fill(m.share.incomingFrom, { name })}</p>
        {(pending.images > 0 || pending.files > 0) && (
          <p className="muted small">
            {[
              pending.images > 0 ? fill(m.share.incomingImages, { count: pending.images }) : null,
              pending.files > 0 ? fill(m.share.incomingFiles, { count: pending.files }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </div>
    </Modal>
  );
}
