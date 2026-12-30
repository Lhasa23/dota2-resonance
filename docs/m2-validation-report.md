# M2 · 真实环境 Beta 验证报告

- **报告日期**：2026-12-30
- **总体状态**：**未完成 / 实机验证待执行（M2 不得标记为通过）**
- **范围**：真实 Dota 2 客户端 + 真实 Windows 桌面/浏览器/通知/音频条件下验证捕获、后台长时、提醒通道、性能与回归资产
- **关联资产**：[`docs/m2-test-matrix.md`](m2-test-matrix.md)、[`docs/m2-field-guide.md`](m2-field-guide.md)、[`docs/screenshots/`](screenshots/)

> 结论先行：本仓库的自动化、Light Theme、诊断采集脚本与测试矩阵已准备好；**真实 Dota 2 对局、后台 30 分钟、系统通知/勿扰/TTS、分辨率/HUD 等实机矩阵尚未执行**。本报告没有把合成演示或测试捕获源写成实机结果，M2 仍为进行中。

## 1. 环境

### 1.1 本地自动化环境（已实跑）

| 项目 | 值 |
| --- | --- |
| 操作系统 | Windows 11（`win32`，`os.release()` = `10.0.26200`） |
| Node.js | `v24.16.0` |
| 浏览器 | Google Chrome `158.0.8127.108` |
| 视口 | 1440×900；响应式 E2E 覆盖 390×844 / 768×1024 / 1280×900 / 1440×900 |
| 测试源 | 合成演示、手动计时、`getDisplayMedia` 的 Chrome 测试捕获源（`Entire screen`，仅用于生命周期测试） |
| 真实 Dota 2 | 未检测到运行中对局；**未执行** |

### 1.2 真实环境记录（待用户填写）

| 项目 | 待填写 |
| --- | --- |
| 测试日期/时间段 | 待填 |
| Windows 版本/内部版本 | 待填 |
| Chrome / Edge 精确版本 | 待填 |
| Dota 2 补丁、标准模式/其他 | 待填 |
| 显示模式（无边框/窗口化/独占全屏） | 待填 |
| 主/副屏分辨率、比例、Windows 缩放 | 待填 |
| HUD 缩放、Dota Plus 样式 | 待填 |
| GPU/驱动、音频设备、中文 TTS 声音 | 待填 |
| 系统通知权限、勿扰/Focus Assist | 待填 |

## 2. 自动化准备与已验证证据

### 2.1 M1.5 / 质量门禁

- `npm run lint`：通过。
- `npm run typecheck`：通过。
- `npm run test:coverage`：**139 个测试 / 16 个测试文件**全部通过；7 个统计模块覆盖率 **语句 96.29% / 分支 92.36% / 函数 100% / 行 98.26%**；单文件分支覆盖率均不低于 **87.27%**（门禁 90/85/90/90）。
- `npm run build`：通过。
- `npm run e2e`：本地 **9/9** 场景通过（见 2.2）。
- M1.5 提交 `202d2cf` 的 GitHub Actions：Linux 质量门禁与 Windows Chrome E2E **均成功**（run `52713570516`，Windows 作业完成于 2026-12-30T08:41:30Z）。这验证了 M1-R7：Windows runner 可实际执行浏览器 E2E，包括 `documentPictureInPicture` 与 Playwright 截图；runner 不需要额外安装 Chrome。
- M2 准备最终提交 `eee0429` 的 GitHub Actions：Linux 质量门禁与 Windows Chrome E2E **均成功**（run `52718062726`，Windows 作业完成于 2026-12-30T09:11:26Z）；Windows E2E 跑通 **9 个场景**，包含 `getDisplayMedia` 生命周期。workflow 仅增加失败摘要注解与日志留存，没有改变 runner 的 Chrome 来源假设。

### 2.2 自动化场景（本地实跑）

`npm run e2e` 的 9 个场景全部通过：

1. 首页关键入口与浅色主题；
2. 浅色主题：焦点环、`prefers-reduced-motion`、设置/自定义事件弹窗、Toast 的浅色面板与文字对比度；
3. **`getDisplayMedia` 生命周期**：取消选择 → 真实测试捕获源启动 → 停止共享（track ended 事件）返回首页并提示 → 重新捕获成功 → 点击“结束”后 track 变为 `ended`；
4. 合成演示：OCR 锁定、PiP、20s/10s 提醒批次、无重复、浅色 PiP 文字对比度；
5. I-01 合成赛前：倒计时期间主时钟为空、零提醒、**“接下来”列表为空**，号角后自动锁定且 `00:05` 拉野提醒出现；
6. 手动模式：校准与事件时刻提醒；
7. 自定义事件：输入跨 tick 不丢焦点、校验、持久化、编辑、删除；
8. OCR ROI：不可读区域清空时钟不漂移，重置后恢复；
9. 响应式：390/768/1280/1440 下落地页、合成捕获仪表盘、手动仪表盘无横向溢出、无横向文字截断，并无深色页面面板残留（视频 letterbox 除外）。

