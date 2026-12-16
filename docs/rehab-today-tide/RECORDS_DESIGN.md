# Rehab Tide — Phase 02 Records 设计说明（RECORDS_DESIGN.md）

## 1. 设计理念与独立视觉节奏

Records 模块定位为 **Tide × Personal Health Journal × Data Editorial**——不是传统堆满圆环或工业仪表盘的监控屏，而是用户观察长期身体变化、训练历史、饮食账本与阶段复盘的个人健康档案空间。

- **Today（状态与行动）**：今日概览、即刻开始的计划、全屏潮汐头区。
- **Workout（任务与执行）**：待完成动作、DoseV2 校验、专注圆盘计时与执行结算。
- **Records（数据与时间）**：克制的水平线潮汐呼应（Phase 02.1 进一步收敛为 `96px` 且底色收敛至 `--light → --sky → --base`），隐藏非日期依赖页面的多余日期选择条（仅在总览与饮食页显示 `#rcDateStrip`），将首屏空间让渡给趋势图表、餐次账本、训练记录、月历网格与阶段报告正文。

### 材质与克制原则

- **Liquid Glass 边界**：仅用于主导航胶囊、浮动日期选择器、紧凑单行选点读数胶囊（`.rcPlotReadoutGlass`）、快捷操作悬浮球与抽屉弹窗；图表坐标区、网格、历史记录列表均承载于稳定的纸面实底（`--surface` / `--inlay`），不为每条记录添加独立模糊背景。
- **非纯色依赖**：折线主辅序列同时采用实线/虚线与圆形/菱形节点区分；日历四域采用方形（训练）、圆形（饮食）、菱形（体重）、描边方框（康复）结合文字与数值共同表达；饮食柱状图与热力图配备完整图例与键盘焦点提示。

---

## 2. 信息架构与三套独立时间轴

在不新增第 6 个一级导航的前提下，Records 内部通过 **5 段轻量分段器（总览 / 饮食 / 体重 / 训练 / 日历）+ 顶部独立胶囊入口（阶段报告 / 归档）** 组织 6 个功能域：

1. **全局记录日期（`S.selectedDate`）**：支持 `< 前一天 / 日期选择器 / 后一天 >` 与 `回今天`，同步驱动总览、饮食与日历选中日。
2. **图表趋势范围与账本窗口（`S.weightTrendRange` / `S.weightGranularity` / `S.weightRecordRange`）**：独立于全局记录日期，互不误覆盖。
3. **报告统计周期（`S.reportKind` / `S.reportWeekAnchor` / `S.reportMonthAnchor`）**：周报与月报严格隔离各自周期，切换历史周期绝不误显示其他周期内容。

### 目标偏好与演示调试隔离（Phase 02.1）

总览首屏严格精选 3 个最关键真实指标并把近期趋势图提前到 `390×844` 首屏内，同时分离两类顶栏入口：
- **用户目标偏好（`#goalPrefsBtn`）**：仅调整目标列表（`multi` / `fatloss` / `gain` / `rehab` / `unset`）、热量与目标体重参考及对应首屏优先级，**绝不重置用户已录入记录**。
- **演示与测试设置（`#demoSettingsBtn`）**：集中收纳 7 套情景档案切换（重置示例集）、饮食 AI 故障模拟（无配置 / 图片不支持 / 网络失败 / 超时等）、报告 AI 失败开关与小米蓝牙体脂秤实验门禁，保持主产品界面自然安静。
- **无减脂目标保护**：`rehab` 目标即使设有 `2000 kcal` 预算，只要 `dietGoalType` 未设为减脂，绝不自动归类为减脂模式；`unset` 状态不显示 BMI、目标进度或营养达标百分比。

### 各子模块首屏与阅读序优化（Phase 02.1）

