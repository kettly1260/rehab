# ADR-001：Rehab 训练模块统一重构架构与契约决策

> 日期：2026-12-07 · 状态：Frozen (G01) · 依据：`REHAB_TRAINING_REFACTOR_FULL.md`

## 1. 新版剂量的唯一权威存储位置与兼容投影
- **个人动作定义（ExerciseDefinition）**：`db.actions` 中 `libOnly: true` 的记录；携带 `doseV2`（默认剂量）与 `archived?: boolean`、`archivedAt?: number`。
- **个人方案（Routine）**：`db.routines[].actions[]` 中携带 `doseV2`、`sourceRef` 与 `exerciseId`。
- **今日计划（DailyPlan）**：`db.dailyPlans[].items[]` 中携带 `doseV2`、`sourceRef`、`validation`、`policyDecisionRef`、`userAcknowledgementRef`。
- **训练工作台草稿（WorkoutDraft）**：新增顶层集合 `db.workoutDrafts: WorkoutDraft[]`，按上下文隔离为 `draft-free`（自由训练）与 `draft-plan-<planId>`（今日计划上下文），每条遵循平台标准 Record Meta（`id, updatedAt, deleted, __fieldUpdatedAt`）并带 `revision, context, items: WorkoutItem[], blocks: WorkoutBlock[], executionMode: 'continuous' | 'stepwise'`。
- **受控兼容投影**：`db.actions` 中 `libOnly: false` 仅用于兼容尚未迁移的自由队列读取投影。一旦 `doseV2` 存在且无法无损降级为统一标量（存在逐组差异、左右侧覆盖、`intervalRest`、或 `circuit` 块），标记 `legacyWriteProtected: true` 与 `minDoseVersion: 2`。任何旧写入口若遇到 `legacyWriteProtected: true` 必须拒绝以旧标量覆写，并提示升级/使用统一编辑器。

## 2. 稳定身份、版本与去重
- `exerciseId`：动作定义稳定标识，改名不变；保留既有 `sourceActionId`, `prescriptionActionId`, `actionKey`, `canonicalName`, `progressionGroup`, `progressionLevel`, `chainId`, `taskId`。
- `itemId`：训练草稿中单次出场的实例 ID；同一动作在一次训练出现两次拥有不同 `itemId`。
- `setId`：组行稳定 ID；新增、删除、重排组时保持已有组 `setId` 不变；`sets.length` 为组数的唯一真值。
- `choiceId`：`<kind>:<sourceId>:<sourceItemId>:<sourceRevision>`。同名但不同器械、侧别、进阶的动作保持独立条目，绝不按名称自动合并。同身份多周处方保留各 `sourceRevision` 供选择。
- `operationId`：导入与提交幂等键，防止双击或恢复重放导致重复入列。
- **归档语义**：动作定义归档使用 `archived: true` + `archivedAt`（区别于 `deleted` 软删）。`ensurePrescriptionActionCatalog` 与旧方案扫描禁止复活已归档或已删除定义；旧方案内嵌快照仍可展示，复用时明确提示原定义已归档。

## 3. 执行模式与三态数值规则
- 四种模式：`manual-reps`（手动计次，不假设每次 5s）、`paced-reps`（节奏计次，每次总时长 `repDurationSec`）、`timed-set`（整组计时 `setDurationSec`，`reps: null`）、`repeated-hold`（重复保持 `reps` × `holdSec`）。
- 模式完全独立于 `category / nature / phase`（禁用 `category === 'training'` 控制剂量字段显隐）。
- **数值三态**：`0` = 显式零休息（不可被 `|| default` 替换）；`null` = 显式未知/未设；`undefined` = 仅允许在继承层出现。负数、`NaN`、`Infinity`、非整数 `reps` 或无效 `load.unit` 返回结构化错误，不静默截断。
- `paced-reps` 若同时存在 `holdSec` 与 `repDurationSec`，必须显式设置 `repDurationIncludesHold: boolean`；`true` 时单次总长取 `repDurationSec` 不加和；未明确时阻断编译。

## 4. 侧别与每 N 次间隔休息
- `sideMode`: `'none' | 'left-only' | 'right-only' | 'both-sequential'`；`firstSide`: `'left' | 'right'`（默认 `'left'`）。
- 旧 `isAlt: true` 严格映射为 `both-sequential`（每组先完成一侧全部次数，再换另一侧）。
- 支持每组内 `leftOverride` / `rightOverride` 独立覆盖 `common`。
- `intervalRest = { everyReps, seconds } | null`：在**每组、每侧**开始时重置计数；仅当后面仍有同侧下一次重复时，在第 `N, 2N, ...` 次后以 `intervalRest.seconds` **替代** `restBetweenRepsSec`（不相加）。最后一次直接进入换侧/组边界，不再加 `intervalRest`。

