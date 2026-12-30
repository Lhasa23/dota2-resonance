# Light Theme 首版 · 视觉与可访问性走查清单

- **日期**：2026-12-30
- **范围**：M1.5 全量浅色首版（首页、仪表盘、弹窗、Toast、Banner、PiP）
- **不在范围**：Dark/Light 切换、跟随系统、主题持久化（M4）

## 1. 设计令牌

- 颜色统一在 [`src/styles.css`](../src/styles.css) 的 `:root` 中定义，组件规则不直接写颜色字面量。
- 主界面与 PiP 共享的契约在 [`src/lib/theme.ts`](../src/lib/theme.ts)，PiP 在 [`src/hooks/useMiniPlayer.ts`](../src/hooks/useMiniPlayer.ts) 中独立注入浅色样式。
- 方向：暖白/纸感底色、深墨文字、铜金主强调；状态色为成功、警告、危险、信息。
- 8 个事件强调色从浅底重新校准，`ACCENT_HEX` 与 CSS `--color-event-*` 双向受测试约束。
- 捕获画面 letterbox 是唯一保留的深色区域（`--color-video`），不参与页面浅色审计。

## 2. 对比度审计

自动审计见 [`src/lib/theme.test.ts`](../src/lib/theme.test.ts)，使用 WCAG 相对亮度公式。以下为代表值（正文/次要文字/按钮/标签均按 AA 4.5:1 检查，非文字控件与焦点环按 3:1 检查）：

| 前景 / 背景 | 对比度 |
| --- | ---: |
| 正文 `#241f18` / 纸底 `#f2ebdd` | 13.79:1 |
| 正文 / 表面 `#fffaf1` | 15.73:1 |
| 次要文字 `#5e5547` / 纸底 | 6.18:1 |
| 弱化文字 `#6f6555` / 纸底 | 4.83:1 |
| 主强调 `#8a4b12` / 纸底 | 5.72:1 |
| 主强调 / 表面 | 6.52:1 |
| 主强调 / 强调浅底 `#f3e4cf` | 5.43:1 |
| 按钮文字 `#fffaf0` / 主强调 | 6.52:1 |
| 焦点环 `#0b5f8a` / 纸底 | 5.87:1 |
| 焦点环 / 表面 | 6.69:1 |
| 输入控件边框 `#96876f` / 表面 | 3.37:1 |
| 成功 / 成功浅底 | 5.77:1 |
| 警告 / 警告浅底 | 6.08:1 |
| 危险 / 危险浅底 | 5.87:1 |

事件强调色在纸底 / 表面上的对比度：

| 事件强调 | 色值 | 纸底 | 表面 |
| --- | --- | ---: | ---: |
| 琥珀 amber | `#8a4b08` | 5.73:1 | 6.53:1 |
| 翡翠 jade | `#116449` | 6.02:1 | 6.86:1 |
| 星紫 violet | `#5a3d9e` | 6.82:1 | 7.78:1 |
| 鎏金 gold | `#70540c` | 5.98:1 | 6.82:1 |
| 绯红 rose | `#962f57` | 6.23:1 | 7.11:1 |
| 青色 cyan | `#0b5e70` | 6.21:1 | 7.09:1 |
| 天蓝 sky | `#1b5790` | 6.29:1 | 7.18:1 |
| 赤焰 crimson | `#9c3029` | 6.17:1 | 7.04:1 |

## 3. 逐页 / 逐状态走查

- [x] 首页：品牌标识、主标题、主/次按钮、手动计时链接、合成仪表盘示意、特性卡、页脚。
- [x] 仪表盘：顶栏、时钟卡、下一提醒空状态、手动模式卡、捕获预览、接下来列表、提醒事件面板。
- [x] 捕获预览：浅色卡片与状态栏、深色 letterbox、ROI 边框/角点/标签/扫描线/提示、错误态与重试入口。
- [x] 接下来与提醒事件：首条强调、禁用事件（虚线边框 + “已暂停”文字 + 开关位置/`aria-checked`）、空状态、底部说明。
- [x] 弹窗：提醒设置、自定义事件、删除确认、校准时钟；背景遮罩、字段、分段选择、图标/颜色选择、错误提示。
- [x] Toast：普通/紧急状态、事件强调色、关闭按钮、进度条；多事件同秒仍逐条显示提示卡。
- [x] Banner：通知未开启、通知被拒绝、PiP 错误、捕获错误；有文字与图标，不只靠颜色。
- [x] PiP：独立文档中 `color-scheme: light`、纸感背景、时钟/下一提醒/列表/触发横幅、`prefers-reduced-motion`。
- [x] 焦点：`:focus-visible` 使用 3px 深蓝焦点环；输入框、按钮、开关、分段按钮均可键盘聚焦。
- [x] 状态不只靠颜色：状态文字、开关滑块位置与 `aria-checked`、暂停文字、错误文案和图标同时存在。
- [x] 动效：主文档与 PiP 均保留 `prefers-reduced-motion: reduce`，E2E 验证动画时长折叠。

## 4. 响应式走查

- E2E 在 **390 / 768 / 1280 / 1440** 宽度下检查首页、合成捕获仪表盘、手动仪表盘：
  - `documentElement.scrollWidth <= innerWidth + 1`；
  - 关键标题、按钮、标签、提示与列表文案无横向裁剪；
  - 页面主要面板背景为浅色，捕获视频 letterbox 除外。
- 截图见 [`docs/screenshots/landing.png`](screenshots/landing.png)、[`dashboard.png`](screenshots/dashboard.png)、[`alerts.png`](screenshots/alerts.png)、[`settings.png`](screenshots/settings.png)、[`custom-event.png`](screenshots/custom-event.png)、[`pip.png`](screenshots/pip.png)。
- 人工视觉复核以 1440×900 Chromium/Edge 截图与 390/768 全页 E2E 截图为依据；未做像素级视觉回归（不在 M1.5 范围）。

## 5. 自动化证据

- `src/lib/theme.test.ts`：token 同步、WCAG AA 对比度、焦点环、8 个事件强调色、颜色字面量集中约束。
- `src/components/Theme.test.tsx`：品牌 SVG 使用语义 token；首页 mock 事件色与 AA 强调色一致。
- `src/hooks/useMiniPlayer.test.ts`：PiP 注入样式为浅色、无旧深色字面量、包含 reduced-motion 规则。
- `scripts/e2e.mjs`：浅色面板审计、焦点环、reduced-motion、设置/自定义事件弹窗、Toast、PiP 对比度与 390–1440 响应式检查。

## 6. 结论与例外

- M1.5 DoD 范围内未发现未关闭的视觉阻塞项；浅色首版已完成。
- 例外：视频画面及 ROI 底层仍为深色（有意保留）；主题切换/跟随系统/持久化不在本里程碑，属于 M4。
- 真实 Dota 2 HUD 下的 OCR 与视觉可读性仍以 M2 实机矩阵为准，不能用合成演示或本清单替代实机验收。
