import { CircleAlert, Trash2 } from 'lucide-react';
import { Modal } from './Modal';

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      eyebrow="PLEASE CONFIRM"
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose} data-autofocus>
            取消
          </button>
          <button type="button" className="btn btn-danger btn-compact" onClick={onConfirm}>
            <Trash2 size={15} />
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-body">
        <span className="confirm-icon">
          <CircleAlert size={21} />
        </span>
        <p>{message}</p>
      </div>
    </Modal>
  );
}
