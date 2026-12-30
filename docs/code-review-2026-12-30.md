# Code Review · 遗迹回响

- **日期**：2026-12-30
- **范围**：核心调度、时钟追踪、OCR、React 状态与生命周期、提醒分发、持久化、PiP、本地静态服务、测试与 E2E
- **基线**：`npm test` 49/49 通过；`npm run build` 通过；现有 E2E 6/6 通过
- **方法**：通读关键文件 + 两个针对性的浏览器复现 + 测试/实现对照
- **说明**：本次只做 review 和记录，没有修改业务代码

## 结论

核心思路和纯函数层是扎实的，但**不建议把当前版本当作“可以放心在实战里用”的完成品**。本轮确认了两个现有测试没有覆盖的缺陷：一个会直接破坏自定义事件/设置弹窗的输入体验，另一个会让远期的自定义提醒从“下一提醒”里消失；此外，主场景（切到 Dota 2 后标签页隐藏）没有自动化验证，OCR 首次锁定和推进容错也偏激进。

另外，你指出的 TDD 问题成立：这不是 TDD，而是“先实现、后补测试”的 test-after development。测试数量和通过率不能替代这个事实，Modal 焦点缺陷正是这个流程缺口的直接结果。

## 问题总览

| # | 严重度 | 问题 | 状态 |
| --- | --- | --- | --- |
| 1 | 高 | 会话进行中打开弹窗，时钟每次推进都会重置焦点，打断输入 | 已复现 |
| 2 | 中 | 1 小时之外的自定义事件不会出现在“下一提醒”/“接下来”/PiP | 已复现 |
| 3 | 中 | 首次 OCR 读数无确认、无置信度门槛；前进容差过宽，误读可能锁定错误时钟 | 代码审查 / 风险 |
| 4 | 中（验证缺口） | 真正的后台运行 + 真实游戏窗口捕获从未被测试覆盖 | 未验证 |
| 5 | 低 | PiP 打开请求没有并发保护，快速双击或退出会话时存在竞态 | 代码审查 |
| 6 | 低 | 可访问性：OCR 实时读数在 live region 内高频更新、ROI 仅指针可操作、Modal 无焦点陷阱/焦点恢复 | 代码审查 |
| 7 | 低（流程） | 缺少 UI/Hook/调度分发测试；E2E 与 OCR 加载时间耦合；没有 git/CI/覆盖率 | 流程与测试设计 |
| 8 | 低（维护） | 死代码、重复校验规则、过期注释、缺少 lint/engines 约束 | 代码审查 |

---

## 1. 高：弹窗打开时，时钟每次推进都会重置焦点

**位置**

