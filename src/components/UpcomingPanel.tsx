import { ListChecks } from 'lucide-react';
import { formatCountdown, formatGameClock } from '../lib/time';
import type { AlertInstance } from '../types';
import { RuleIcon } from './Icon';

export function UpcomingPanel({
  upcoming,
  clockSeconds,
}: {
  upcoming: AlertInstance[];
  clockSeconds: number | null;
}) {
  const rows = upcoming.slice(0, 5);
  const leadLabels = Array.from(
    new Set(upcoming.map((alert) => alert.lead).filter((lead) => lead > 0)),
  )
    .sort((a, b) => b - a)
    .map((lead) => `${lead}s`);
  return (
    <section className="upcoming-card card" aria-label="接下来的提醒">
      <header className="upcoming-head">
        <div>
          <span className="section-kicker">
            <ListChecks size={13} />
            UP NEXT
          </span>
          <h2>接下来</h2>
        </div>
        <span className="upcoming-badge">
          {leadLabels.length > 0 ? leadLabels.join(' / ') : '提前提醒'}
        </span>
      </header>

      <div className="upcoming-list" data-testid="upcoming-list">
        {rows.length > 0 ? (
          rows.map((alert, index) => (
            <div
              className={`upcoming-row accent-${alert.accent} ${index === 0 ? 'is-first' : ''}`}
              key={alert.key}
            >
              <div className="upcoming-time">
                <span>{formatGameClock(alert.alertTime)}</span>
                <small>
                  {clockSeconds !== null
                    ? `${formatCountdown(Math.max(0, alert.alertTime - clockSeconds))} 后`
                    : '--:--'}
                </small>
              </div>
              <span className="upcoming-icon" aria-hidden="true">
                <RuleIcon icon={alert.icon} size={15} />
              </span>
              <div className="upcoming-copy">
                <strong>{alert.title}</strong>
                <span>
                  {alert.lead === 0 ? '事件时刻' : `提前 ${alert.lead} 秒`} ·{' '}
                  {formatGameClock(alert.eventTime)} 目标
                </span>
              </div>
            </div>
          ))
        ) : (
          <div className="upcoming-empty">
            <span className="upcoming-empty-icon">
              <ListChecks size={20} />
            </span>
            <p>现在没有待触发的提醒。启用右侧事件，或添加一个未来时间的自定义提醒。</p>
          </div>
        )}
      </div>

      <footer className="upcoming-foot">
        <span className="upcoming-foot-dot" />
        跟随游戏时钟；同一时刻的事件会合并播报
      </footer>
    </section>
  );
}
