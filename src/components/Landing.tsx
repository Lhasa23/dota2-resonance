import {
  ArrowRight,
  BellRing,
  CircleAlert,
  CirclePlay,
  Hourglass,
  LockKeyhole,
  MousePointer2,
  ShieldCheck,
  Sparkles,
  WandSparkles,
  X,
} from 'lucide-react';
import { ACCENT_HEX, RULES_PATCH } from '../data/rules';
import type { SessionMode } from '../types';
import { Brand } from './Brand';

const MOCK_EVENTS = [
  { label: '野怪堆叠', color: ACCENT_HEX.amber },
  { label: '拉野控线', color: ACCENT_HEX.jade },
  { label: '强化神符', color: ACCENT_HEX.violet },
  { label: '智慧神龛', color: ACCENT_HEX.gold },
  { label: '莲花池', color: ACCENT_HEX.rose },
];

const FEATURES = [
  {
    icon: ShieldCheck,
    title: '纯本地识别',
    text: 'OCR 引擎随应用打包；捕获画面只在内存里处理，不上传，也不写入磁盘。',
  },
  {
    icon: Hourglass,
    title: '分事件提前量',
    text: '堆野与资源刷新前 20 秒、10 秒各提醒一次，拉线前 15 秒提醒一次；重叠事件合并播报。',
  },
  {
    icon: BellRing,
    title: '切到游戏也不漏',
    text: '合成提示音、中文语音和置顶小窗，多一层保障。',
  },
  {
    icon: WandSparkles,
    title: '节奏由你扩展',
    text: '五个内置标准模式事件，加上自定义单次或周期提醒，开关保存在本机。',
  },
];

export function Landing({
  onStart,
  busy,
  notice,
  onDismissNotice,
}: {
  onStart: (mode: SessionMode) => void;
  busy: boolean;
  notice: string | null;
  onDismissNotice: () => void;
}) {
  return (
    <div className="landing">
      <div className="landing-orb orb-one" aria-hidden="true" />
      <div className="landing-orb orb-two" aria-hidden="true" />
      <header className="landing-header">
        <Brand />
        <div className="landing-header-meta">
          <span className="meta-pill">
            <span className="meta-dot" />
            规则 {RULES_PATCH} · 标准模式
          </span>
          <span className="meta-pill meta-pill-quiet">
            <LockKeyhole size={13} />
            本地运行
          </span>
        </div>
      </header>

      <main className="landing-main">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-line" />
              DOTA 2 · MATCH CLOCK COMPANION
            </div>
            <h1>
              让每一次刷新，
              <br />
              <em>都踩在节拍上。</em>
            </h1>
            <p className="hero-lead">
              捕获你的 Dota 2 窗口，在浏览器本地读取游戏时钟。堆野与资源刷新前{' '}
              <strong>20 秒</strong>、<strong>10 秒</strong> 各提醒一次，拉线前{' '}
              <strong>15 秒</strong> 提醒一次。
            </p>

            {notice && (
              <div className="landing-notice" role="alert">
                <CircleAlert size={17} />
                <span>{notice}</span>
                <button type="button" onClick={onDismissNotice} aria-label="关闭提示">
                  <X size={15} />
                </button>
              </div>
            )}

            <div className="hero-actions">
              <button
                type="button"
                className="btn btn-primary btn-capture"
                onClick={() => onStart('capture')}
                disabled={busy}
              >
                <span className="rec-dot" aria-hidden="true" />
                <span className="btn-label">
                  <strong>{busy ? '等待选择窗口…' : '捕获 Dota 2 窗口'}</strong>
                  <small>开始实时计时</small>
                </span>
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => onStart('demo')}>
                <CirclePlay size={23} strokeWidth={1.7} />
                <span className="btn-label">
                  <strong>合成演示</strong>
                  <small>无需游戏画面</small>
                </span>
              </button>
            </div>

            <div className="hero-aux">
              <button type="button" className="text-link" onClick={() => onStart('manual')}>
                不捕获画面？<span>手动计时</span>
                <ArrowRight size={14} />
              </button>
              <span className="hero-hint">
                <MousePointer2 size={13} />
                共享选择器里选 Dota 2 窗口，推荐无边框窗口模式
              </span>
            </div>
          </div>

          <div className="hero-visual" aria-hidden="true">
            <div className="mock-frame">
              <div className="mock-top">
                <span className="mock-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="mock-title">RESONANCE · LIVE</span>
                <span className="mock-local">
                  <LockKeyhole size={11} />
                  LOCAL OCR
                </span>
              </div>

              <div className="mock-clock-row">
                <div className="mock-clock-block">
                  <span className="mock-label">对局时钟 / MATCH CLOCK</span>
                  <div className="mock-clock">05:50</div>
                  <span className="mock-phase">游走期 · 演示画面</span>
                </div>
                <div className="mock-next accent-violet">
                  <span className="mock-next-kicker">
                    <span className="pulse-dot" />
                    下一提醒
                  </span>
                  <div className="mock-next-count">
                    <strong>00:10</strong>
                    <span>后</span>
                  </div>
                  <span className="mock-next-title">强化神符</span>
                  <small>06:00 刷新 · 提前 10 秒</small>
                </div>
              </div>

              <div className="mock-timeline">
                <div className="mock-track" />
                <div className="mock-node mock-node-done">
                  <span className="mock-node-dot" />
                  <span>05:40</span>
                  <small>20s 已提醒</small>
                </div>
                <div className="mock-node mock-node-now accent-violet">
                  <span className="mock-node-dot" />
                  <span>05:50</span>
                  <small>10s 提醒中</small>
                </div>
                <div className="mock-node">
                  <span className="mock-node-dot" />
                  <span>06:00</span>
                  <small>神符刷新</small>
                </div>
              </div>

              <div className="mock-alert accent-violet">
                <span className="mock-alert-icon">
                  <Sparkles size={21} />
                </span>
                <div className="mock-alert-copy">
                  <strong>10 秒后 · 强化神符</strong>
                  <p>神符将在河道两处随机一侧出现，提前布控视野。</p>
                </div>
                <span className="mock-alert-tag">10s</span>
              </div>

              <div className="mock-events">
                {MOCK_EVENTS.map((event) => (
                  <span className="mock-event" key={event.label}>
                    <i style={{ background: event.color }} />
                    {event.label}
                  </span>
                ))}
              </div>

              <div className="mock-foot">
                <span>分事件提前量</span>
                <span>100% 本地处理</span>
                <span>无画面上传</span>
              </div>
            </div>
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
          </div>
        </section>

        <section className="feature-row" aria-label="核心特性">
          {FEATURES.map((feature) => {
            const FeatureIcon = feature.icon;
            return (
              <article className="feature-card" key={feature.title}>
                <span className="feature-icon">
                  <FeatureIcon size={20} strokeWidth={1.8} />
                </span>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </article>
            );
          })}
        </section>

        <footer className="landing-foot">
          <div className="foot-note">
            <span className="note-badge">{RULES_PATCH}</span>
            <p>
              规则已按 2026-12-29
              的标准模式核对。应用不读取游戏内存、不注入客户端，只根据游戏时钟给出提醒；是否真的拉了野、拉到了兵或采到莲花，仍由你判断。
            </p>
          </div>
          <span className="foot-local">
            <span className="note-dot" />
            Chrome / Edge · 画面只在本机处理
          </span>
        </footer>
      </main>
    </div>
  );
}
