import {
  BellRing,
  Check,
  ExternalLink,
  Mic,
  RotateCcw,
  TimerReset,
  Volume2,
  Zap,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { LEAD_TIMES, RULES_PATCH } from '../data/rules';
import type { AlertSettings } from '../types';
import { Modal } from './Modal';

type PermissionState = NotificationPermission | 'unsupported';

function SettingRow({
  icon,
  title,
  description,
  checked,
  onChange,
  disabled = false,
  note,
  noteTone = 'normal',
}: {
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  note?: string;
  noteTone?: 'normal' | 'warning';
}) {
  return (
    <div className={`setting-row ${disabled ? 'is-disabled' : ''}`}>
      <span className="setting-icon">{icon}</span>
      <div className="setting-copy">
        <strong>{title}</strong>
        <p>{description}</p>
        {note && <span className={`setting-note setting-note-${noteTone}`}>{note}</span>}
      </div>
      <button
        type="button"
        className="switch"
        role="switch"
        aria-checked={checked}
        aria-label={`${title}：${checked ? '已开启' : '已关闭'}`}
        disabled={disabled}
        onClick={onChange}
      >
        <span />
      </button>
    </div>
  );
}

export function SettingsDialog({
  open,
  settings,
  permission,
  onChange,
  onReset,
  onClose,
}: {
  open: boolean;
  settings: AlertSettings;
  permission: PermissionState;
  onChange: (patch: Partial<AlertSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  let permissionNote = '打开后会请求浏览器通知权限；只有页面不在前台时才会弹系统通知。';
  let permissionTone: 'normal' | 'warning' = 'normal';
  if (permission === 'granted') {
    permissionNote = '已授权：切换到 Dota 2 后，浏览器会弹出系统通知。';
  } else if (permission === 'denied') {
    permissionNote = '权限被拒绝：请点击地址栏左侧的站点设置图标，将“通知”改为允许。';
    permissionTone = 'warning';
  } else if (permission === 'unsupported') {
    permissionNote = '当前浏览器不支持系统通知；提示音、语音和置顶小窗仍可使用。';
    permissionTone = 'warning';
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="提醒设置"
      eyebrow="ALERT DELIVERY"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-quiet reset-settings-btn" onClick={onReset}>
            <RotateCcw size={14} />
            恢复默认选项
          </button>
          <button type="button" className="btn btn-primary btn-compact" onClick={onClose}>
            <Check size={16} />
            完成
          </button>
        </>
      }
    >
      <div className="settings-stack">
        <section className="settings-section" aria-label="提醒节奏">
          <div className="settings-section-head">
            <h3>提醒节奏</h3>
            <span className="settings-rule-chip">
              <TimerReset size={13} />
              所有事件共用
            </span>
          </div>
          <div className="lead-summary">
            <div className="lead-pills">
              {LEAD_TIMES.map((lead, index) => (
                <span key={lead} className={`lead-big ${index === 1 ? 'lead-big-urgent' : ''}`}>
                  <strong>{lead}</strong>
                  <small>秒前</small>
                </span>
              ))}
              <span className="lead-big lead-big-event">
                <strong>0</strong>
                <small>事件时刻（可选）</small>
              </span>
            </div>
            <p>
              每个事件固定在触发前 20 秒与 10 秒各提醒一次；两个时间点只间隔 10 秒，因此 20
              秒提醒不会拖到 10 秒提醒之后才出现。
            </p>
          </div>
          <SettingRow
            icon={<Zap size={18} />}
            title="事件时刻再提醒一次"
            description="在神符、神龛、莲花池、堆野或拉线真正到达时间点时，再加一次“现在”提醒。"
            checked={settings.alertAtEvent}
            onChange={() => onChange({ alertAtEvent: !settings.alertAtEvent })}
            note="默认关闭；开启后每个事件的提醒次数从 2 次变为 3 次，重叠事件仍会合并播报。"
          />
        </section>

        <section className="settings-section" aria-label="提醒通道">
          <div className="settings-section-head">
            <h3>提醒通道</h3>
            <span className="settings-version">多通道同时生效</span>
          </div>
          <div className="settings-list">
            <SettingRow
              icon={<Volume2 size={18} />}
              title="合成提示音"
              description="20 秒用“叮咚”双音，10 秒用“叮”单音提示；无需联网或音频文件。"
              checked={settings.sound}
              onChange={() => onChange({ sound: !settings.sound })}
            />
            <SettingRow
              icon={<Mic size={18} />}
              title="中文语音播报"
              description="使用系统自带中文语音，简短朗读事件简称与剩余秒数；多事件合并为一句，没有中文语音包时会自动跳过。"
              checked={settings.voice}
              onChange={() => onChange({ voice: !settings.voice })}
            />
            <SettingRow
              icon={<BellRing size={18} />}
              title="系统通知"
              description="切到 Dota 2 或最小化浏览器后，用系统通知弹出提醒；多个事件合并成一条。"
              checked={settings.notifications}
              onChange={() => onChange({ notifications: !settings.notifications })}
              disabled={permission === 'unsupported'}
              note={permissionNote}
              noteTone={permissionTone}
            />
          </div>
        </section>

        <section className="settings-section settings-about" aria-label="规则与隐私">
          <div className="settings-section-head">
            <h3>规则与隐私</h3>
            <span className="settings-rule-chip">标准模式 · {RULES_PATCH}</span>
          </div>
          <ul className="settings-facts">
            <li>只读取共享窗口里的游戏时钟，不读取内存、不注入客户端，也不保存捕获画面。</li>
            <li>规则按 2026-12-29 的标准模式核对；“是否拉成功、是否采到”不由本应用判断。</li>
            <li>自定义事件、开关和提醒设置只保存在当前浏览器的本地存储中。</li>
          </ul>
          <div className="settings-links">
            <a href="https://www.dota2.com/patches/7.42a" target="_blank" rel="noreferrer">
              Valve 7.42a 补丁说明
              <ExternalLink size={12} />
            </a>
            <a href="https://dotasense.com/guides/rune-spawns" target="_blank" rel="noreferrer">
              DotaSense 神符与神龛时间
              <ExternalLink size={12} />
            </a>
            <a href="https://dotasense.com/guides/lotus-pool" target="_blank" rel="noreferrer">
              DotaSense 莲花池时间
              <ExternalLink size={12} />
            </a>
          </div>
        </section>
      </div>
    </Modal>
  );
}
