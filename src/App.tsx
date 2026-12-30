import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Dashboard, type MiniStatus } from './components/Dashboard';
import { Landing } from './components/Landing';
import { RuleDialog } from './components/RuleDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { DEFAULT_ALERT_SETTINGS, LEAD_TIMES } from './data/rules';
import { useMiniPlayer } from './hooks/useMiniPlayer';
import { playAlertChime, speakAlert, stopSpeech, unlockAudio } from './lib/audio';
import { emitDiagnostic } from './lib/diagnostics';
import { ensureOcrWorker } from './lib/ocr';
import { DEMO_START_SECONDS, dueAlerts } from './lib/schedule';
import { buildSpeechText } from './lib/speech';
import { loadState, saveState } from './lib/storage';
import { formatGameClock, parseClockText } from './lib/time';
import type { AlertSettings, SessionMode, TimerRule } from './types';

type RuleDialogState = { mode: 'add' } | { mode: 'edit'; rule: TimerRule } | null;

function getDemoStartSeconds(): number {
  if (typeof window === 'undefined') return DEMO_START_SECONDS;
  const raw = new URLSearchParams(window.location.search).get('demo');
  if (!raw) return DEMO_START_SECONDS;
  const parsed = parseClockText(raw);
  if (parsed !== null && parsed >= 0) return parsed;
  return DEMO_START_SECONDS;
}

function getDemoPregameSeconds(): number {
  if (typeof window === 'undefined') return 0;
  const raw = new URLSearchParams(window.location.search).get('pregame');
  if (!raw) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(30, Math.floor(value));
}