## 5. 边界休息唯一拥有者与循环块（Circuit）
- 边界优先级（每个边界只产生 0 或 1 个休息 phase）：
  1. 同组同侧有后继次 → `interval-rest` 或 `rep-rest`（0 秒跳过）
  2. 同组左/右首侧结束需换侧 → `switch-rest`（不额外插 `rep-rest`）
  3. 当前组结束且本动作有下一组 → `set-rest`
  4. 当前动作结束：
     - 若处于 `circuit` 块中且非块内末项 → 该项 `restAfterItemSec`
     - 若处于 `circuit` 块末项且仍有下一轮 → `block.roundRestSec`（替代该项 `restAfterItemSec`）
     - 若处于 `circuit` 块末轮末项且存在块外后继项 → `block.exitRestSec`
     - 若不在块内且存在后继项 → `restAfterItemSec`
     - 队列末项/末组无后继项 → 0 个尾随休息。
- `circuit` 约束：`itemIds` 引用草稿中连续条目、不可嵌套、不可被多块拥有；删除/移出条目同步更新/移除空块；编译阶段 `phaseId` 包含 `blockId` 与 `roundIndex`。
- **预设语义**：保留 `classic`、`Tabata`、`5x5`、`EMOM` 入口并显式记录：`Tabata` 对应 `8 组 × 20s 整组计时 / 10s 组休`；`5x5` 对应 `5 组 × 5 次 manual-reps / 180s 组休`；`EMOM` 显式标记为“每分钟整组触发（固定 60s 时间窗或明确组休模式）”并在编译器中有独立 golden test 约束。

## 6. 修改范围与继承解析
- 解析优先级：`当前显式字段` > `选定来源版本字段` > `用户已接受的个人默认值` > `缺失`。
- 处方缺失字段绝不自动由个人默认值补齐；仅可展示可选建议，用户接受后 `fieldProvenance[path]` 从 `'source'` 变为 `'user'` 或 `'accepted-default'`。
- 所有编辑默认“仅本次训练”；“更新个人默认值”与“更新个人方案”为显式次级操作，永不默认勾选。

## 7. Continuous / Stepwise 与运行中修改安全边界
- `continuous`：所选今日任务编译为单一队列，跨任务 `restAfterItemSec` 只执行一次。
- `stepwise`：先执行规定 `restAfterItemSec`（可跳过），再进入 `stepwise-wait`（`completion: 'user'`）等待继续；等待时间独立记录，不计入规定休息或活动工作时长。
- 运行开始冻结快照（`runId`, `planRevision`）。当前休息 `+15s / -15s / 结束休息` 仅改当前 `phaseLeft`（下限 0，归 0 只推进一次），记录 `rest-adjusted` 事件。
- 暂停修改“剩余组”：已完成组只读；仅对当前安全边界之后的后缀重编译并递增 `planRevision`。正在进行的工作阶段只能选择“完成后生效”或“放弃当前组并记录”。取消编辑保持 `paused`。
- 会话互斥（多标签锁）与 `finalizeId` 幂等确保不双写历史。

## 8. 同步冲突、旧端保护与回滚
- `sync-pure.js` 对 `actions`、`routines`、`dailyPlans`、`workoutDrafts` 使用稳定 `itemId`/`setId` 合并：两设备改不同组时合并保留双侧；同组并发修改记录至 `db.syncMeta.conflictLog` 并保留可恢复冲突快照，绝不按下标擦除。
- 训练进行中收到远端同步时入待处理队列，禁止热替换运行快照与 journal。
- 迁移前自动在本地创建受保护恢复点；数据回滚前检测到比备份更新的 `history` 记录时阻止静默全库覆盖，输出保新数据方案。

## 9. 任务壳与 V7 视觉规范
- 统一全屏任务壳挂载于 `document.body` 顶层容器 `#trainingTaskShellRoot`（规避 `#workout` 祖先 transform/overflow），header / 唯一滚动 content / in-flow footer 三段 flex 布局；通过 `visualViewport` 与 `env(safe-area-inset-*)` 适配软键盘；背景与底栏设为 `inert`；接入 `navStack` 与 `focusTrap`。
- 复用 `60-v7-tokens.css` 语义 token 与 `2.75rem`（44px）触控目标；不新增断点（沿用 360/480/640）；深色模式 token 仅放在 `37-dark-mode.css`。

## 10. 切换开关与渐进退场
- P02–P06 先并行上线统一纯引擎与适配器，P07 将旧写路径（`openActionLibraryFromWorkout`, `showWorkoutLibrary`, `editActionFromLibrary`, `addPrescriptionActionToPlan`, 旧 `.v7-workout-editor-sheet`）全面委托或移除，仅保留一条权威读写链路。
