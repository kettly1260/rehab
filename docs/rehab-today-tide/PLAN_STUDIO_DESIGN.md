# Rehab Tide — Phase 05 Plan Studio 设计说明（PLAN_STUDIO_DESIGN.md）

## 1. 产品定位与视觉风格

**Tide × Adaptive Training Planner × Personal Intelligence**

Plan Studio 是 Rehab Tide 的多目标训练计划工作台，负责连接个人长期目标、有效康复处方、训练资源、记录反馈与 AI 计划调整能力。

### 视觉与表面边界
- **不新增第 6 个一级导航**：保持顶部/底部五栏主导航（`今日 / 训练 / 记录 / AI 教练 / 我的`），由五模块内部对应上下文入口进入 [plan-studio.html](plan-studio.html)。
- **反管理后台原则**：拒绝密集工程化表格、同等权重卡片堆叠、单动作多状态标签轰炸以及任何内部工程术语（如 `ChangeSet`、`JSON`、`P0`）暴露在主界面。
- **Liquid Glass 边界**：玻璃质感仅用于主导航、粘性页头 `#psStickyHeader`、底部安全撤销条 `#psUndoBar` 与弹窗抽屉 `<dialog id="quickSheet">`；周日历条、单日任务清单与时间统计表面全部使用稳定清晰的实底表面（`--ps-surface` / `--ps-inlay`）。
- **完全继承 Tide 六套主题**：`Forest`、`Ocean`、`Sage`、`Graphite`、`Amber`、`Lavender` × 浅/深/跟随系统 + 自定义命名主题，全部语义色在 [plan-studio.css](plan-studio.css) 中由 `RehabPalette.tokens()` 动态衍生，零硬编码十六进制色值。

---

## 2. Phase 05.00 配置契约预检（PS-00）

### 2.1 三层隔离存储与跨页持久性
在 [tide-shell.js](tide-shell.js) 建立统一原型演示配置源，彻底消除「Profile 改完预算切页回来后恢复默认 30 分钟」的问题：
1. **已确认配置层（`TideShell.demoConfigStore`，键 `rehab.tide.v3x.demoConfig.v1`）**：持久化经过筛选与脱敏的非凭据配置（档案、体重、体型目标、多目标预算、可用时间、处方版本历史、方案库、长期规则、AI 路由标识），严格执行 `assertNoSecrets()` 拦截任何 `apiKey` / `maskedKey` / `secretKey` / `password` / `baseUrl`。
2. **草稿层（`TideShell.demoDraftStore`，`sessionStorage`）**：仅会话内临时草稿（如未保存编辑、预览方案），绝不覆盖已确认配置。
3. **已应用计划层（`TideShell.planStudioStateStore`，键 `rehab.tide.v3x.planStudioState.v1`）**：保存 Plan Studio 周计划、单日任务修改、审阅建议队列与安全撤销批次。
4. **跨页快照信封（`TideShell.planStudioHandoff`，键 `rehab.tide.v3x.planStudioSnapshot`）**：[profile.js](profile.js) 通过 `hydrateFromStore()` 在初始化时恢复已保存状态（仅首次初始化或用户显式重置才重建默认数据），并通过单调递增修订标识 `pf-rev-<seq>-<digest>` 供 Plan Studio 检验 `checkFreshness()`，一旦 Profile 修改配置或处方，工作台顶部弹出同步条并将旧版本建议标记为 `已过期（需核对）`。

### 2.2 全动作统一停做保护与完整替换禁忌继承
在 [profile-prescriptions.js](profile-prescriptions.js) 中移除特例化判断，构建统一解析流程 `buildUnifiedParsedAction()`：
- 剥离条件句（如「如果出现疼痛停做」）后匹配无条件停做关键词，任意动作（如「坐姿末端伸膝明确停做」）均立即转为 `stopped`、`0 组`、`painRule = '禁止'`。
- **完整替换模式（`updateMode = 'replace'`）**也不得无依据删除当前有效停做禁忌：未提及的 `stopped` 动作会自动进入 `protectedStoppedActions` 并保留在最终版本中，仅当存在明确康复师复诊来源与恢复依据时才允许核对恢复。
- 无法可靠识别的自然语言直接进入 `needs_review` 人工核对项，不扩充关键词冒充临床规则引擎，不编造动作名、部位、痛感或署名。

