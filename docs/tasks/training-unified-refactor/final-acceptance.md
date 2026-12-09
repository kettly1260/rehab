# Rehab 训练重构最终验收报告（含 P05 / P05.2–P05.6 全域原子互斥与旧版兼容结算闭环）

## 1. 基线与工作区保护

- **仓库与分支**：`g:\LLM\rehab` · 分支 `v7-liquid-glass` · 起始 HEAD `941c2541ce1b909c869a968c5fe8aca2efc3e3b0`
- **提交/推送状态**：**未授权提交，未执行 `git add` / `git commit` / `git push` / `git tag`**（全部交付保留为本地工作区变更与受控文档，已暂存文件 `0`，修改 `55`，未跟踪 `24`，`git diff --check` 无空白错误）。
- **资产版本**：`v498`（通过 `node scripts/bump-version.js --patch` 与 `--check` 校验 `index.html`、`sw.js`、`app-update.js` 同步一致）。
- **启动前 40 项既有未提交改动保护**（保护清单 [baseline-manifest.json](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/baseline-manifest.json)，起始原件完整备份于 `G:\LLM\rehab\.tmp\training-refactor\20261207-221918\backup-files\`）：
  - **26 个文件字节级零改动（SHA-256 与文件长度均与启动基线完全一致）**：`acp-client.js`, `acp-protocol-pure.mjs`, `advice-panel.js`, `ai-task-settings.js`, `css-src/49-plan-ai.css`, `css-src/64-v7-today.css`, `docs/tasks/today-rehab-ai-plan-repair.md`, `plan-ai-pure.js`, `plan-ai.js`, `plan-cooldown.js`, `plan-store.js`, `rehab-policy.js`, `scripts/acp-ws-bridge.mjs`, `scripts/verify-lazyload-repair-evidence.mjs`, `test/acp-protocol-pure.test.mjs`, `test/acp-ws-bridge-and-routing.test.mjs`, `test/helpers/browser-launch.mjs`, `test/plan-dose-and-templates.test.mjs`, `test/plan-feature-gate.browser.test.mjs`, `test/today-rehab-ai-plan-e2e.browser.test.mjs`, `test/workout-plan-source.test.mjs`, `test/workout-state-event.test.mjs`, `test/workout-today-plan-source.browser.test.mjs`, `today-view-core.js`, `workout-wakelock-pure.js`, `workout-wakelock.js`。
  - **14 个混合集成文件（保留原修改并以增量方式接入本任务能力）**：`.size-limit.cjs`, `app-update.js`, `build/generated.css`, `css-src/02-base.css`, `css-src/65-v7-workout.css`, `index.html`, `package.json`, `plan-ui.js`, `routine-plan.js`, `scripts/check-html-safety.mjs`, `src/features/workout/index.js`, `sw.js`, `workout-core.js`, `workout-state.js`。

---

## 2. P05 / P05.2–P05.6 跨标签全域原子互斥与生命周期修复

在保留 P00–P09 全部重构成果的基础上，依次完成 P05（跨标签接管与自动让权）、P05.2（全局共享 Web Lock + IndexedDB `readwrite` 原子后备 + 持久化单调 Epoch + 锁优先启动）、P05.3（Strict Fail-Closed 与有氧统一互斥）、P05.4（有氧与新版会话防复活、原子结算认领、重载保护与冒泡修复）、P05.5（旧版力量训练 Journal 全局互斥闭环）及 **P05.6 旧版训练 `finalizeId` 结算身份丢失修复**：

1. **P05.6 旧版力量恢复会话 `finalizeId` 丢失修复（[workout-core.js](file:///g:/LLM/rehab/workout-core.js)、[workout-state.js](file:///g:/LLM/rehab/workout-state.js)）**：
   - **根因**：`workout-core.js` 原在 `finish()` 顶部先清空 `this._legacyRunId = ''`，随后才计算 `const finalizeId = rtSession?.runId || this._legacyRunId || ...`，导致旧版（`schemaVersion: 1` / 无 `trainingRuntime`）恢复会话在正常 `finish()` 或手动 `stop()` 时写入 `finalizeId: null` 且跳过 `markFinalized()`。
   - **修复**：在 `finish()` 入口先捕获 `const legacyRunId = this._legacyRunId || '';` 并将 `this._legacyRunId = ''` 仅移至 `finally`（`haltPlaybackForYield()` 与 `toggle()` 开新会话同步维护）；引入 `this._lastLegacyRunId`（并在 `_applyRestoredStrength()` 同步），使历史写入保留完整 `legacy-str-*` 标识，统一登记同步与 IndexedDB `finalized` 台账，幂等拦截重复 `finish()`（未持 `trainingRuntime` 时同样正常释锁）与已完结旧快照再次恢复。
   - **测试竞态修正（仅测试文件，[test/training-multitab-mutex.browser.test.mjs](file:///g:/LLM/rehab/test/training-multitab-mutex.browser.test.mjs)）**：`#416` 处当有氧抢锁胜方在败方 V7 `enhanceWorkout` 微任务前写入 `rehab_active_session` 时，败方进入 `resume` 状态会隐藏 `.v7-workout-idle-shell` 的 `[data-v7-workout-mode="strength"]`；测试改为直接调用 `window.workout.setMode('strength')` 后触发 `#playBtn`，避免测试竞态且零改动生产代码。