> 本地 `getDisplayMedia` 场景使用了 Chrome 的测试捕获源与 `--auto-select-desktop-capture-source`，仅证明应用代码的生命周期处理；不代表真实 Dota 2 窗口捕获通过。该场景不保存成功截图，避免把测试捕获画面落盘。

### 2.3 M2 新增工程资产

- **本地诊断事件**（[`src/lib/diagnostics.ts`](../src/lib/diagnostics.ts)）：`ocr-worker-ready`、`ocr-pass`、`ocr-error`、`alerts`；仅通过 `window` 自定义事件在内存中传递，无网络、无画面、无持久化。每条事件只包含时钟/状态/置信度/通道开关等指标。
- **字段采集脚本**（`npm run m2:session`，[`scripts/m2-session.mjs`](../scripts/m2-session.mjs)）：启动本地服务与专用浏览器，记录 OCR 每轮耗时/首次加载、提醒延迟、可见性、PiP 状态、`getDisplayMedia`/演示视频轨道状态、CDP 的 `TaskDuration`/`JSHeapUsedSize` 采样，以及 `systemPressure` 的整机 CPU、内存、Windows GPU 引擎利用率与显存占用压力采样；输出 `events.jsonl` 与 `summary.json` 到本地 `artifacts/m2/`。
- **脚本烟雾测试**（仅验证采集脚本，合成演示，不能作为实机数据）：

  | 指标 | 合成演示烟雾值 |
  | --- | --- |
  | 时长 / OCR 轮数 | 25.63 秒 / 92 轮 |
  | OCR 单轮耗时 | p50 24 ms，p95 30.45 ms，max 210 ms |
  | Tesseract 首次加载 | 527 ms（热缓存，本机） |
  | 合成提醒 / 去重后提示卡 | 4 批 8 条 / 8 条 |
  | 合成提醒延迟（相对游戏时钟） | p50 0 s，p95 0 s，max 0 s |
  | JS 堆首尾变化 | +4.99 MB（仅 25 秒烟雾，不构成内存结论） |
  | `TaskDuration` 占经过时间 | 16.38%（仅渲染主线程参考） |
  | 整机 CPU 占用 | p50 17.95%，p95 38.84%，max 44.53% |
  | 整机内存占用 | p50 57.47%，p95 57.86%，max 57.92% |
  | GPU 单引擎最高利用率 | p50 17%，p95 20.2%，max 21%（`sum` 口径 max 24%） |
  | GPU 显存（专用 / 共享） | 约 1.95–2.04 GB / 0.12 GB；GPU 样本 5 次，`errors` 为空 |

  该烟雾结果仅证明诊断事件、采集脚本、整机压力采样、汇总与本地文件写出链路可用；**不是对局实测、不是漏报/误报统计，也不是 Windows 真实后台表现**。整机 CPU/内存为 Node `os` 口径，GPU 为 Windows 性能计数器口径；单独的 `performance` 仍保留渲染主线程/JS 堆口径。

### 2.4 已修复的缺陷（TDD 记录）

| 缺陷 | 发现/复现 | 先失败测试（RED） | 修复（GREEN） |
| --- | --- | --- | --- |
| 设置弹窗在 1440×900 下底部按钮被裁切 | M1.5 截图人工走查；面板 `scrollHeight` 904 > `clientHeight` 854 | 以视觉/尺寸测量复现，不作为业务缺陷计 | 压缩弹窗间距，测量 `scrollHeight = clientHeight = 834`；`3fbe72d` |
| 诊断事件与提醒数据缺失（M2 采集准备） | 采集脚本需要精确 OCR 每轮耗时/首次加载/提醒批次 | `37bd39b`：诊断单测、Hook 测试、App 集成测试先失败 | `4877516`：新增本地诊断事件；139 测试通过，分支覆盖率不低于门禁 |
| 赛前“接下来”/PiP 仍显示未来提醒且倒计时为 `--:--`（M1-R6） | M1 审查遗留项；合成 E2E 复现赛前列表有 3 条未来提醒 | `04fe28f`：Hook 断言 + E2E 断言先失败 | `caa6aff`：`clockSeconds === null` 时返回空 upcoming；E2E I-01、PiP 测试通过 |
| M1-R7：Windows CI E2E 未实跑 | M1 审查遗留项 | —（环境验证项） | `202d2cf` 的 GitHub Actions Windows E2E 实际成功；无需修改 workflow |
| Windows runner 上 `getDisplayMedia` 生命周期测试过早读取视频尺寸（0×0） | CI run `52716857164` 的失败注解；track 为 live 且捕获已启动 | 失败记录：测试在 `videoWidth/videoHeight` 仍为 0 时断言尺寸 | `eee0429`：等待 `readyState >= 1` 且宽高 > 0；run `52718062726` 两个 job 均成功 |

## 3. 实机矩阵结果

以下分组**全部待执行**。逐项步骤、记录字段与判定口径以 [`docs/m2-test-matrix.md`](m2-test-matrix.md) 为准。