- **饮食**：紧缩顶部宏营养条高度（移动端维持紧凑三列），将目标设定、联网核实规则与「整理同类食物」收纳进「管理」抽屉，优先把「今日餐次账本」送入首屏。
- **体重**：重组为 `最新体重与变化 → 趋势图 → 阶段指标 → 历史记录`，将 BMI / 目标体重 / 区间变化后移至趋势图下方，隐藏全局单日日期选择器，选点读数收敛为单行胶囊，让体重曲线成为主视觉焦点。
- **训练与康复**：头部明确标注各指标统计窗口（本周至今 / 本周已填疼痛 vs 累计已填），主区通过「训练历史 / 康复追踪 / 训练洞察」三段子标签分流（默认展示实际训练记录；纯康复目标默认突出康复追踪），避免三条超长流垂直堆叠。
- **日历**：合并年月跳转与记录类型筛选条，优先渲染 7 列月历网格与形状/颜色双编码图例，单日档案紧随其后。
- **报告**：改为阅读优先序 `周期选择 → 核心统计快照 → 阶段分析正文 → 版本与报告管理区（.rcReportMgmt）`；未生成周次通过 `.rcEmptyPromptCard` 突出生成按钮；采用真实 ISO-8601 周历算法（`isoWeekKey` / `isoWeekRange`），并以记录内容 FNV-1a 哈希校验快照过期（同条数只改数值也可检出），跨模块统一调用 `dedupeSessions` 对共享 `sessionId` 去重不重计时长。

---

## 3. 集中式图表 Token 体系

所有图表与热力图颜色均在 [records.css](records.css) 的 `html[data-module="records"]` 中集中映射自 `RehabPalette.tokens()`，无任何散落硬编码色值（详见 [TOKENS.md](TOKENS.md) 与 [CONTRAST.md](CONTRAST.md)）：

- `--rc-chart-axis` / `--rc-chart-grid` → `var(--line)`
- `--rc-chart-label` → `var(--dim)`
- `--rc-chart-series-1` → `var(--chart-4)`；`--rc-chart-series-2` → `var(--companion)`
- `--rc-chart-goal` → `var(--success)`
- `--rc-chart-area-top` → `var(--chart-3)`；`--rc-chart-area-bottom` → `var(--chart-2)`
- `--rc-chart-point-fill` → `var(--surface)`；`--rc-chart-point-active` → `var(--accent)`
- `--rc-chart-tooltip-bg` → `var(--sheet)`；`--rc-chart-tooltip-border` → `var(--rim)`
- `--rc-heat-0` .. `--rc-heat-4` → `var(--hover)`、`color-mix(--chart-1 46%, --inlay)`、`var(--chart-1)`、`var(--chart-3)`、`var(--chart-4)`

---

## 4. 统一数据口径、事实隔离与核心业务约束

1. **来源与确定性隔离**：饮食明细严格区分 `食物库`、`手动录入`、`kJ 换算`、`AI 估算` 与 `已核实`（绝不用绿勾掩盖未核实 AI 结果）；有氧消耗标注 `MET 估算`；报告区块分别标注 `客观记录`、`统计结果`、`离线规则`、`AI 分析（本地模拟）`、`AI 建议（不自动生效）`。
2. **零值与缺失值区分**：未记录饮食显示 `未记录`（7 日柱图标记 `未记` 虚线而不画 0 kcal 柱）；疼痛 `null`（`未填写`）不折算为 `0/10` 参与疼痛均值；休息日显式标注 `休息日`，空白日明确告知「无记录不代表训练失败，也不代表摄入为 0 kcal」。
3. **AI 饮食核实与 `aiFoodSaveDecision`**：完全复现生产 `search-policy-pure.mjs` 判定逻辑——编辑已核实或需核实候选的任意字段立即触发 `invalidated` 并清空原证据；单项保存与批量「全部添加」均受 `aiFoodSaveDecision` 约束，未核实/待确认/已失效条目会被跳过并列出原因。
4. **同名单动作与 PR 边界**：`单腿硬拉（act-rdl-rehab）` 与 `单腿硬拉（act-rdl-strength）` 按唯一 `actionId` 隔离；力量 PR 排行（Epley 1RM，`reps ≤ 12`）严格排除康复动作；跨目标共享训练（同一 `sessionId`）实际时长仅计一次。
5. **康复处方与报告保护**：最新有效 `R8` 与历史只读 `R7/R6` 明确区分；`观察中 (watch)` 不阻断执行；`已停做 (stopped)` 不提供解除绕过按钮；报告版本保留上限 3 份，历史版本保存生成时指标快照，原始记录修改后旧快照不变仅提示可重新生成；AI Coach / Plan Studio 仅作上下文移交与只读提案，绝不自动改写计划或处方。