2. **移除不安全 `localStorage`-only 兜底，严格 Fail-Closed + IDB 事务有界防阻塞（[workout-tab-lock.js](file:///g:/LLM/rehab/workout-tab-lock.js)、[training-runtime.js](file:///g:/LLM/rehab/training-runtime.js)）**：
   - 全局互斥优先级：**共享 Web Lock (`rehab_training_active_owner`) → IndexedDB `readwrite` 原子事务 (`rehab_training_lock_db` / store `'locks'`)**；两者均不可用或 `indexedDB.open()` 失败时直接 fail-closed (`atomic-lock-unsupported`)。
   - 为 `isFinalizedAsync()`、`idbReadState()` 及 Web Locks 主控下的 `idbAcquireOrCommit()` 增加 `IDB_TX_TIMEOUT_MS = 1200` 有界超时保护，防止冻结页遗留 IDB 事务卡死接管方；`verify()` 在 `hasWebLocks()` 主控下不频发 IDB 写事务。
3. **全模式（新版力量 + 旧版力量 + 康复动作 + 有氧）统一互斥与防复活（[workout-cardio.js](file:///g:/LLM/rehab/workout-cardio.js)、[workout-core.js](file:///g:/LLM/rehab/workout-core.js)、[workout-engine.js](file:///g:/LLM/rehab/workout-engine.js)、[workout-state.js](file:///g:/LLM/rehab/workout-state.js)、[src/features/workout/index.js](file:///g:/LLM/rehab/src/features/workout/index.js)）**：
   - **P05.5 旧版 (`schemaVersion: 1` / 无 `trainingRuntime`) 力量恢复全局互斥**：`workoutState.restoreStrength()` 移除 `!snapshot?.trainingRuntime` 同步绕过漏洞，在所有包含 `workoutTabLock` 的运行环境统一经 `restoreStrengthAsync()` 先获取全局锁再启动（无锁纯单测 mock 环境继续保持同步兼容）；新增确定性指纹 `getStrengthJournalId(snapshot)`（FNV-1a 内容哈希生成稳定 `legacy-str-*` 标识，并在恢复后随 `workout._legacyRunId` 写入更新后的 Journal），在获锁前后严格比对 Journal 身份、存在性与已完结台账，任何失败（含异常）均立即释放已获锁，零孤儿锁、零旧快照回退、零会话复活。
   - **P05.5 / P05.6 旧版恢复会话全运行期锁所有权与结算护栏**：`workoutState._applyRestoredStrength()` 与 `workout-core.js` 中的 `sessionInt`、`count()` 倒计时、`setTrainingPaused()`、`stop()`、`haltPlaybackForYield()`、`finish()`（保留 `legacy-str-*` -> `finalizeId` 历史记录、`markFinalized()` 台账与重复完结释锁）以及 `workoutEngine.isRunActive()` 与 `trainingRuntime` `getRunId` 回调均强制校验 `workoutTabLock.hasOwnership()`，任一时刻被接管或失权立即停表并阻断后续暂停/结束记账。
   - **有氧先清日志后放锁与跨标签原子结算认领**：`cardio.reset()` 先清理 `rehab_active_session` 再释放全局锁；`cardio.saveCardioEdit()`（含 `_isSavingEdit` 重入锁）经 `workoutTabLock.claimFinalized()` 通过 IDB `readwrite` / Web Locks 原子认领，杜绝并发双击或跨页重复写入历史。
   - **重载初始化保护与 V7 点击冒泡防误切**：`saveJournal()` / `markActive()` 守卫 `this._restoring`，`cardio.updatePlan()` / `cardio.updateUI()` 仅运行态触发 `markActive()`；[src/features/workout/index.js](file:///g:/LLM/rehab/src/features/workout/index.js) 收紧模式委托选择器至 `button[data-v7-workout-mode]` 且排除 `#workout` 根节点，`workout.setMode()` 同步阻止启动期模式切换。
4. **持久化单调递增 Epoch 与后台冻结唤醒不重抢（[workout-tab-lock.js](file:///g:/LLM/rehab/workout-tab-lock.js)）**：
   - 高水位持久写入 `rehab_training_lock_epoch` 与 IDB `'epoch'` 记录，释放锁/让权/关页绝不删除；`verify()` 与 `verifyWithBackend()` 对异页锁、被抢占 `steal: true`、空锁或更高 `epoch` 一律无条件让权，严禁回前台重夺控制权。

---

## 3. 本次任务新增与修改文件清单

### 3.1 新增生产与测试文件（18 项 + 5 份任务文档）
- **新增运行时模块（7 项）**：
  - `training-dose-pure.js`、`training-catalog-pure.js`、`training-migration-pure.js`、`training-compiler-pure.js`、`training-ui.js`、`training-runtime.js`、`workout-tab-lock.js`
- **新增测试套件（11 项）**：
  - 单元测试（5 项）：`test/training-dose-v2.test.mjs`, `test/training-catalog.test.mjs`, `test/training-migration.test.mjs`, `test/training-compiler.test.mjs`, `test/training-multitab-lock.test.mjs`
  - 浏览器验收测试（6 项）：`test/training-editor.browser.test.mjs`, `test/training-runtime-edit.browser.test.mjs`, `test/training-unified-flow.browser.test.mjs`, `test/training-offline-update.browser.test.mjs`, `test/training-visual-a11y.browser.test.mjs`, `test/training-multitab-mutex.browser.test.mjs`
- **新增任务文档**：`docs/tasks/training-unified-refactor/{ADR.md,requirements-traceability.md,view-specs.md,decommission-table.md,final-acceptance.md}`

### 3.2 新增修改的既有文件（除上述 14 个混合文件外）
- **逻辑与样式**：`backup-import-pure.js`, `backup.js`, `css-src/27-layout-nav.css`, `css-src/47-view-transitions.css`, `css-src/68-v7-profile.css`, `health-profile.js`, `routine-library.js`, `sync-pure.js`, `sync.js`, `workout-cardio.js`, `workout-engine.js`
- **构建产物**：`build/css-dedup-report.txt`, `build/css-overlap-report.txt`, `build/generated.css`, `build/icons.csv`, `build/icons.txt`
- **随契约对齐的既有测试（7 项，未放宽任何安全/体积断言）**：`test/exercise-library-classification.test.mjs`, `test/app-update-session-safety.test.mjs`, `test/session-journal.test.mjs`, `test/lazy-loader-runtime.test.mjs`, `test/sync-merge.test.mjs`, `test/v7-workout.test.mjs`, `test/v7-workout.browser.test.mjs`

---

## 4. 最终验证结果（`v498` 全部代码与测试冻结后独立重跑）

> Windows 沙盒下 `npm run ...` 受 `AppData\Roaming\npm` `EPERM` 限制，所有检查均通过等效 `node` / `pwsh` 命令直接运行，无任何跳过或放宽断言。

| 门禁类别 | 实际执行命令与覆盖 | 退出码 | 实测结果 | 日志文件 |
|---|---|---:|---|---|
| 全量单元测试 | `node scripts/run-test-files.mjs --unit-only` | 0 | **158 个文件 · 1195 通过 / 0 失败 / 0 跳过**（74.37s） | [final-unit.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-unit.log) |
| 训练专项单测 | `training-dose-v2`, `training-catalog`, `training-migration`, `training-compiler`, `training-multitab-lock`（5 文件） | 0 | **38 通过 / 0 失败 / 0 跳过**（3.65s；含 Scenario 1–14，覆盖 schema v1 旧版力量恢复/互斥/正常完成/手动停止/重复 `finish()` 阻断/`finalizeId` 与台账闭环） | [final-unit.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-unit.log) |
| 依赖与启动闭包 | `deps-closure`, `entry-loaded-seed`, `method-owner-registry`, `data-ready-barrier`, `offline-essential-closure` | 0 | **29 通过 / 0 失败 / 0 跳过**（0.64s） | [final-deps.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-deps.log) |
| 版本与图标 | `bump-version --check`, `collect-icons --check` | 0 | **`v498` 同步一致 · 160 图标** | [final-static.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-static.log) |
| CSS 规范与冲突 | `check-css-section-markers`, `check-css-source-registry`, `check-99-targets`, `css-overlap-report` | 0 | 70 eager + 1 lazy + 1 custom (空)；**`conflicts=220` (`<= 220`), `duplicates=31`, `complements=201`** | [final-static.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-static.log) |
| HTML 安全审计 | `node scripts/check-html-safety.mjs` | 0 | **`OK (33 reviewed files, 143 HTML sinks)`**（`training-ui.js` 15 sinks；`training-runtime.js`、`workout-tab-lock.js`、`workout-cardio.js` 均为 0 sinks） | [final-static.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-static.log) |
| 包体积覆盖与限制 | `check-size-limit-coverage`, `size-limit`（25 包） | 0 | **151 budgeted scripts · 25/25 通过**：`training-bundle` **`47.56 kB / 48 kB`**、`workout-bundle` **`49 kB / 50 kB`**、`first-paint-critical-js` `52/52 kB`、`plan-bundle` `88.28/89 kB`、`records-bundle` `95.99/96 kB`、`routine-bundle` `24.75/25 kB` | [final-static.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-static.log) |
| ESLint / TypeScript / Git 空白 | `eslint -c .eslintrc.cjs --quiet .` / `tsc -p tsconfig.check.json` / `git diff --check` | 0 | **0 错误 / 0 类型错误 / 0 空白错误** | [final-static.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-static.log) |
| 训练专项浏览器 E2E（串行） | 6 个训练 E2E 套件（`training-{editor,runtime-edit,unified-flow,offline-update,visual-a11y,multitab-mutex}.browser.test.mjs`） | 0 | **6 / 6 全部 PASS / 0 失败 / 0 跳过**（110.29s；`training-multitab-mutex` 37.83s 含 9.4–9.5，并另完成 **3 / 3** 连续稳定性复跑） | [final-training-browser.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-training-browser.log) |
| 全站浏览器 E2E（串行） | 全部 30 个 `test/*.browser.test.mjs`（`--test-concurrency=1 --test-force-exit`） | 1 | **28 / 30 套件（62 / 64 项）PASS**（615.28s；全部训练/今日/动作库/V7-Workout 测试全过；仅 2 项未改动过的非训练 V7 测试因下文离线 DNS 环境限制失败） | [final-browser.log](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/final-browser.log) |

- **全站 30 套件浏览器 E2E 中 2 项非训练 V7 测试失败原因透明说明（与 P05.6 改动无关，未改动两文件）**：
  - `test/v7-coach.browser.test.mjs:102`（`modelHasIcon` 为 `false`）与 `test/v7-secondary.browser.test.mjs:224`（出现 2 条 `Failed to load resource: net::ERR_NAME_NOT_RESOLVED`）在本次及单独重跑均稳定复现，原因为两项测试各自内置的静态 HTTP 服务器未映射 `.svg -> image/svg+xml`（返回 `application/octet-stream`），Chromium 拒绝加载本地 `assets/model-icons/*.svg` 后回退请求外网 `registry.npmmirror.com`，而当前运行环境无外部 DNS（`DNS lookup: ENOTFOUND`）。按严格冻结 P05.6 边界要求未修改这两份既有测试。
- **P05.2–P05.6 全场景并发、防复活与旧版兼容/结算回归验收（单测 Scenario 1–14 + 真实 Chromium E2E `training-multitab-mutex.browser.test.mjs` PASS & 3/3 连续稳定）**：
  1. 双标签页同时点击开始训练（力量/康复 & 有氧双模式独立验证）：严格仅 1 页获锁运行，败方 `isPlaying === false` / `cardio.isRunning === false` 且零计时器。
  2. **旧版 `schemaVersion: 1` 力量训练双标签并发恢复**：严格仅 1 页获锁启动并赋予确定性 `legacy-str-*` 指纹，败方不设 `isPlaying`、不启 `sessionInt`；恢复成功后跨 tick 持久保留同源身份，被其他标签页接管后立即停止计时 (`sessionInt === null`, `totalSec` 冻结) 与动作推进 (`workoutEngine.isRunActive() === false`)，阻断 `setTrainingPaused()`/`stop()`/`finish()`。
  3. **P05.6 旧版 `schemaVersion: 1` 正常完成 (`finish()`) 与手动停止 (`stop()`) 全链路结算幂等**（Scenario 14 + E2E 9.4/9.5）：旧版恢复后正常结束与手动停止均完整保留非空 `finalizeId`（等于 `legacy-str-*`）写入历史记录，并登记至同步及 IndexedDB `finalized` 台账、清空 `_legacyRunId` 与释放锁；同一页/跨页重复调用 `finish()` 不新增重复历史，已完结旧快照重新注入后恢复直接被拦截。
  3. **新版运行态 vs 旧版 `schemaVersion: 1` 恢复互斥与接管确认**：Tab A 运行新版会话时 Tab B 带着旧版 Journal 进入必须经过接管确认；拒绝保持 A 正常运行，确认后 A 自动让权停表、B 持锁恢复。
  4. **旧版/新版/有氧结束及删库延迟接管防复活**：`cardio.reset()` 先清 Journal 后放锁；旧版/新版力量与有氧延迟接管或获锁瞬间 Journal 被删/不匹配均立即释锁中止，零孤儿锁、零运行态残留。
  5. **跨模式互抢（有氧 <-> 力量/康复）与 V7 冒泡隔离**：确认接管后原页停表让权，#playBtn 冒泡不触发容器误切模式。
  6. **后台冻结 (`Emulation.setScriptExecutionDisabled`) 接管 (`steal: true`) + 回前台唤醒**：原页让权不重抢，且有界 IDB 超时不卡死接管方。
  7. **并发跨标签有氧/力量结算幂等 & 持久化单调 Epoch & Fail-Closed**：`saveCardioEdit()` 原子认领 `claimFinalized()` 严格写入 1 条历史；释锁重开后 Epoch 继续严格递增；双无原子能力严格 fail-closed。
- **Golden Phase Tests (`G-T01–G-T09`)**：全部通过（`73s`、`31s`、`45s`、`24s/16s`、`16s`、`65s/38s`、`80s/65s`、`10->6->21->6->0`、`30s`）。
- **视觉差异与清退账本**：见 [visual-diff-ledger.md](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/visual-diff-ledger.md) 与 [decommission-table.md](file:///g:/LLM/rehab/docs/tasks/training-unified-refactor/decommission-table.md)。

---

## 5. 未验证项、数据保护与回滚边界、结论

- **明确未运行 / 环境受限项 (`NOT_RUN`)**：
  1. **O10 实机专项**：真实物理手机（iOS / Android）锁屏、切后台、Wake Lock 与系统已安装态 PWA 恢复（`NOT_RUN`；仅桌面 Chromium SW allow context O01–O09 已通过）。
  2. **V14 实机专项**：真实物理 iOS Safari 软键盘弹出与实机横屏（`NOT_RUN`）。
  3. **真实在线 AI Provider** 与 **真实线上 WebDAV/S3 存储桶**：保留 `NOT_RUN`（本地 Mock 与隔离同步适配器已通过）。
- **临时资源与环境状态**：工作区 `debug.log` 不存在，无后台服务或浏览器进程残留；40 项基线核对为 `identical=26, changed=14, missing=0`；全套证据保存在 `G:\LLM\rehab\.tmp\training-refactor\20261207-221918\`（含 [status-after.txt](file:///G:/LLM/rehab/.tmp/training-refactor/20261207-221918/status-after.txt)）。
- **双轨结论**：
  1. **工程实现与训练自动化验收**：**PASS（`v498` 训练模块全量门禁 G00–G09 + P05.2–P05.6 全部通过：158 单测 1195/1195、训练单测 38/38、依赖 29/29、静态与体积 11/11 & 25/25、训练浏览器 E2E 6/6 + 并发互斥 3/3 连续稳定、40 项基线 40/40 完整；全站 30 浏览器套件 62/64 通过，仅 2 项未修改过的非训练 V7 测试因本环境离线 DNS + 既有测试服务器缺少 `.svg` MIME 映射受限）**。
  2. **跨设备实机与线上发布**：**功能代码已冻结在 `v498`，具备转入 O10 / V14 实机与线上服务实测条件，待实机补验及明确 Git 授权后再执行提交发布**。