### 2.3 模式感知剂量契约与单次调整关联版本
- 在 `TideShell.doseContract.evaluateDose(dose, status)` 中显式区分 **`unknown`（未知）/ `zero`（零）/ `not_applicable`（不适用）**，并按执行模式校验必填字段：
  - `reps` / `alt-reps` / `manual-reps`：必须同时具备整数 `sets >= 1` 与整数 `reps >= 1`（`work` 为不适用）。
  - `paced-reps`：还需具备正数 `repDurationSec`（或 `work > 0`）。
  - `hold` / `alt-hold` / `timed-set`：必须具备 `sets >= 1` 与 `work > 0`（`reps` 为不适用）。
  - `repeated-hold`：必须同时具备 `sets >= 1`、`reps >= 1` 与 `holdSec > 0`。
- 绝不允许「因 `sets` 有数值就判定剂量完整」；不完整剂量在 Plan Studio 中显示 `待确认` 且无法进入普通开始训练队列。
- 单次训练调整（`sessionAdjustments`）绑定 `sessionId`、`sessionDate` 与 `rxVersionAtTime`，确认新处方后所有旧版本单次调整自动标记 `needsRecheck: true`，绝不变成长期默认剂量。

---

## 3. 体型目标自由周期设置（PS-01）

在 `TideShell.bodyGoalCalc` 与 [profile-health.js](profile-health.js) 中废除固定 2 周（`Math.max(2, ...)`）和 7 天（`Math.max(7, ...)`）限制：
- **输入方式**：提供 `1 / 2 / 4 / 8 / 12 周` 快捷选项、任意有效周数、任意有效天数（支持 `3 天`、`5 天` 等不足一周周期）以及直接选择目标日期，四者双向联动。
- **变化速度公式**：$\text{目标平均每周变化} = \frac{(\text{目标体重} - \text{当前体重}) \times 7}{\text{目标天数}}$，并明确声明仅为目标速度计算，非精确脂肪变化或保证达成日期。
- **五维度严格分离**：区分「用户期望周期」「可行性评估」「AI 推荐周期」「实际选中周期」「按记录重估进度」。小幅度目标允许生成短于 2 周的候选方案；激进或与康复处方冲突的期望允许输入但展示冲突原因与温和替代方案，绝不生成极端热量缺口或额外高冲击训练。
- **按我的目标周期生成方案**：自定义周期真实改变生成请求参数（`requestParams`）、热量估算、参考达成日期与预览结果；更改目标体重或周期后立即将旧 `dietGoal` 标为 `staleNeedsReeval`，绝不未经确认覆盖饮食目标；达到目标后建议转为独立观察周期的「维持体重」，不自动关闭康复/力量/有氧目标，不把短期波动判为减脂完成。

---

## 4. Plan Studio 五大功能区与核心业务契约

| 功能区 | 视图标识 | 核心职责 |
|---|---|---|
| **1. 周计划（主工作台）** | `week` | 优先呈现 7 天日历条（含休息日虚线标、多目标色点、当日去重时长）、多周切换概览、周预算与各目标进度、近期 3–7 天视图、切换具体计划与休息日预览确认。 |
| **2. 单日训练** | `day` | 按执行顺序排列热身/主训/放松；已完成动作折叠收纳且可回看；待确认与停做项明确隔离且禁止直接开始执行；支持排序、完整 DoseV2 剂量与休息调整、更换/添加/删除未受保护动作、指定目标日期移动、锁定、查看历史、保存/载入方案及直接进入 Workout。 |
| **3. 计划简报与周期** | `brief` | 独立配置训练覆盖周期（今日 / 1–12 周 / 任意周数 / 起止日期 / 延续旧计划 / 仅调剩余周期），准确处理跨月/跨年 ISO 周、首尾不完整周按比例分配频次，及跨复诊日期标注「处方届时需重核」；生成前呈现完整 Plan Brief。 |
| **4. 目标、时间与规则** | `goals` | 区分 Profile 长期目标配置 vs 本次计划临时覆盖；可用时间冲突展示净差额与解决选项，不静默缩减任何目标；呈现共享动作 `(n - 1) × T` 省时明细与独立频次口径；管理 5 种作用域的长期规则。 |
| **5. 调整与审阅** | `review` | 自然语言范围解析（单日/指定动作/剩余周期/体型周期/规则识别/歧义反问）及 AI 失败本地备用降级；「计划调整建议」逐项对比（接受 ≠ 已应用，批处理跳过处方/锁定/拦截项）；版本校验与原子应用；基于字段级 Diff 的安全差异撤销。 |

