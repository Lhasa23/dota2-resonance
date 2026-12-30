import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { AlertInstance } from '../types';
import { RuleIcon } from './Icon';

export interface ToastItem extends AlertInstance {
  durationMs: number;
}

function Toast({ toast, onDismiss }: { toast: ToastItem; onDismiss: (key: string) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.key), toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [toast.key, toast.durationMs, onDismiss]);

  const leadLabel =
    toast.lead === 0 ? '事件时刻' : `提前 ${toast.lead} 秒提醒`;
  const title =
    toast.lead === 0 ? `现在 · ${toast.title}` : `${toast.remaining} 秒后 · ${toast.title}`;

  return (
    <article
      className={`toast accent-${toast.accent} ${toast.lead <= 10 ? 'toast-urgent' : ''}`}
      role="alert"
    >
      <span className="toast-icon">
        <RuleIcon icon={toast.icon} size={22} />
      </span>
      <div className="toast-copy">
        <div className="toast-meta">
          <span>{leadLabel}</span>
        </div>
        <strong>{title}</strong>
        <p>{toast.hint}</p>
      </div>
      <button
        type="button"
        className="toast-close"
        aria-label={`关闭提醒：${toast.title}`}
        onClick={() => onDismiss(toast.key)}
      >
        <X size={15} />
      </button>
      <span
        className="toast-progress"
        style={{ animationDuration: `${toast.durationMs}ms` }}
        aria-hidden="true"
      />
    </article>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (key: string) => void;
}) {
  return (
    <div className="toast-stack" aria-live="assertive" aria-atomic="false">
      {toasts.map((toast) => (
        <Toast key={toast.key} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