export default function App() {
  const [restored] = useState(loadState);
  const [rules, setRules] = useState<TimerRule[]>(restored.rules);
  const [settings, setSettings] = useState<AlertSettings>(restored.settings);
  const [sessionMode, setSessionMode] = useState<SessionMode | null>(null);
  const [sessionId, setSessionId] = useState(0);
  const [captureStream, setCaptureStream] = useState<MediaStream | null>(null);
  const [clockSeconds, setClockSeconds] = useState<number | null>(null);
  const [ruleDialog, setRuleDialog] = useState<RuleDialogState>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TimerRule | null>(null);
  const [landingNotice, setLandingNotice] = useState<string | null>(null);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [demoStartSeconds] = useState(getDemoStartSeconds);
  const [demoPregameSeconds] = useState(getDemoPregameSeconds);
  const firedKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    saveState(rules, settings);
  }, [rules, settings]);

  const mini = useMiniPlayer({ clockSeconds, rules, settings });
  const {
    close: closeMini,
    toggle: toggleMini,
    flash: flashMini,
    dismissError: dismissMiniError,
    open: miniOpen,
    supported: miniSupported,
    error: miniError,
  } = mini;

  const beginSession = useCallback(
    (mode: SessionMode, stream: MediaStream | null = null) => {
      firedKeys.current = new Set();
      setCaptureStream(stream);
      setClockSeconds(null);
      setLandingNotice(null);
      stopSpeech();
      closeMini();
      setSessionId((value) => value + 1);
      setSessionMode(mode);
    },
    [closeMini],
  );

  const finishSession = useCallback(
    (notice?: string) => {
      firedKeys.current = new Set();
      stopSpeech();
      closeMini();
      setClockSeconds(null);
      setCaptureStream(null);
      setSessionId((value) => value + 1);
      setSessionMode(null);
      setRuleDialog(null);
      setSettingsOpen(false);
      setDeleteTarget(null);
      setLandingNotice(notice ?? null);
    },
    [closeMini],
  );

  const handleExit = useCallback(
    (notice?: string) => {
      finishSession(notice);
    },
    [finishSession],
  );

  const handleGameStart = useCallback(() => {
    // A stabilised post-horn clock means a fresh match. Drop any keys
    // from the previous match so early 00:xx reminders are never suppressed.
    firedKeys.current = new Set();
    stopSpeech();
  }, []);

  const startCapture = useCallback(async () => {
    if (captureBusy) return;
    setLandingNotice(null);
    unlockAudio();
    void ensureOcrWorker().catch(() => undefined);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setLandingNotice(
        '当前浏览器不支持窗口捕获。请使用最新版 Chrome 或 Edge，并通过本地 http 服务打开本应用。',
      );
      return;
    }
    setCaptureBusy(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        // OCR only needs a new frame about once per second. Keeping capture at
        // a low frame rate avoids competing with the game for GPU/CPU time.
        video: { frameRate: { ideal: 2, max: 5 } },
        audio: false,
      });
      if (stream.getVideoTracks().length === 0) {
        for (const track of stream.getTracks()) track.stop();
        setLandingNotice('没有获取到视频轨道，请重新选择 Dota 2 窗口。');
        return;
      }
      beginSession('capture', stream);
    } catch (error) {
      const name =
        error instanceof DOMException
          ? error.name
          : typeof error === 'object' && error !== null && 'name' in error
            ? String((error as { name: unknown }).name)
            : '';
      if (name === 'NotAllowedError' || name === 'AbortError') {
        setLandingNotice('已取消窗口选择。再次点击按钮，在弹窗中选择 Dota 2 窗口即可。');
      } else if (name === 'SecurityError') {
        setLandingNotice(
          '浏览器阻止了画面捕获。请通过本地 http 地址打开应用，不要直接双击 HTML 文件。',
        );
      } else {
        setLandingNotice(
          `无法开始屏幕捕获：${error instanceof Error ? error.message : '未知错误'}`,
        );
      }
    } finally {
      setCaptureBusy(false);
    }
  }, [beginSession, captureBusy]);

  const handleStart = useCallback(
    (mode: SessionMode) => {
      if (mode === 'capture') {
        void startCapture();
        return;
      }
      unlockAudio();
      if (mode === 'demo') void ensureOcrWorker().catch(() => undefined);
      beginSession(mode);
    },
    [beginSession, startCapture],
  );

  const handleToggleRule = useCallback((id: string) => {
    setRules((previous) =>
      previous.map((rule) => (rule.id === id ? { ...rule, enabled: !rule.enabled } : rule)),
    );
  }, []);

  const handleSaveRule = useCallback((rule: TimerRule) => {
    setRules((previous) => {
      const exists = previous.some((item) => item.id === rule.id);
      return exists
        ? previous.map((item) => (item.id === rule.id ? rule : item))
        : [...previous, rule];
    });
    setRuleDialog(null);
  }, []);

  const confirmDelete = useCallback(() => {
    if (!deleteTarget) return;
    setRules((previous) => previous.filter((rule) => rule.id !== deleteTarget.id));
    setDeleteTarget(null);
  }, [deleteTarget]);

  const handleSettingsChange = useCallback((patch: Partial<AlertSettings>) => {
    setSettings((previous) => ({ ...previous, ...patch }));
  }, []);

  const handleResetSettings = useCallback(() => {
    setSettings({ ...DEFAULT_ALERT_SETTINGS });
  }, []);

  // The single place where a game-clock value is turned into reminders.
  useEffect(() => {
    if (sessionMode === null || clockSeconds === null) return;
    const due = dueAlerts(rules, clockSeconds, {
      alertAtEvent: settings.alertAtEvent,
      leadTimes: LEAD_TIMES,
    });
    const fresh = due.filter((alert) => !firedKeys.current.has(alert.key));
    if (fresh.length === 0) return;
    for (const alert of fresh) firedKeys.current.add(alert.key);
    emitDiagnostic({
      type: 'alerts',
      at: Date.now(),
      gameClock: clockSeconds,
      hidden: document.hidden,
      pipOpen: miniOpen,
      channels: { ...settings },
      alerts: fresh.map((alert) => ({
        key: alert.key,
        title: alert.title,
        lead: alert.lead,
        remaining: alert.remaining,
        eventTime: alert.eventTime,
        alertTime: alert.alertTime,
      })),
    });

    const smallestLead = Math.min(...fresh.map((alert) => alert.lead));
    if (settings.sound) playAlertChime(smallestLead);
    if (settings.voice) {
      const speechText = buildSpeechText(fresh);
      if (speechText) speakAlert(speechText);
    }

    if (miniOpen) flashMini(fresh);
  }, [clockSeconds, rules, settings, sessionMode, flashMini, miniOpen]);

  useEffect(() => {
    const base = '遗迹回响 · Dota 2 节奏提醒';
    if (sessionMode !== null) {
      document.title = `${clockSeconds !== null ? formatGameClock(clockSeconds) : '等待时钟'} · 对局中 · 遗迹回响`;
    } else {
      document.title = base;
    }
  }, [sessionMode, clockSeconds]);

  const miniStatus: MiniStatus = {
    supported: miniSupported,
    open: miniOpen,
    error: miniError,
    toggle: toggleMini,
  };

  return (
    <>
      {sessionMode === null ? (
        <Landing
          onStart={handleStart}
          busy={captureBusy}
          notice={landingNotice}
          onDismissNotice={() => setLandingNotice(null)}
        />
      ) : (
        <Dashboard
          key={sessionId}
          mode={sessionMode}
          initialStream={captureStream}
          demoStartSeconds={demoStartSeconds}
          demoPregameSeconds={demoPregameSeconds}
          rules={rules}
          settings={settings}
          clockSeconds={clockSeconds}
          onClockChange={setClockSeconds}
          onGameStart={handleGameStart}
          onToggleRule={handleToggleRule}
          onAddCustom={() => setRuleDialog({ mode: 'add' })}
          onEditRule={(rule) => setRuleDialog({ mode: 'edit', rule })}
          onDeleteRule={setDeleteTarget}
          onOpenSettings={() => setSettingsOpen(true)}
          onExit={handleExit}
          mini={miniStatus}
          onDismissPipError={dismissMiniError}
        />
      )}

      <RuleDialog
        open={ruleDialog !== null}
        initialRule={ruleDialog?.mode === 'edit' ? ruleDialog.rule : null}
        onSave={handleSaveRule}
        onClose={() => setRuleDialog(null)}
      />

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        onChange={handleSettingsChange}
        onReset={handleResetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除自定义事件？"
        message={
          deleteTarget
            ? `「${deleteTarget.title}」会从提醒列表中移除，之后不会再触发它。内置事件不受影响。`
            : ''
        }
        confirmLabel="删除事件"
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </>
  );
}