### 4.1 共享训练与准确时间/频次口径（[plan-studio-engine.js](plan-studio-engine.js)）
- **实算与贡献严格分离**：单个动作实例无论归属 2 个还是 3 个及以上目标，在实际训练时长中仅计入 1 次物理耗时（`actualPlannedMin`），同时保留全部有效目标归属并在各自目标贡献中累计；真实省时严格按 $(n - 1) \times T$ 累加，禁止固定扣除 `15 分钟` 或固定比例。
- **身份与日期隔离**：严格按稳定 `actionId` 与 `date` 区分（如同名动作 `act-rdl-rehab` 与 `act-rdl-strength` 在同一天绝不合并；同一动作在不同日期绝不去重）。
- **估算诚实性**：`manual-reps` 输出基于单次区间 `[2.5s..4.0s]` 的估算范围（如 `约 4–5 分钟`）；存在未知剂量项时明确标识 `(+N 项待确认)`，绝不输出虚假精确总时长。
- **频次独立统计**：分别统计训练天数、实际会话次数（同日不同 `sessionId` 分别计次）、各目标完成次数（共享会话分别贡献但实际会话仍计 1 次）与动作执行次数。

### 4.2 事务应用、字段级安全撤销与 Phase 05.1–05.2 加固
- **同一处方门禁统一覆盖全部任务源与执行入口**：主计划与所有备选计划同步更新、方案库载入、手动添加、替换动作、简报生成、`checkDayRxConsistency()` 启动前一致性核对，以及 `workout.js` 的 `startSession()` / `openActiveConflictSheet()` 退场后 `launchFreshSession()` 同步原子检查（`validateItemsAgainstLatestRx()` + `applyLatestRxToDraft()`）均校验同一份 `PlanStudioHandoff` 最新处方；`applyLatestRxToDraft()` 按 `timed-set` / `repeated-hold` / `hold` / `alt-hold` / `paced-reps` 统一写回 `setDurationSec`、`holdSec` 与 `repDurationSec`，且校验不仅比较版本号，即便版本徽标已显示最新版而剂量秒数仍滞留旧值同样拦截（只有用户单次手工改写才带 `userOverrideRxVersion` 豁免）；在「已有进行中的训练」弹窗点击「放弃当前并开始新训练」时先 `await sheet.dismiss()` 关闭确认窗（不提前清空 `S.session`、`S.pipOpen`、`sessionBar` 或完成进度），再在同一无 `await` 同步路径内执行最新处方校验与必填剂量检查，仅全数通过后才替换既有会话并启动新训练，若被拦截则弹窗阻止且完整保留原会话、累计时长与底部计时浮条；用户锁定仅保护计划编排，`doseConfirmedRxVersion` 未确认新版本前遇新版「待确认」剂量仍强制降回待确认隔离区（`sets: null`、`isTaskExecutable = false`）；Profile 解析器对同一动作前后冲突描述强制路由至 `needs_review` 人工核对。
- **应用前校验（`validateBatchForApply`）与同批冲突防护**：逐一核对目标计划身份 `targetPlanId`（严禁跨计划把主计划建议应用到备选计划）、基础计划版本 `basePlanVersion`、Profile 修订标识 `profileRevisionId`、处方版本 `rxVersion`、非空真实任务绑定（跨模块 `unbound_proposal` 须先关联具体任务才可接受/应用）、严格合法剂量（整数组数 `>= 1`、非负休息、模式必填字段完整且前后有实际字段差异）、已完成/锁定保护、处方剂量保护、长期规则保护，以及同批多条变更的字段级碰撞检测（不同字段修改自动基于批前基线合并，修改相同任务同一字段且目标值冲突时以 `batch_field_conflict` 整体中止）。
- **原子执行（`applyAcceptedChanges`）、真字段级撤销（`undoAppliedBatch`）与跨周期数据纯净度**：若选中批次中任意一项发生冲突，整体中止且零部分应用；撤销在检验 `plan_mismatch` 时优先早退拒绝且绝不消费原计划批次的撤销资格（`undone` 保持 `false`），放行后按 `fieldChanges[]` 逐字段回滚未与后续批次冲突的键（同时保护后续已完成训练、手动编辑与新版处方）；续排与重新生成统一关闭 `isInitialDemo` 标记（绝不生成任何未来已完成任务）并通过日期作用域 `makeTaskId` 保证全局任务 ID 100% 唯一，同时在重排时保留无冲突锁定任务、遇休息日或周期冲突时通过 `#psRegenLockConflictSheet` 交由用户确认。
- **跨模块 Workout 真实移交（`TideShell.workoutHandoff`）与长标题分离**：从 Plan Studio 进入 `workout.html?from=plan-studio` 时传递当日真实可执行清单、最新处方版本号（如 `R9`）与已隔离的停做/缺参项列表，并在 Workout 顶部将长计划标题与副标题日期徽标 `YYYY-MM-DD · 处方 R9` 分离显示；多周视图副标题同步明确标注 `计划 N 天 · 跨 M 个自然周`。
- **移动端减法与自然文案**：390px 下二级分段导航 5 项均首屏全见且零横向裁剪；预算冲突采用单行紧凑提示让周日历保持高区首屏；全部面向用户界面的文案剔除 `DoseV2 / 执行门禁 / 原子应用 / ChangeSet` 等工程术语。

