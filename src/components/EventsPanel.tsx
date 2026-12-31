import { Clock3, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import type { TimerRule } from '../types';
import { RuleIcon } from './Icon';

function EventCard({
  rule,
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: TimerRule;
  onToggle: (id: string) => void;
  onEdit: (rule: TimerRule) => void;
  onDelete: (rule: TimerRule) => void;
}) {
  return (
    <article
      className={`event-card accent-${rule.accent} ${rule.enabled ? '' : 'event-off'}`}
      data-rule-id={rule.id}
    >
      <span className="event-icon" aria-hidden="true">
        <RuleIcon icon={rule.icon} size={19} />
      </span>
      <div className="event-copy">
        <div className="event-title-row">
          <h3>{rule.title}</h3>
          {rule.builtin ? (
            <span className="event-badge">内置</span>
          ) : (
            <span className="event-badge event-badge-custom">自定义</span>
          )}
        </div>
        <div className="event-cadence">
          <Clock3 size={11} />
          {rule.cadence}
        </div>
        <p title={rule.detail}>{rule.hint}</p>
      </div>
      <div className="event-actions">
        {!rule.builtin && (
          <button
            type="button"
            className="mini-icon-btn"
            aria-label={`编辑 ${rule.title}`}
            title="编辑"
            onClick={() => onEdit(rule)}
          >
            <Pencil size={14} />
          </button>
        )}
        {!rule.builtin && (
          <button
            type="button"
            className="mini-icon-btn mini-icon-danger"
            aria-label={`删除 ${rule.title}`}
            title="删除"
            onClick={() => onDelete(rule)}
          >
            <Trash2 size={14} />
          </button>
        )}
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={rule.enabled}
          aria-label={`${rule.enabled ? '关闭' : '开启'} ${rule.title}`}
          onClick={() => onToggle(rule.id)}
        >
          <span />
        </button>
      </div>
    </article>
  );
}

export function EventsPanel({
  rules,
  onToggle,
  onAdd,
  onEdit,
  onDelete,
}: {
  rules: TimerRule[];
  onToggle: (id: string) => void;
  onAdd: () => void;
  onEdit: (rule: TimerRule) => void;
  onDelete: (rule: TimerRule) => void;
}) {
  const enabledCount = rules.filter((rule) => rule.enabled).length;
  return (
    <aside className="events-panel card" aria-label="提醒事件">
      <header className="events-head">
        <div>
          <span className="section-kicker">EVENT BOARD</span>
          <h2>提醒事件</h2>
        </div>
        <span className="events-count" data-testid="enabled-count">
          <strong>{enabledCount}</strong> / {rules.length} 开启
        </span>
      </header>

      <div className="events-tools">
        <button type="button" className="btn btn-small btn-gold" onClick={onAdd}>
          <Plus size={16} />
          自定义事件
        </button>
        <span className="events-tip">开关即时生效并保存在本机</span>
      </div>

      <div className="event-list">
        {rules.map((rule) => (
          <EventCard
            key={rule.id}
            rule={rule}
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </div>

      <footer className="events-foot">
        <Info size={14} />
        <p>
          默认提前 <strong>20 秒</strong> 与 <strong>10 秒</strong> 各提醒一次；内置拉野固定提前{' '}
          <strong>15 秒</strong> 仅一次，堆野以 <strong>xx:55</strong>{' '}
          为目标。设置里可再开启“事件时刻”提醒。
        </p>
      </footer>
    </aside>
  );
}