- [`src/components/Modal.tsx:24-47`](../src/components/Modal.tsx#L24-L47)
- [`src/App.tsx:381-410`](../src/App.tsx#L381-L410)
- [`src/components/Dashboard.tsx:430-435`](../src/components/Dashboard.tsx#L430-L435)

**复现**

1. 手动计时模式，时钟每秒推进。
2. 打开“添加自定义事件”，焦点移到“提醒备注”。
3. 等待 1.6 秒后，`document.activeElement` 的 placeholder 变成了 **“例如：肉山、赏金符、我的节奏”**（事件名称输入框）；随后输入的 `AB` 没有写入备注框。
4. 打开“提醒设置”，等待 1.3 秒后，焦点落在 `button.modal-close`（右上角关闭按钮）。

**原因**

- `Modal` 把 `onClose` 放进 effect 依赖。`App`/`Dashboard` 传入的是内联箭头函数，每次父组件渲染都是新引用。
- 会话进行中父组件会随时钟更新而重渲染（OCR 约 2–3Hz、手动模式 1Hz）；于是 effect 反复清理并重新执行。
- 重新执行时重建 30ms 的 `focusTimer`，再次对 `[data-autofocus]` / 第一个 input / 第一个 button 调用 `focus()`；同时还会反复解绑/绑定 keydown、恢复并再次设置 `body.overflow`。

**影响**

用户在会话中编辑自定义事件时，备注、时间等输入会被反复打断；设置弹窗里按空格可能作用到被重新聚焦的关闭按钮。E2E 的 `.fill()` 在一次动作里完成，所以覆盖不到这个真实交互问题。

**修复方向**

- 把 effect 拆开，并把“打开时的初始化”与“持久监听”分离：焦点只在 `open` 从 false 变为 true 时设置一次；`onClose` 放 ref，`Escape` 监听只绑定一次。
- 增加焦点陷阱，关闭时恢复到触发元素（可考虑直接使用原生 `<dialog>` 和 `showModal()`）。
- 不要依赖调用方“碰巧”传入稳定回调；这类生命周期 effect 不应把易变的回调作为重建条件。

**应补的测试（先写，见红）**

- RTL + fake timers：渲染弹窗，聚焦第二个输入框，模拟父组件时钟 tick / `onClose` 引用变化，推进计时器，断言 `activeElement` 不变。
- E2E：手动模式下打开自定义事件，聚焦备注，等待 1.5 秒后键入，断言内容进入备注框；设置弹窗内焦点不被重置。

---

## 2. 中：1 小时之外的事件从“下一提醒”中消失

**位置**

- [`src/lib/schedule.ts:127-131`](../src/lib/schedule.ts#L127-L131)（`horizon` 默认 3600 秒）
- [`src/components/Dashboard.tsx:194-200`](../src/components/Dashboard.tsx#L194-L200)
- [`src/hooks/useMiniPlayer.ts:118-125`](../src/hooks/useMiniPlayer.ts#L118-L125)
- [`src/components/ClockCard.tsx:88-97`](../src/components/ClockCard.tsx#L88-L97)（空状态文案）

**复现**

手动模式时钟 00:02，关闭全部 5 个内置事件，添加一个启用中的单次自定义事件“远未来事件”，首次触发时间 `02:00:00`（距当前约 2 小时）：

- 时钟卡片显示：**“当前没有待触发的提醒 / 在右侧开启至少一个事件，或添加自定义提醒。”**
- “接下来”为空；
- 事件卡片本身显示“单次 · 120:00”，说明规则已经创建成功。

**原因**

`upcomingAlerts` 只在 `[now + 1, now + horizon]` 内收集事件，调用方没有传更大的 horizon，默认只有 1 小时。真正到期时 `dueAlerts` 不依赖这个 horizon，所以提醒会触发，但用户在此之前看到的倒计时是错的/空的；文案还会误导用户“去开启事件”。

**影响**

未来的单次提醒（例如 1.5 小时后的肉山/活动目标）在最后 1 小时之前完全不可见；PiP 同样显示“近期没有待触发提醒”。内置事件最多 7 分钟周期，所以不受影响，这也是现有测试没发现的原因。

**修复方向**

- 不要用一个全局 1 小时时间窗来找“下一条”：对每个启用规则分别取接下来若干条提醒，再做 k 路合并。这样既能看到 10 小时后的单次事件，也不会为 10 秒周期的自定义事件生成数万条候选。
- 空状态文案区分“没有启用的事件”“等待时钟”“未来的提醒”，避免“开启至少一个事件”的误导。

**应补的测试（先写，见红）**

- 只启用一个 2 小时后触发的单次事件，`upcomingAlerts` 首条应为 `eventTime - 20s` 的提醒，lead 20。
- PiP 和主界面的下一提醒都显示它；关闭全部事件时才返回空列表。

---

## 3. 中：OCR 首次锁定与前进容错偏激进

**位置**

- [`src/hooks/useOcrClock.ts:146-164`](../src/hooks/useOcrClock.ts#L146-L164)
- [`src/lib/clockTracker.ts:44-88`](../src/lib/clockTracker.ts#L44-L88)
- [`src/lib/ocr.ts:208-229`](../src/lib/ocr.ts#L208-L229)

**问题**

1. **首次读数零确认**：`ClockTracker.push` 在 `current === null` 时接受任意读数并立刻锁定；之后正确读数若低于它会被当成“回退”，高于它超出 `elapsed + 2.5s` 会被当成“跳变”。启动瞬间的一次误读就可能把错误时间锁死，并让 `useEffect` 在错误时间附近触发提醒；用户只能手动重新同步。
2. **没有置信度门槛**：`parseClockText` 能解析就返回读数，`confidence` 只用于界面展示。真实 HUD 样本上曾观察到 47%–61% 的整页置信度仍然可用，说明这个信号不能直接忽略，至少应作为“需要二次确认”的条件。
3. **前进容差独立于经过时间**：每次采样允许领先真实经过时间最多 `2.5s`。如果 OCR 连续高读 2 秒（或出现系统性偏移），`current` 可以一步步跑到真实时钟前面并提前触发提醒。现有测试只覆盖了“大跳 11 秒被拒绝”，没有覆盖连续误差/偏置。
4. **回退零容忍**：游戏暂停恢复或捕获帧轻微落后时，合法的 `x-1` 秒读数会被直接丢弃，只能等真实时钟追平当前值；影响较小，但和上面的宽松前进形成不对称。

**影响**

误读可能造成错误锁定或提前 1–2 秒提醒；启动时的一次坏帧会让用户以为应用“卡住了”。这类问题需要真实 OCR 噪声序列验证，但当前单测设计没有覆盖。

**修复方向**

- 把首次状态拆成 `acquiring → locked`：至少连续两次读数相互一致/符合时间推进后才锁定；未锁定时不向外发 `onReading`。
- 增加置信度/字段级置信度（例如只看包含 `:` 的那个词）门槛，或低置信度必须多帧一致。
- 把前进容差改为与 `elapsed` 成比例并设硬上限，或用滑动窗口中位数做裁决；对“暂停时的小幅回退”明确策略。
- 用脚本化读数序列做模型测试（首帧误读、交替高 2 秒、暂停、恢复、长时间停顿、跳到下一局）。

---

## 4. 中（验证缺口）：核心的“后台运行 + 真实窗口”场景没有被测试

**现状**

- 现有 E2E 全部在**前台、可见页面**里运行，画面源是合成 Canvas 流或手动计时。
- 真实产品的主路径是：用户切到 Dota 2 窗口 → 本应用标签页不可见 → OCR 仍需要每 ~240ms 调度一次，持续数分钟到数十分钟。
- README 里“最小化通常没有问题”的说法目前没有对应的自动化或持续实测证据。
- `getDisplayMedia` 只做过一次性的测试捕获源冒烟（能拿到 `1440×810`、`readyState=4` 的流），没有作为回归测试覆盖；也没有对真实 Dota 2 窗口跑过整局。

**风险**

浏览器对隐藏标签页的定时器节流/冻结策略随版本、平台、电源模式变化（活跃屏幕捕获或 Document PiP 可能带来豁免，但本项目未证明）。如果 OCR 调度被拉长超过 4 秒提醒容差，20 秒提醒可能被跳过，甚至只在恢复标签页后才继续。这个问题无法用当前 demo/manual 测试证明不存在。

**建议**

- 做一次有记录的 Windows + Chrome 真实窗口实测：切到其他窗口/最小化 ≥10 分钟，记录每次 OCR 时间戳与提醒。
- 在 README/UI 中把“需要保持置顶小窗开启”或“已知后台限制”写成明确约束，或者用不依赖主线程定时器的方案（Worker 驱动/OFFSCREEN 等）降低风险。
- 把 `getDisplayMedia` 生命周期（选窗成功、用户停止共享、track ended、重新开始）纳入可重复的 E2E；至少用测试捕获源验证一次。

---

## 5. 低：PiP 打开/关闭存在异步竞态

**位置**：[`src/hooks/useMiniPlayer.ts:143-198`](../src/hooks/useMiniPlayer.ts#L143-L198)、[`src/hooks/useMiniPlayer.ts:287-293`](../src/hooks/useMiniPlayer.ts#L287-L293)

- `toggle` 在 `await api.requestWindow(...)` 完成前没有写入任何“正在打开”标记。快速双击或重入可能发起两次 `requestWindow`，产生多余窗口或未跟踪引用。
- 请求 PiP 期间如果退出会话，`close()` 看到的 `pipWinRef.current` 还是 `null`；随后请求完成，仍会打开一个属于旧会话的 PiP 窗口，直到用户手动关闭。
- 建议：用 `openingRef`/generation token 保护；关闭时递增 generation，pending 请求返回后如果 generation 已过期就立刻 `win.close()`；按钮在打开中显示 loading 并禁用。

---

## 6. 低：可访问性与 live region 噪音

- [`src/components/CapturePreview.tsx:164-171`](../src/components/CapturePreview.tsx#L164-L171)：`role="status"` 的容器里同时放入了 `ocr-message` 和每次识别都变化的“最近读数 + 置信度”。在 2–3Hz 刷新下，读屏用户会持续收到状态播报。应把易变读数移出 live region，只让阶段切换（加载/锁定/失败）进入播报。
- [`src/components/CapturePreview.tsx:137-144`](../src/components/CapturePreview.tsx#L137-L144)：时钟区域只能鼠标/触摸拖拽，没有键盘操作路径或数值输入；`aria-label` 放在无 role 的 `div` 上也不能自动获得可访问语义。
- [`src/components/Modal.tsx`](../src/components/Modal.tsx)：没有焦点陷阱，关闭后不恢复焦点；与问题 1 叠加后键盘体验更差。

---

## 7. 低（流程）：测试布局与 TDD 偏差

**你指出的 TDD 问题成立。**具体事实：

1. 实现顺序是：先完成 `schedule.ts` / `clockTracker.ts`，再写 `time.test.ts` / `schedule.test.ts` / `clockTracker.test.ts`；UI 全部写完后才有 E2E。
2. 没有可审计的红-绿-重构历史：项目不是 git 仓库，也没有先失败后通过的测试提交记录。部分测试期望是在观察到实现输出后才调整的（例如重叠事件的期望从 2 条改为 3 条，因为 06:00 还有堆野事件——这个规格判断本身没错，但它不是 TDD 驱动的）。
3. E2E 后置导致真实 bug 在最后才暴露：开发中 `ClockSyncDialog` 曾在时钟 tick 时覆盖用户输入，靠 E2E 失败才发现并补丁；而本轮的 Modal 焦点 bug 连现有 E2E 都抓不到，因为它只使用 `.fill()`，没有“等待一个 tick 后继续输入”的交互。
4. **单元测试只覆盖 3 个纯函数模块**：`storage.ts`（160 行，含 localStorage 清洗）、`useOcrClock`、`useMiniPlayer`、`Modal`、`App` 的提醒分发都没有单元/组件测试。49 个测试里 24 个是时间字符串解析的参数化用例，“49 个通过”不能代表行为覆盖。
5. **E2E 设计容易误报通过 / 误报失败**：
   - 演示用例把 OCR 模型加载时间、Canvas 流时间和 05:30 起始时钟绑在一起；如果 CI 冷启动超过约 10 秒，可能错过 05:40 批次，测试超时。它验证了集成，但不是一个稳定的规格测试。
   - 硬编码 `C:\Program Files\Google\Chrome\Application\chrome.exe`，依赖外部已启动的 4173 服务，没有自动启动/清理、重试、trace 或失败截图。
   - 没有 `capture` 路径、通知权限拒绝、PiP 失败、后台标签页、存储 JSON 损坏等负路径。
6. 没有覆盖率门禁、CI、lint/format 校验。

**这不是说测试少就没写对，而是缺少“测试先行定义行为”的纪律；已经有两个反例证明它造成了实际成本。**

### 建议的修正流程

1. **先为已确认的 bug 写失败测试**：Modal 焦点、1 小时后提醒、PiP 竞态、live region 噪音；确认测试先红（记录输出或提交）。
2. **补组件/Hook 测试底座**：`@testing-library/react` + `@testing-library/user-event` + `jsdom` + fake timers；把 OCR/时钟/浏览器能力通过接口注入，让测试可以推进时钟、拒绝权限、模拟 PiP 延迟。
3. **每个循环只做一件事**：红 → 最小实现 → 绿 → 重构 → 提交；提交信息或 PR 中保留失败输出，方便审计。
4. **E2E 只保留用户旅程**，并与 OCR 加载时间解耦（可测试的演示时钟控制、等待明确状态、固定起点/暂停继续）；真实 OCR 另设 smoke 测试，允许更宽松超时。
5. **CI**：`tsc --noEmit`、单测必过；E2E 可按平台单列；设置合理覆盖率目标（先看 `lib` 与 `hooks` 的分支覆盖，而不是追求总行数）。
6. README 把“已验证范围”和“未验证范围”长期保留，避免把合成演示通过等同于真实对局可靠。

---

## 8. 低（维护性）：死代码、重复规则与一致性

- [`src/lib/ocr.ts:215-234`](../src/lib/ocr.ts#L215-L234) 末尾的 `lastRaw/lastConfidence` 分支两个出口都返回 `null`，是没有作用的残留。
- [`src/data/rules.ts:151-164`](../src/data/rules.ts#L151-L164) 的 `BUILTIN_IDS`、`describeSchedule` 没有生产调用；[`src/lib/storage.ts:153-160`](../src/lib/storage.ts#L153-L160) 的 `clearSavedState` 没有调用；[`src/lib/schedule.ts:170-173`](../src/lib/schedule.ts#L170-L173) 的 `ruleNextEvent` 只在测试里出现。
- 自定义事件的校验在 `RuleDialog` 和 `storage.ts` 两份实现且上限不同（标题 20 vs 24，备注 60 vs 80；`cadence` 直接信任存储值）。建议抽出共享的 `validateCustomRule`/`sanitizeCustomRule`，存储值从 schedule 派生显示。
- [`src/lib/schedule.test.ts:127`](../src/lib/schedule.test.ts#L127) 的注释仍说 05:50 只有 power + lotus，但断言已经包含 stack；过期注释会误导后续维护者。
- 通知设置的默认值与重置语义不一致：`DEFAULT_ALERT_SETTINGS.notifications` 为 `true`，但 `handleResetSettings` 在未授权时写入 `false`。这不是严重 bug，但“恢复默认”与默认值不一致，建议用“是否已授权”的实际状态呈现。
- `package.json` 没有 `engines` 字段（README 要求 Node 20.19+），没有 lint/format 配置；`Modal` 外的 `useEffect` 依赖省略依赖数组未统一标注策略。

---

## 建议修复顺序

1. **Modal 焦点问题（高）**：先写 RTL 回归测试 + 一个等待 tick 的 E2E，再重构 `Modal`。
2. **下一提醒的时间窗（中）**：改成按规则取 next alerts 再合并，先写 2 小时后单次事件的红测试。
3. **OCR 首次确认与容差（中）**：引入 acquiring 状态、低置信度多帧确认、滑动中位数；补齐序列化单测。
4. **后台/真实窗口实测（中）**：在真实 Chrome + Dota 2 环境记录一次完整对局的 OCR 时间戳与提醒，明确产品约束。
5. **PiP 竞态、live region、测试基础设施与 CI（低）**。

如需要，下一步我可以按上面的顺序用 TDD 方式修复：先提交会失败的回归测试，再做最小修复，每一步保留红/绿结果。

## 补充：用户实机反馈（2026-12-30）

- **I-01（高优先级，用户实测）**：赛前倒计时切换到正计时时识别失准，导致后续通知事件全部乱掉。按当前 `ClockTracker` 的实现路径，倒计时递减读数会被当作回退丢弃，时钟会锁在首个倒计时读数上；号角后从 `0:00` 开始的正计时仍低于旧锁定值，因此继续被拒，提醒会错位或停摆。该问题已并入 [`docs/roadmap.md`](roadmap.md) 的 **M1**（时钟状态机 + 测试先行）与 **M2**（真实客户端验收）。
- **I-02（需求增补）**：首版 UI 改为 Light Theme，后续里程碑再做 Dark/Light 切换。已并入路线图新增的 **M1.5**（全量 Light Theme 首版）与 **M4**（切换、跟随系统与持久化）。
