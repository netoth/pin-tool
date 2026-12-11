import { Modal } from './Modal';
import { useI18n } from '../i18n';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { m } = useI18n();
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="btn" onClick={onCancel}>
            {m.common.cancel}
          </button>
          <button className="btn btn-danger" onClick={onConfirm} autoFocus>
            {confirmLabel ?? m.common.delete}
          </button>
        </>
      }
    >
      {message && <p className="muted">{message}</p>}
    </Modal>
  );
}
