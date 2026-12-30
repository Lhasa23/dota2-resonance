import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  CircleAlert,
  LockKeyhole,
  Pin,
  Radio,
  Settings,
  ShieldCheck,
  Square,
  Timer,
  X,
} from 'lucide-react';
import { DEFAULT_ROI, type AlertSettings, type SessionMode, type TimerRule, type Roi } from '../types';
import { RULES_PATCH } from '../data/rules';
import { useOcrClock } from '../hooks/useOcrClock';
import { upcomingAlerts } from '../lib/schedule';
import { formatGameClock } from '../lib/time';
import { createDemoStream, type DemoStreamHandle } from '../lib/demoStream';
import { Brand } from './Brand';
import { CapturePreview } from './CapturePreview';
import { ClockCard } from './ClockCard';
import { ClockSyncDialog } from './ClockSyncDialog';
import { EventsPanel } from './EventsPanel';
import { UpcomingPanel } from './UpcomingPanel';

type PermissionState = NotificationPermission | 'unsupported';

export interface MiniStatus {
  supported: boolean;
  open: boolean;
  error: string | null;
  toggle: () => Promise<void>;
}

export function Dashboard({
  mode,
  initialStream,
  demoStartSeconds,
  demoPregameSeconds,
  rules,
  settings,
  clockSeconds,
  onClockChange,
  onGameStart,
  onToggleRule,
  onAddCustom,
  onEditRule,
  onDeleteRule,
  onOpenSettings,
  onExit,
  notificationPermission,
  onRequestNotifications,
  mini,
  onDismissPipError,
}: {
  mode: SessionMode;
  initialStream: MediaStream | null;
  demoStartSeconds: number;
  demoPregameSeconds: number;
  rules: TimerRule[];
  settings: AlertSettings;
  clockSeconds: number | null;
  onClockChange: (seconds: number | null) => void;
  onGameStart?: () => void;
  onToggleRule: (id: string) => void;
  onAddCustom: () => void;
  onEditRule: (rule: TimerRule) => void;
  onDeleteRule: (rule: TimerRule) => void;
  onOpenSettings: () => void;
  onExit: (notice?: string) => void;
  notificationPermission: PermissionState;
  onRequestNotifications: () => void;
  mini: MiniStatus;
  onDismissPipError: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [aspect, setAspect] = useState(16 / 9);
  const [roi, setRoi] = useState<Roi>({ ...DEFAULT_ROI });
  const [syncOpen, setSyncOpen] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const manualBaseRef = useRef({ base: 0, startedAt: 0 });
  const onClockChangeRef = useRef(onClockChange);
  onClockChangeRef.current = onClockChange;

  // Attach the capture stream or synthetic demo stream to the preview <video>.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || mode === 'manual') return undefined;
    setVideoReady(false);
    setAspect(16 / 9);
    setCaptureError(null);
    let cancelled = false;
    let demo: DemoStreamHandle | null = null;
    let markReady: (() => void) | null = null;
    let captureTrack: MediaStreamTrack | null = null;
    let handleEnded: (() => void) | null = null;

    const attachReady = () => {
      const listener = () => {
        if (cancelled) return;
        const ratio =
          video.videoWidth > 0 && video.videoHeight > 0
            ? video.videoWidth / video.videoHeight
            : 16 / 9;
        setAspect(ratio);
        setVideoReady(true);
      };
      video.addEventListener('loadedmetadata', listener);
      video.addEventListener('resize', listener);
      return listener;
    };

    if (mode === 'capture') {
      if (!initialStream) {
        setCaptureError('没有收到捕获流，请返回首页重新选择窗口。');
        return undefined;
      }
      video.srcObject = initialStream;
      captureTrack = initialStream.getVideoTracks()[0] ?? null;
      handleEnded = () => {
        onExitRef.current('屏幕共享已停止，本次计时已结束。');
      };
      captureTrack?.addEventListener('ended', handleEnded);
      markReady = attachReady();
      if (video.readyState >= 1) markReady();
      void video.play().catch(() => {
        if (!cancelled) {
          setCaptureError('无法播放捕获画面，请点击“重新同步”或返回首页重试。');
        }
      });
    } else if (mode === 'demo') {
      const setup = async () => {
        try {
          await Promise.all([
            document.fonts?.load('700 36px Rajdhani'),
            document.fonts?.load('600 22px Rajdhani'),
          ]);
        } catch {
          // System fallback fonts are fine for the demo scene.
        }
        if (cancelled) return;
        try {
          const listener = attachReady();
          markReady = listener;
          demo = createDemoStream(video, demoStartSeconds, demoPregameSeconds);
          if (video.readyState >= 1) listener();
        } catch (error) {
          console.error('[resonance] demo setup failed', error);
          if (!cancelled) setCaptureError('无法创建合成演示流。请刷新页面或换用 Chrome / Edge。');
        }
      };
      void setup();
    }

    return () => {
      cancelled = true;
      if (markReady) {
        video.removeEventListener('loadedmetadata', markReady);
        video.removeEventListener('resize', markReady);
      }
      if (captureTrack && handleEnded) {
        captureTrack.removeEventListener('ended', handleEnded);
      }
      if (mode === 'capture' && initialStream) {
        for (const track of initialStream.getTracks()) track.stop();
      }
      demo?.stop();
      video.pause();
      video.srcObject = null;
    };
  }, [mode, initialStream, demoStartSeconds, demoPregameSeconds]);

  // Manual mode: game clock starts at 00:00 and advances from a monotonic base.
  useEffect(() => {
    if (mode !== 'manual') return undefined;
    manualBaseRef.current = { base: 0, startedAt: performance.now() };
    onClockChangeRef.current(0);
    const timer = window.setInterval(() => {
      const { base, startedAt } = manualBaseRef.current;
      const seconds = base + Math.floor((performance.now() - startedAt) / 1000);
      onClockChangeRef.current(seconds);
    }, 250);
    return () => window.clearInterval(timer);
  }, [mode]);

  const ocrActive = mode !== 'manual' && videoReady;
  const { status, resync } = useOcrClock({
    active: ocrActive,
    videoRef,
    roi,
    onReading: onClockChange,
    onGameStart,
  });

  const upcoming = useMemo(
    () =>
      upcomingAlerts(rules, clockSeconds ?? -1, {
        alertAtEvent: settings.alertAtEvent,
        limit: 8,
      }),
    [rules, clockSeconds, settings.alertAtEvent],
  );
  const nextAlert = upcoming[0] ?? null;

  const handleRoiCommit = () => {
    resync();
  };
  const handleResetRoi = () => {
    setRoi({ ...DEFAULT_ROI });
    resync();
  };

  const handleManualSync = (seconds: number) => {
    manualBaseRef.current = { base: seconds, startedAt: performance.now() };
    onClockChangeRef.current(seconds);
    setSyncOpen(false);
  };

  const showNotificationBanner =
    settings.notifications &&
    (notificationPermission === 'default' || notificationPermission === 'denied');

  return (
    <div className="dashboard-shell">
      <div className="dashboard-orb dash-orb-one" aria-hidden="true" />
      <div className="dashboard-orb dash-orb-two" aria-hidden="true" />

      <header className="topbar">
        <Brand compact />
        <div className="topbar-center">
          <span className={`live-chip live-${mode}`}>
            <span className="live-dot" />
            {mode === 'capture' ? 'LIVE CAPTURE' : mode === 'demo' ? 'DEMO' : 'MANUAL'}
          </span>
          <span className="topbar-divider" />
          <span className="topbar-clock">{clockSeconds !== null ? formatGameClock(clockSeconds) : '--:--'}</span>
          <span className="topbar-rule">规则 {RULES_PATCH}</span>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className={`topbar-btn ${mini.open ? 'is-active' : ''}`}
            onClick={() => void mini.toggle()}
            disabled={!mini.supported}
            aria-label={mini.open ? '关闭置顶小窗' : '打开置顶小窗'}
            title={
              mini.supported
                ? mini.open
                  ? '关闭置顶小窗'
                  : '打开置顶小窗，切到游戏后仍能看到提醒'
                : '当前浏览器不支持置顶小窗，请使用最新版 Chrome / Edge'
            }
          >
            <Pin size={15} />
            <span>{mini.open ? '关闭小窗' : '置顶小窗'}</span>
          </button>
          <button
            type="button"
            className="topbar-btn"
            onClick={onOpenSettings}
            aria-label="打开提醒设置"
            title="提醒设置"
          >
            <Settings size={15} />
            <span>设置</span>
          </button>
          <button
            type="button"
            className="topbar-btn topbar-exit"
            onClick={() => onExit()}
            aria-label="结束本次计时"
            title="结束本次计时"
          >
            <Square size={13} />
            <span>结束</span>
          </button>
        </div>
      </header>

      <main className={`dashboard ${mode === 'manual' ? 'dashboard-manual' : ''}`}>
        <section className="dash-left">
          <ClockCard
            clockSeconds={clockSeconds}
            mode={mode}
            nextAlert={nextAlert}
            hasEnabledRules={rules.some((rule) => rule.enabled)}
            onSyncManual={() => setSyncOpen(true)}
          />

          {showNotificationBanner && (
            <div className="dash-banner dash-banner-notify" role="status">
              <span className="banner-icon">
                <BellRing size={17} />
              </span>
              <div className="banner-copy">
                <strong>
                  {notificationPermission === 'default'
                    ? '系统通知还没开启'
                    : '系统通知被浏览器拒绝了'}
                </strong>
                <span>
                  {notificationPermission === 'default'
                    ? '切到 Dota 2 后，开启通知或置顶小窗更稳妥；提示音和语音仍会正常播放。'
                    : '可以在地址栏左侧的站点设置中允许通知；声音、语音和置顶小窗仍然有效。'}
                </span>
              </div>
              {notificationPermission === 'default' && (
                <button type="button" className="banner-action" onClick={onRequestNotifications}>
                  开启通知
                </button>
              )}
            </div>
          )}

          {mini.error && (
            <div className="dash-banner dash-banner-error" role="alert">
              <span className="banner-icon">
                <CircleAlert size={17} />
              </span>
              <div className="banner-copy">
                <strong>置顶小窗没有打开</strong>
                <span>{mini.error}</span>
              </div>
              <button
                type="button"
                className="banner-dismiss"
                aria-label="关闭提示"
                onClick={onDismissPipError}
              >
                <X size={15} />
              </button>
            </div>
          )}

          {captureError && (
            <div className="dash-banner dash-banner-error" role="alert">
              <span className="banner-icon">
                <CircleAlert size={17} />
              </span>
              <div className="banner-copy">
                <strong>捕获出现了一点问题</strong>
                <span>{captureError}</span>
              </div>
              <button
                type="button"
                className="banner-action"
                onClick={() => onExit()}
              >
                返回首页
              </button>
            </div>
          )}

          {mode === 'manual' ? (
            <section className="manual-card card">
              <div className="manual-visual" aria-hidden="true">
                <span className="manual-ring manual-ring-one" />
                <span className="manual-ring manual-ring-two" />
                <span className="manual-ring manual-ring-three" />
                <span className="manual-icon">
                  <Timer size={38} strokeWidth={1.5} />
                </span>
              </div>
              <div className="manual-copy">
                <span className="section-kicker">
                  <Radio size={13} />
                  MANUAL CLOCK
                </span>
                <h2>手动计时模式</h2>
                <p>
                  没有捕获屏幕，时钟由本机计时器从 00:00 开始驱动。适合游戏已经开始、或者暂时不想共享画面的情况；随时点击上方
                  <strong>“校准时钟”</strong> 填入当前游戏时间即可继续。
                </p>
                <ul className="manual-points">
                  <li>
                    <ShieldCheck size={14} />
                    不读取画面，不占用 OCR 资源
                  </li>
                  <li>
                    <LockKeyhole size={14} />
                    所有计算仍然只在本机完成
                  </li>
                  <li>
                    <BellRing size={14} />
                    提醒通道与实时捕获模式完全一致
                  </li>
                </ul>
              </div>
            </section>
          ) : null}

          {mode === 'manual' ? (
            <UpcomingPanel upcoming={upcoming} clockSeconds={clockSeconds} />
          ) : (
            <div className="lower-grid">
              <CapturePreview
                mode={mode}
                videoRef={videoRef}
                aspect={aspect}
                roi={roi}
                onRoiChange={setRoi}
                onRoiCommit={handleRoiCommit}
                status={status}
                onResync={resync}
                onResetRoi={handleResetRoi}
              />
              <UpcomingPanel upcoming={upcoming} clockSeconds={clockSeconds} />
            </div>
          )}
        </section>

        <EventsPanel
          rules={rules}
          onToggle={onToggleRule}
          onAdd={onAddCustom}
          onEdit={onEditRule}
          onDelete={onDeleteRule}
        />
      </main>

      <footer className="dash-footer">
        <span>
          <ShieldCheck size={13} />
          画面仅在本机内存中处理，不录制、不上传、不写盘
        </span>
        <span className="dash-footer-sep" />
        <span>提醒基于游戏时钟，不判断游戏内实际状态</span>
        <span className="dash-footer-sep" />
        <span>规则 {RULES_PATCH} · 标准模式</span>
      </footer>

      <ClockSyncDialog
        open={syncOpen}
        currentSeconds={clockSeconds}
        onSync={handleManualSync}
        onClose={() => setSyncOpen(false)}
      />
    </div>
  );
}
