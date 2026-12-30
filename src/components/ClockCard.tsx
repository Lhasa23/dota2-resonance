import { MonitorUp, Radio, RotateCcw, Sparkles, Zap } from 'lucide-react';
import type { AlertInstance, SessionMode } from '../types';
import { formatCountdown, formatGameClock, gamePhaseLabel } from '../lib/time';
import { RuleIcon } from './Icon';

function modeLabel(mode: SessionMode): string {
  if (mode === 'capture') return 'OCR 自动跟随游戏时钟';
  if (mode === 'demo') return 'OCR 自动跟随合成画面';
  return '本机计时器驱动';
}

export function ClockCard({
  clockSeconds,
  mode,
  nextAlert,
  hasEnabledRules,
  onSyncManual,
}: {
  clockSeconds: number | null;
  mode: SessionMode;
  nextAlert: AlertInstance | null;
  hasEnabledRules: boolean;
  onSyncManual: () => void;
}) {
  const ready = clockSeconds !== null;
  return (
    <section className={`clock-card card ${nextAlert ? `accent-${nextAlert.accent}` : ''}`}>
      <div className="clock-main">
        <div className="clock-topline">
          <span className="section-kicker">
            <Radio size={13} />
            对局时钟 / MATCH CLOCK
          </span>
          <span className={`phase-chip ${ready ? '' : 'phase-idle'}`}>
            {ready ? gamePhaseLabel(clockSeconds) : '等待时钟'}
          </span>
        </div>
        <div className="clock-display" data-testid="game-clock" aria-live="off">
          {ready ? formatGameClock(clockSeconds) : '--:--'}
        </div>
        <div className="clock-sub">
          <span className={`clock-source clock-source-${mode}`}>
            {mode === 'manual' ? <RotateCcw size={12} /> : <MonitorUp size={12} />}
            {mode === 'capture' ? '捕获中' : mode === 'demo' ? '合成画面' : '手动'}
          </span>
          <span>{modeLabel(mode)}</span>
          {mode === 'manual' && (
            <button type="button" className="inline-action" onClick={onSyncManual}>
              校准时钟
            </button>
          )}
        </div>
      </div>

      <div className="clock-divider" aria-hidden="true" />

      <div className="next-reminder">
        {nextAlert && ready ? (
          <>
            <div className="next-head">
              <span className="section-kicker">
                <Zap size={13} />
                下一提醒
              </span>
              <span className={`lead-pill accent-${nextAlert.accent}`}>
                {nextAlert.lead === 0 ? '事件时刻' : `提前 ${nextAlert.lead} 秒`}
              </span>
            </div>
            <div className="next-body">
              <span className={`next-icon accent-${nextAlert.accent}`}>
                <RuleIcon icon={nextAlert.icon} size={23} />
              </span>
              <div className="next-copy">
                <div className="next-count">
                  <span data-testid="next-countdown">
                    {formatCountdown(Math.max(0, nextAlert.alertTime - clockSeconds))}
                  </span>
                  <small>后</small>
                </div>
                <div className="next-title" data-testid="next-title">
                  {nextAlert.title}
                </div>
                <div className="next-meta">
                  {formatGameClock(nextAlert.alertTime)} 提醒 · 事件{' '}
                  {formatGameClock(nextAlert.eventTime)}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="next-empty">
            <span className="next-empty-icon">
              <Sparkles size={21} />
            </span>
            <div>
              <span className="section-kicker">下一提醒</span>
              <strong>
                {ready
                  ? hasEnabledRules
                    ? '当前没有未来待触发的提醒'
                    : '当前没有待触发的提醒'
                  : '等待游戏时钟'}
              </strong>
              <p>
                {ready
                  ? hasEnabledRules
                    ? '检查已开启的事件时间；过期的单次事件不会再次触发。'
                    : '在右侧开启至少一个事件，或添加自定义提醒。'
                  : '识别到时钟后，这里会显示最近的提醒倒计时。'}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