| 矩阵组 | 结果 | 说明 |
| --- | --- | --- |
| 环境（Win10/11、Chrome/Edge 最新版） | **待执行** | 当前仅有 Windows 11 + Chrome 158 的本地自动化环境 |
| 捕获（无边框/窗口化/独占全屏、16:9/16:10/21:9、1080p/1440p/4K、100%–150%、单/双屏、HUD 缩放、Dota Plus、默认/手动 ROI、遮挡、最小化、暂停/恢复、结束共享、换对局） | **待执行** | `getDisplayMedia` 生命周期与合成 ROI 已自动化；不等于真实 HUD 通过 |
| 后台长时（PiP 开/关各 ≥30 分钟、至少 3 场真实对局、切到 Dota、睡眠/唤醒、节流、暂停/继续、新对局同步） | **待执行** | 尚无真实 3 场对局与 30 分钟轮次数据 |
| 提醒通道（通知默认/允许/拒绝/勿扰、PiP 开/关、音频/静音、中文 TTS 有/无、多事件同秒合并） | **待执行** | 自动化只覆盖部分页面内逻辑；系统级通知与 TTS 需本机实机 |
| 性能与质量（OCR、首次加载、提醒延迟 p50/p95、漏报/误报、CPU、内存、GPU、显存） | **待执行** | 仅有合成演示脚本烟雾；阈值（漏报 0、p95 ≤2s）需用 3 场实测校准 |
| 回归资产（测试矩阵、HUD 授权样本、问题清单与复现步骤） | **模板已准备；实机结果待填** | 见矩阵、场记指南与 `docs/hud-samples/README.md`；未提交来源不明图片 |

## 4. 通道矩阵结果

全部为**待执行**；结果表与步骤见矩阵第 4 节和场记指南第四节。特别需要真实记录的项：Windows 通知中心实际弹出、勿扰/Focus Assist 拦截、合成提示音与语音在静音/无中文 TTS 下的行为、多事件同秒只响一次提示音且语音/通知合并。

## 5. 失败案例

### 5.1 真实对局失败案例

**暂无**——不是“通过”，而是尚未执行真实对局，不能编造失败或通过案例。

### 5.2 自动化/准备阶段发现并处置的工程问题

见 2.4；均已关闭并有测试或测量证据。未关闭的 M1 遗留/风险见第 6 节。

## 6. 未解决风险与未验证范围

1. **真实 Dota 2 捕获与 I-01 验收未执行**：合成赛前、状态机测试与手动演示通过不能替代真实客户端验收；专属全屏、HUD 缩放/Dota Plus、4K/缩放/双屏均未实测。
2. **真实后台节流未量化**：长时间切到 Dota 2/最小化浏览器、PiP 开/关的 OCR 间隔与延迟没有实测；如果隐藏标签页导致拖慢，需要决定强制 PiP 或改进方案，并更新 UI/README/测试。
3. **系统通道未验证**：Windows 通知拦截、Focus Assist/勿扰、无中文 TTS、系统静音、音频设备切换都未实测。
4. **M1-R5 仍未处理**：Biome 全局关闭 `useExhaustiveDependencies`（低–中可维护性风险），不阻塞 M2 但应在后续清理。
5. **M1-R3 部分未完**：RuleDialog 独立组件测试与更广覆盖率范围仍未补齐；当前覆盖率口径仍是 7 个模块，不是全仓。
6. **Windows E2E 的“测试捕获源”不是 Dota 2**：本地与 CI 的 `getDisplayMedia` 成功只证明 Chrome 测试捕获源链路；不能宣称真实窗口捕获已通过。
7. **系统级指标口径仍需区分**：`m2:session` 的 `performance` 是渲染主线程 `TaskDuration` / JS 堆；新增的 `systemPressure` 是整机 CPU/内存与 Windows GPU 引擎/显存口径。GPU 计数器在远程/虚拟/受限环境可能不可用（summary 会以 `available`/`errors` 标明）；整机结果建议用任务管理器/性能监视器交叉核对，不能与渲染口径混用。

## 7. 处置结论

- **M1.5：已完成**（Light Theme 首版、AA 对比度、390/768/1280/1440 响应式、PiP 浅色、截图/README/走查清单、测试与 Windows CI 均已通过）。
- **M2：未完成**。可自动化的工程链路、矩阵、场记步骤、采集脚本、`getDisplayMedia` 生命周期 E2E 与 Windows CI 已就绪；真实环境验证必须由测试者在本机完成。
- **下一步**：测试者按 [`docs/m2-field-guide.md`](m2-field-guide.md) 执行至少 3 场真实对局、PiP 开/关各 ≥30 分钟后台轮次与通道矩阵，把 `summary.json`、`events.jsonl`、人工记录与最小必要截图交回；随后把结果回填到本报告第 1.2/3/4/5 节，按 TDD 修复每个缺陷，再重新评估 M2 是否达到 Beta 出口条件。