---

## 5. 长期大数据量渲染策略与生产与原型差异记录

- **长期数据演示规模**：[records-fixtures.js](records-fixtures.js) 构造了跨度超过 14 个月（`2025-10`–`2026-12`）的 ~145 条体重、~200 条饮食、~95 次训练与 26 周热力图，以及跨年/闰年日历。
- **渲染优化策略**：
  1. 仅挂载当前活跃镜头 DOM（切换子视图不保留隐藏镜头重节点）。
  2. 体重长列表仅平铺最新 3 条，其余按 `YYYY-MM` 分组折叠；训练长历史按月分组并支持渐进加载更多（默认步长 18/24 条）。
  3. 体重趋势在 `1年` / `全部` 下默认自动切换周均/月均聚合；不逐行施加 `backdrop-filter`。
- **生产代码与既有文档差异对齐记录**：
  - 生产 `health-weight.js` 粒度枚举为 `record / week / month` 且仅在 `year / all` 显示切换条；原型已严格按生产对齐，并在 `week/month/quarter` 下保持纯原始记录口径。
  - 生产 `health-weight.js` 暂不支持体重行内编辑；原型保留新增、删除与 5 秒撤销，并在界面中诚实说明不冒充编辑能力。
  - 生产历史日期补录当前仅支持体重与康复周记录；原型中对历史日期饮食/运动补录明确标注 `原型扩展 · 待确认`。
  - 生产 `reportVersionPure` 删除版本不带撤销；原型按生产语义直接移除当前版本并保留同周期其余版本。
  - 生产 `records` 顶部原本为 5 个一级子视图、报告从模态入口打开；本设计将 `阶段报告` 放在顶部快捷胶囊同时承接总览与子模块跳转，兼顾低拥挤度与直达性。

---

## 6. 未来生产集成清单（供 Sol 后续接入参考）

| 能力域 | 需复用的生产模块 | 接入注意事项 |
|---|---|---|
| **数据读写与软删除撤销** | `data-records.js`、`data-views.js`、`data-utils.js` | 保持 ID 软删除（`deleted` + `updatedAt`）与 IndexedDB 同步；保留 04:00 跨日截断口径 |
| **饮食、AI 识别与证据** | `health-diet.js`、`food-log.js`、`fooddb.js`、`food-evidence.js`、`food-evidence-pure.mjs`、`food-ai-normalizer-pure.js`、`search-policy-pure.mjs` | 直接复用 `aiFoodSaveDecision`、`verifyAiFood`、`invalidateFoodVerification`、`foodAliasGroups` 与 `ai-vision-pure.mjs` 错误分级 |
| **体重、趋势与蓝牙秤** | `health-weight.js`、`mi-scale-pure.js`、`mi-scale-web-bluetooth.js`、`health-summary-pure.js` | 保持 `experiments.miScaleBle` 与 `supportInfo()` 门禁；`goalWeight` 如需展示目标线需从 `db.health.dietGoal.targetWeight` 读取 |
| **训练历史、PR 与康复处方** | `health-exercise.js`、`history-view.js`、`action-history.js`、`pr-tracker.js`、`volume-heatmap.js`、`health-profile.js`、`rehab-policy.js`、`action-identity.js` | 生产集成时建议将 `action-history.js` 与 `pr-tracker.js` 升级为优先匹配 `actionId / prescriptionActionId`（当前生产按名称匹配），并注意 `sessionId` 去重 |
| **周报/月报与版本管理** | `report-panel.js`、`report-metrics-pure.js`、`report-version-pure.js`、`weekly-summary.js` | 复用 `LIMIT=3` 不可变版本快照、`buildPeriodReportContext` 与按任务模型选择器；AI 建议移交 Plan Studio 审阅而不直接改写计划 |
| **主题与跨页保活** | `palette.js`、`appearance.js`、`training-runtime.js`、`workout-tab-lock.js` | 复用 `RehabPalette.tokens()` 与生产训练会话运行时（原型内未再造第二套运行时） |
