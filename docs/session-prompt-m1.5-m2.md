# 新 Session Prompt · M1.5 + M2

把下面代码块中的内容整段复制到新 session 即可。

```text
请接手「遗迹回响」项目，依次完成 M1.5（Light Theme 首版）和 M2（真实环境 Beta 验证）。

## 工作区与仓库

- 项目目录：H:\Entertainment\EGame\era\dota2-resonance
- Git：当前在 main 分支，origin 已配置为 git@github.com:Lhasa23/dota2-resonance.git；接手时先执行 git pull --ff-only，确认工作区干净。除非我明确阻止，否则完成后提交到 main 并 push 到 origin（不要 force push，不要重写历史）。
- 当前基线（以 git 历史为准）：M1 已完成，M1 功能基线提交为 3e8bd65，接手时以 origin/main 最新提交为准；127 个单测/组件/Hook 测试通过（11 个测试文件），7 个 headless Chrome E2E 通过；覆盖率门禁为 语句 ≥90% / 分支 ≥85% / 函数 ≥90% / 行 ≥90%，实际约 语句 96.09% / 分支 92.07% / 函数 100% / 行 98.24%（统计范围是 5 个核心 lib 文件和 useOcrClock、useMiniPlayer 两个 Hook，不是全仓）。
- 技术栈：React 19 + TypeScript 7 + Vite 8 + Vitest + jsdom + Testing Library + Biome + playwright-core；OCR 为 Tesseract.js，Worker/WASM/模型都在 public/vendor 与 public/tessdata，运行时不得访问外网。
- 本地运行：双击 start.bat（需要 Node.js 20.19+ 或 22.12+），或 npm run dev / npm run build && npm run serve；默认地址 http://127.0.0.1:4173/。
- E2E：npm run e2e 会自动启动 server.mjs 到 127.0.0.1:4181，不需要手动起服务；APP_URL 可复用外部服务；失败产物在 artifacts/e2e（截图 + trace）。
- 先读这些文件：
  1. docs/roadmap.md —— M1.5 与 M2 的原始范围与 DoD（以其为准，本 prompt 是摘要）
  2. docs/m1-review-2026-12-30.md —— 已修复项与仍未处理的审查发现
  3. README.md、src/lib/clockTracker.ts、src/hooks/useOcrClock.ts、src/lib/ocr.ts、src/styles.css
  4. scripts/e2e.mjs、vite.config.ts、biome.json、.github/workflows/ci.yml

## 已完成的 M1（不要回退）

- 赛前倒计时 → 正计时状态机（idle / acquiring / pregame / locked），低置信度门槛 35，灰度回退与更长 OCR 空档下的新对局清空标记已修复。
- Modal 焦点只初始化一次、焦点陷阱与关闭恢复；远未来提醒按规则合并；PiP 竞态保护；OCR 实时读数移出 live region；设置重置语义统一；customRules 共享校验；storage 单测；Biome、engines、覆盖率门禁、CI 工作流。
- I-01 的真实验收仍属于 M2，不能把合成演示 E2E 当作真实客户端验收。

## 任务 A：M1.5 · Light Theme 首版

目标：把整套 UI 从当前 Dark-only 改为完整的 Light Theme；只做“浅色首版”，不做主题切换（Dark/Light 切换、跟随系统、主题持久化属于 M4，不要提前实现）。

必须做到：
1. 建立语义化颜色 token（背景/表面/浮层/边框/正文/次要文字/强调/成功/警告/危险/焦点环等），替换 styles.css 和组件里的硬编码深色；目标是暖白/纸感底色、深墨文字、铜金主强调，保留品牌「遗迹回响」的质感。
2. 全量页面改版：首页、仪表盘、时钟卡、捕获预览容器、接下来、事件面板、自定义事件/设置/确认/校准弹窗、Toast、Banner、空状态、错误态、hover/focus/disabled/开关/ROI。捕获预览中的视频画面可以保留深色 letterbox 以保证游戏画面清晰。
3. PiP 的样式是在 useMiniPlayer.ts 中独立注入的，必须同步改为浅色并验证可读性。
4. 浅色下重新校准 8 个事件强调色，保证正文/次要文字/按钮/强调标签对比度满足 WCAG AA；焦点环必须清晰可见；状态不能只靠颜色区分；保留 prefers-reduced-motion。
5. 验证 390 / 768 / 1280 / 1440 宽度无横向溢出和明显文字截断；用 http://127.0.0.1:4173/ 更新 docs/screenshots/ 截图与 README；E2E 选择器不能依赖具体主题色。
6. 不改变业务规则和状态机；除视觉所需的 class/DOM 调整外不重构功能。优先新增/更新测试来约束行为：组件测试、对比度/可访问性检查、响应式 E2E。
7. 完成后运行 npm run lint、npm run typecheck、npm run test:coverage、npm run build 和 npm run e2e；截图脚本 node scripts/screenshots.mjs 需要可用的本地服务或先启动 server。

M1.5 验收：首页/仪表盘/所有弹窗/Toast/Banner/PiP 均为 Light Theme，无旧深色残留（视频 letterbox 除外）；对比度审计通过；390/768/1280/1440 无溢出；现有测试与 7 个 E2E 全部通过；截图更新；README 与路线图状态更新；以 RED → GREEN 小步提交。

## 任务 B：M2 · 真实环境 Beta 验证

目标：证明应用在真实 Dota 2 + 真实后台条件下可靠，建立可量化质量基线。

先判断本环境是否能用真实 Dota 2 客户端（Windows、Chrome/Edge、可捕获游戏窗口）。如果可用，直接按下面矩阵实测并记录结果；如果不可用，先完成所有可准备的自动化/脚本/测试矩阵/记录模板，然后明确停下来把需要我在本机执行的步骤发给我，不能编造或把合成演示结果写成实机结论，也不要在没有实测时把 M2 标成完成。

必须覆盖：
1. 真实捕获矩阵：Windows 10/11 + 最新 Chrome/Edge；Dota 2 无边框窗口、窗口化、独占全屏（记录哪些可用/不可用）；赛前倒计时 → 号角 → 第一波兵线的完整切换（I-01，用至少 3 种开始捕获时机）；16:9/16:10/21:9；1920×1080、2560×1440、4K；Windows 缩放 100%–150%；单屏/双屏；HUD 缩放与 Dota Plus 样式；默认 ROI 与手动重选；窗口遮挡、最小化、暂停、恢复、结束共享、换对局。
2. 后台长时：切到 Dota 2、最小化浏览器、PiP 开/关各连续 ≥30 分钟；至少 3 场真实对局；记录每轮 OCR 时间戳/读数、提醒实际时刻、相对游戏时钟延迟、漏报/误报；验证系统睡眠/唤醒、浏览器节流、Dota 暂停/继续、新对局重新同步。若发现隐藏标签页拖慢 OCR，给出明确产品约束（例如必须开启 PiP）或改进方案，并更新 UI/README/测试。
3. 提醒通道矩阵：通知权限默认/允许/拒绝/被系统勿扰或 Focus Assist 拦截；PiP 开启/关闭；音频输出/静音；系统有/无中文 TTS 声音；多事件同秒触发的合并行为。
4. 性能与质量指标：OCR 单轮耗时、提醒延迟 p50/p95、漏报/误报次数、CPU、浏览器内存增长、Tesseract 首次加载时间。目标建议：正常对局中 20s/10s 提醒漏报 0 次、提醒延迟 p95 ≤2 秒；用实测校准阈值并写进报告。
5. 回归资产：把测试矩阵、HUD 参考样本（注意授权范围，不要提交来源不明的版权图片）、问题清单与复现步骤固化；能自动化的 getDisplayMedia 生命周期进入 E2E；把 M2 实测结果写到 docs/m2-validation-report.md（含环境、日期、矩阵、结果、失败案例与处置结论）。
6. M1 遗留项：CI 的 Windows E2E 尚未在 GitHub runner 实际跑过（M1-R7），push 后检查 workflow 产物；如发现 runner 缺少 PiP/捕获能力，修正 workflow（例如 setup-chrome 提供 CHROME_PATH）或注明环境限制。
7. 过程中发现任何缺陷，遵循 TDD：先写失败测试并提交 RED，再最小修复得到 GREEN；单文件分支覆盖率保持 ≥86%，整体不低于 85%，尽量不回退现有门禁。不要顺手扩大范围到 M3/M4/M5（不做 Roshan 自动追踪、录屏、桌面壳、Dark/Light 切换、新角色预设等）。

## 工程约束与交付

- 所有用户可见改动使用中文；本地优先、不上传画面、不引入远程依赖或分析服务；不读取/注入 Dota 2 内存，不修改游戏。
- 不改变已有行为的重构必须保持现有测试通过；正式结论必须由代码/测试/实测记录支撑。
- 每个里程碑结束时给出：改动摘要、测试/实测证据、未解决风险、下一步建议。
- M1.5 完成并提交后再开始 M2；M2 的真实对局实测可能需要我配合，遇到需要我操作时一次性给出清晰步骤、预期结果和需要记录的数据，等我返回结果后继续。
- 完成并验证后提交到 main 并 push 到 origin；如果只能完成一部分，明确报告已完成/未完成项与原因，不要用“应该可以”代替验证结果。

开始前请先回复：你读到的当前基线、M1.5 的改动计划、M2 是否需要我做真实对局测试，以及本轮你能独立完成到哪一步。
```