---

## 5. 留给 Sol 的生产集成清单

| 生产能力域 | 目标生产模块 | 集成与改造要点 |
|---|---|---|
| **体型周期与能量估算** | `goal-plan.js`、`health-summary-pure.js` | 移除 `normalizeBodyPlan()` 中的 `Math.max(7, ...)` 强制下限；支持传入 `desiredDurationDays` / `desiredTargetDate` / `cycleMode`；将 `goal-plan.js` 的AI Prompt 参数与返回归一化扩展为保留用户自定义周期并输出 `feasibility` 与替代方案；更改周期时为现存 `dietGoal` 标记 `needsReeval: true`。 |
| **多目标与可用时间模型** | `data-schema.js`、`src/features/profile/` | 新增 `db.health.trainingGoals[]`、`db.health.availability` 与 `db.ai.longTermRules[]`；实现旧版单一 `weeklyGoalSessions` 到多目标结构的幂等迁移；严禁将多个启用目标压缩为单个总分钟上限。 |
| **康复处方权威与版本边界** | `rehab-policy.js`、`health-profile.js` | 对齐通用无条件停做正则；在完整替换流程中强制携带未提及的 `stopped` 禁忌；解耦 `prescriptionStatus`、`sourceKind`、`executionPolicy`；为 `sessionAdjustments` 绑定 `sessionId` 与 `rxVersionAtTime`，处方升级时自动触发 `needsRecheck`。 |
| **DoseV2 与时长编译** | `training-dose-pure.js`、`training-compiler-pure.js`、`routine-library.js` | 直接复用 `normalizeDose()` 与 `compileWorkoutPlan()` 输出的阶段时长；区分 `manual-reps` 估算范围与计时模式精确秒数；保留 `null` 与 `0` 的严格语义。 |
| **统一日程、共享统计与审阅** | `plan-store-pure.js`、`plan-ai-pure.js`、`plan-auto-adjust.js`、`plan-ui.js` | 在日常计划任务模型中补齐 `goalIds[]`、`sessionId`、`rxVersion`、`doseSource`、`locked`；移除 `capStructuredItems()` 对有效处方动作的静默截断；将 AI 调整输出统一接入带版本号的审阅队列与字段级差异撤销日志。 |
| **器材与跨模块移交** | `plan-equipment.js`、`advice-panel.js`、`report-panel.js` | 将 AI Coach 与 Records 的调整建议统一写入只读提案队列并跳入 Plan Studio 审阅；复用 `workout-engine.js` 运行时执行当日非停做、剂量完整的动作集合。 |

---

## 6. 自定义体型周期的数据迁移与旧方案兼容需求

1. **旧版 `db.health.bodyPlan` / `weightPlan` 兼容**：
   - 旧记录中仅包含 `{ fast, moderate, slow }` 或 `{ conservative, moderate, aggressive }` 且带有 `days >= 7` 截断值。读取旧方案时，保留原 `days` 与 `pace` 展示，同时新增可选字段 `custom`、`cycleMode: 'recommended' | 'custom'`、`desiredDurationDays` 与 `desiredTargetDate`，不破坏旧存档的反序列化。
2. **旧版 `db.health.dietGoal` 兼容与重估标记**：
   - 旧 `dietGoal` 无 `desiredDurationDays`、`source` 与 `needsReeval` 字段时，迁移默认补为 `source: 'legacy_recommended'`、`needsReeval: false`；当用户在新版 UI 修改目标体重或自定义周期但尚未确认新方案前，仅置位 `needsReeval: true` 提示重估，**绝不清空或静默覆盖现有 `dailyCal` 与三大营养素目标**。
3. **旧版 `weeklyGoalSessions` 向 `trainingGoals[]` 迁移**：
   - 若用户尚未建立 `trainingGoals[]`，按当前 `goalType`（如存在康复记录则生成 `goal-rehab`，并按旧 `dailyTrainMin` / `weeklyFreq` 迁移主要力量或减脂目标），迁移标记为幂等且可追溯来源，避免重复创建默认目标。
4. **维持期目标兼容**：
   - 当旧版只有 `'loss' | 'gain'` 两态时，扩展 `'maintain'` 状态与独立 `maintainObserveDays`（默认 28 天），维持期统计走移动均线与蛋白保持口径，不强制套用 `7700 kcal/kg` 减重换算。
