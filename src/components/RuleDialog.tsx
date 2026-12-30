import { useEffect, useState, type FormEvent } from 'react';
import { Check, CircleAlert } from 'lucide-react';
import {
  ACCENT_KEYS,
  ACCENT_LABELS,
  CUSTOM_ICONS,
  ICON_LABELS,
} from '../data/rules';
import {
  CUSTOM_HINT_MAX,
  CUSTOM_TITLE_MAX,
  validateCustomDraft,
} from '../lib/customRules';
import { formatDuration, formatGameClock } from '../lib/time';
import type { AccentKey, IconKey, TimerRule } from '../types';
import { RuleIcon } from './Icon';
import { Modal } from './Modal';

function makeCustomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `custom-${crypto.randomUUID()}`;
  }
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function RuleDialog({
  open,
  initialRule,
  onSave,
  onClose,
}: {
  open: boolean;
  initialRule: TimerRule | null;
  onSave: (rule: TimerRule) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState('');
  const [hint, setHint] = useState('');
  const [startInput, setStartInput] = useState('20:00');
  const [repeatMode, setRepeatMode] = useState<'once' | 'repeat'>('once');
  const [intervalInput, setIntervalInput] = useState('03:00');
  const [icon, setIcon] = useState<IconKey>('timer');
  const [accent, setAccent] = useState<AccentKey>('cyan');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initialRule) {
      setTitle(initialRule.title);
      setHint(initialRule.hint);
      setStartInput(formatGameClock(initialRule.schedule.start));
      setRepeatMode(initialRule.schedule.repeat > 0 ? 'repeat' : 'once');
      setIntervalInput(
        initialRule.schedule.repeat > 0
          ? formatDuration(initialRule.schedule.repeat)
          : '03:00',
      );
      setIcon(initialRule.icon);
      setAccent(initialRule.accent);
    } else {
      setTitle('');
      setHint('');
      setStartInput('20:00');
      setRepeatMode('once');
      setIntervalInput('03:00');
      setIcon('timer');
      setAccent('cyan');
    }
  }, [open, initialRule]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateCustomDraft({
      title,
      hint,
      startInput,
      repeatMode,
      intervalInput,
    });
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    const { values } = validation;

    onSave({
      id: initialRule?.id ?? makeCustomId(),
      kind: 'custom',
      title: values.title,
      hint: values.hint,
      detail: '自定义提醒按设置的游戏时钟周期触发；修改调度不会影响其他事件。',
      cadence: values.cadence,
      enabled: initialRule?.enabled ?? true,
      schedule: { start: values.start, repeat: values.repeat, offsets: [0] },
      accent,
      icon,
      builtin: false,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initialRule ? '编辑自定义事件' : '添加自定义事件'}
      eyebrow="CUSTOM TIMER"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="rule-form" className="btn btn-primary btn-compact">
            <Check size={17} />
            {initialRule ? '保存修改' : '添加事件'}
          </button>
        </>
      }
    >
      <form id="rule-form" className="form-stack" onSubmit={handleSubmit}>
        <div className="form-grid form-grid-two">
          <label className="field">
            <span className="field-label">
              事件名称 <em>必填</em>
            </span>
            <input
              data-autofocus
              type="text"
              value={title}
              maxLength={CUSTOM_TITLE_MAX}
              placeholder="例如：肉山、赏金符、我的节奏"
              onChange={(event) => setTitle(event.target.value)}
            />
            <span className="field-hint">最多 {CUSTOM_TITLE_MAX} 个字符，会显示在卡片和提醒里。</span>
          </label>
          <label className="field">
            <span className="field-label">提醒备注</span>
            <input
              type="text"
              value={hint}
              maxLength={CUSTOM_HINT_MAX}
              placeholder="例如：叫队友一起打，注意敌方动向"
              onChange={(event) => setHint(event.target.value)}
            />
            <span className="field-hint">留空会使用默认提示。最多 {CUSTOM_HINT_MAX} 个字符。</span>
          </label>
        </div>

        <div className="form-grid form-grid-two">
          <label className="field">
            <span className="field-label">
              首次触发时间 <em>对局时钟</em>
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={startInput}
              placeholder="20:00"
              onChange={(event) => setStartInput(event.target.value)}
            />
            <span className="field-hint">填写事件发生的游戏时间，例如 20:00；周期事件也可以从 00:00 开始。</span>
          </label>
          <div className="field">
            <span className="field-label">重复方式</span>
            <div className="segmented" role="group" aria-label="重复方式">
              <button
                type="button"
                className={repeatMode === 'once' ? 'is-active' : ''}
                aria-pressed={repeatMode === 'once'}
                onClick={() => setRepeatMode('once')}
              >
                单次
              </button>
              <button
                type="button"
                className={repeatMode === 'repeat' ? 'is-active' : ''}
                aria-pressed={repeatMode === 'repeat'}
                onClick={() => setRepeatMode('repeat')}
              >
                按间隔循环
              </button>
            </div>
            {repeatMode === 'repeat' ? (
              <>
                <input
                  className="segmented-input"
                  type="text"
                  inputMode="numeric"
                  value={intervalInput}
                  placeholder="03:00"
                  onChange={(event) => setIntervalInput(event.target.value)}
                  aria-label="重复间隔"
                />
                <span className="field-hint">从首次触发时间起循环，最小间隔 10 秒。</span>
              </>
            ) : (
              <span className="field-hint">该事件只在指定时间触发一次，适合肉山等动态目标。</span>
            )}
          </div>
        </div>

        <div className="form-grid form-grid-two">
          <div className="field">
            <span className="field-label">图标</span>
            <div className="icon-picker" role="group" aria-label="选择图标">
              {CUSTOM_ICONS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={icon === key ? 'is-active' : ''}
                  aria-label={ICON_LABELS[key]}
                  aria-pressed={icon === key}
                  title={ICON_LABELS[key]}
                  onClick={() => setIcon(key)}
                >
                  <RuleIcon icon={key} size={19} />
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">强调色</span>
            <div className="color-picker" role="group" aria-label="选择强调色">
              {ACCENT_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`color-dot accent-${key} ${accent === key ? 'is-active' : ''}`}
                  aria-label={ACCENT_LABELS[key]}
                  aria-pressed={accent === key}
                  title={ACCENT_LABELS[key]}
                  onClick={() => setAccent(key)}
                >
                  <span />
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="form-error" role="alert">
            <CircleAlert size={16} />
            {error}
          </div>
        )}

        <div className="form-note">
          这个提醒只依赖游戏时钟：不会判断野怪是否被拉走、肉山是否已击杀。动态刷新的目标请手动重置下一次时间。
        </div>
      </form>
    </Modal>
  );
}
