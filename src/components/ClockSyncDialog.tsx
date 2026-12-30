import { useEffect, useState, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import { formatGameClock, parseDurationInput } from '../lib/time';
import { Modal } from './Modal';

export function ClockSyncDialog({
  open,
  currentSeconds,
  onSync,
  onClose,
}: {
  open: boolean;
  currentSeconds: number | null;
  onSync: (seconds: number) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState('00:00');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // Seed the input once when the dialog opens. In manual mode the game clock
    // keeps ticking behind the modal; re-seeding on every tick would overwrite
    // whatever the user is typing.
    setValue(formatGameClock(currentSeconds ?? 0));
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseDurationInput(value);
    if (parsed === null || parsed < 0 || parsed > 24 * 60 * 60 - 1) {
      setError('请输入有效的游戏时钟，例如 12:30 或 1:05:00。');
      return;
    }
    onSync(parsed);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="校准游戏时钟"
      eyebrow="MANUAL SYNC"
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="sync-form" className="btn btn-primary btn-compact">
            <Check size={16} />
            同步时钟
          </button>
        </>
      }
    >
      <form id="sync-form" className="form-stack" onSubmit={handleSubmit}>
        <p className="sync-copy">
          手动模式下，输入当前对局画面上的游戏时间。同步后，提醒计时会从这一刻继续。
        </p>
        <label className="field">
          <span className="field-label">当前游戏时间</span>
          <input
            data-autofocus
            className="clock-input"
            type="text"
            inputMode="numeric"
            value={value}
            placeholder="12:30"
            onChange={(event) => setValue(event.target.value)}
          />
          <span className="field-hint">支持 分:秒（12:30）或 时:分:秒（1:05:00）。</span>
        </label>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
