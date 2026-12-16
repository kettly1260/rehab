# Rehab Tide 全产品功能映射表（阶段五：Plan Studio 模块完成）

> **设计基线**：所有模块共用同一套 `RehabPalette.tokens()`（[palette.js](palette.js)）、[today.css](today.css)、[tide.js](tide.js)、[appearance.js](appearance.js) 与共享壳层 [tide-shell.css](tide-shell.css) / [tide-shell.js](tide-shell.js)。  
> **工程边界**：本目录为静态交互原型，不修改生产 `data.db` / IndexedDB / 训练运行时与处方规则；所有原型模拟操作均有明确标注。

---

## 一、全产品模块状态与导航接入

| 模块 | 原型入口 | 当前状态 | 导航与主题 |
|---|---|---|---|
| **1. 今日（Today）** | `index.html`、`today.css`、`today.js` | **已验收冻结**（仅接入 `训练` → `workout.html`、`记录` → `records.html` 与 `#bar` 随滚动消失，保持既定视觉） | 共用 6 套主题与日/夜 |
| **2. 训练（Workout）** | `workout.html`、`workout.css`、`workout.js` | **阶段一核心视觉与交互验收冻结**（剩余集成项已转入下表清单，不再自研运行时） | 共用 Tide 头区、圆盘执行与抽屉栈 |
| **3. 记录（Records）** | `records.html`、`records.css`、`records-fixtures.js`、`records-charts.js`、`records-diet.js`、`records-weight.js`、`records-training.js`、`records-calendar.js`、`records-reports.js`、`records.js` | **阶段二及 02.1 定向修订完成，回归通过**（[RECORDS_DESIGN.md](RECORDS_DESIGN.md) · [RECORDS_ACCEPTANCE.md](RECORDS_ACCEPTANCE.md)） | 独立目标偏好 vs 演示设置、6 域首屏优化、ISO 周历、95 PASS / 1 BLOCKED (`G15`) |
| **4. AI 教练（Coach）** | `coach.html`、`coach.css`、`coach-fixtures.js`、`coach-models.js`、`coach-context.js`、`coach-attachments.js`、`coach-evidence.js`、`coach-messages.js`、`coach.js` | **阶段三完成，待用户验收**（[COACH_DESIGN.md](COACH_DESIGN.md) · [COACH_ACCEPTANCE.md](COACH_ACCEPTANCE.md)） | 编辑式三栏桌面/悬浮移动、1,040 条冷历史、75 PASS / 1 BLOCKED (`G06`) |
| **5. 我的（Profile）** | `profile.html`、`profile.css`、`profile-fixtures.js`、`profile-health.js`、`profile-prescriptions.js`、`profile-library.js`、`profile-ai.js`、`profile-preferences.js`、`profile-data.js`、`profile.js` | **阶段四完成，待用户验收**（[PROFILE_DESIGN.md](PROFILE_DESIGN.md) · [PROFILE_ACCEPTANCE.md](PROFILE_ACCEPTANCE.md)） | Tide × Settings Studio 桌面三栏/移动分层、A–F 6 域、176 PASS / 1 BLOCKED (`J18`) |
| **6. Plan Studio** | `plan-studio.html`、`plan-studio.css`、`plan-studio-engine.js`、`plan-studio-fixtures.js`、`plan-studio-views.js`、`plan-studio.js` | **阶段五及 05.1 / 05.2 收尾完成，待冻结验收**（[PLAN_STUDIO_DESIGN.md](PLAN_STUDIO_DESIGN.md) · [PLAN_STUDIO_ACCEPTANCE.md](PLAN_STUDIO_ACCEPTANCE.md)） | 非第 6 一级 Tab，保留 5 模块双向入口（含 `TideShell.workoutHandoff` 实时处方门禁）；共用 6 套主题；81 PASS / 1 BLOCKED (`I06-KBD`) / 1 DEFERRED (`PROD-01`) |

---

## 二、阶段一 Workout 生产集成清单（UI 方向已冻结，由 Sol 复用生产模块接管）

> **策略约定**：不再在原型中重造或模拟复杂训练引擎；以下剩余剂量精度、完成判定与运行时细节均在后续生产接入阶段复用现有模块完成。

| 分类 | 待在生产接入阶段对齐的真实能力 | 复用的生产模块 |
|---|---|---|
| **剂量精度与处方规则** | 双侧顺序（`both-sequential`）逐侧独立计组；`applyDosePatch` 逐组差异覆盖确认；缺失处方值保持 `null` 与门禁校验；最新有效处方（如 R8）覆盖旧限制与 AI 推断；存为方案（Routine）深拷贝保留用户改写后的 DoseV2 | `training-dose-pure.js`、`training-compiler-pure.js`、`routine-library.js` |
| **训练完成判定** | 仅全部目标组次完成的动作标记完成，中途结束正确区分已完成/未完成；有氧 `≥20 秒` 才计入正式历史与 MET 消耗；计划任务完成率、漏做与平均 RPE 回写每日计划 | `workout-engine.js`、`workout-cardio-pure.js`、`workout-core.js` |
| **运行时与跨模块保活** | 12 小时未完成会话恢复（Journal）；多标签页互斥锁（`workout-tab-lock.js`）防静默覆盖；跨页面真实浮条（`.tideSessionBar` 暂停/恢复/回到执行/结束图标）直连生产运行时；Wake Lock、MediaSession 锁屏控制、WebSpeech/Legado 语音队列与画中画 | `training-runtime.js`、`workout-state.js`、`workout-tab-lock.js`、`workout-wakelock.js`、`workout-media-session.js`、`workout-voice.js`、`workout-pip.js` |

---

## 三、阶段二 Records 全能力映射（覆盖全部生产模块）

> **布局原则**：不复制 Today 的卡片堆叠或 Workout 的待办列表，以「顶部大字核心指标 + 细线数字账本 + 统一纸面双栏图表与时间线」为焦点的健康数据日志。

| 生产功能域 | Tide Records 入口 | 完整功能与交互覆盖 | 生产复用模块 |
|---|---|---|---|
| **记录总览与统计周期** | `总览` 镜头（`#rcLensSeg` `overview`） | `周 / 月` 周期切换、训练次数/时长同比变化、连续记录天数（Streak）、近 7/10 次多维曲线切换（体重 / 热量 / 负荷 / 疼痛与 RPE）、近两周节律条（点按跳日历）、周报疲劳评估摘要与上下文 AI 提示、统一健康时间线（按域筛选 + 5 秒可点击撤销删除） | `src/features/records/index.js`、`history-view.js`、`data-records.js` |
| **饮食记录与营养目标** | `饮食` 镜头（`diet`） | 今日总摄入 / 剩余状态判断（空间充足 / 节奏良好 / 接近目标 / 超出目标）、`减脂 / 增肌` 目标模式实时重算三大营养素目标、蛋/碳/脂进度条、早餐/午餐/晚餐/加餐分组折叠、单条编辑、软删除与 5 秒撤销、近 7 天热量与蛋白柱图 | `health-diet.js`、`food-log.js`、`health-summary-pure.js` |
| **AI 食物识别与联网核实** | `openDietSheet('ai')` | 文本识别（`food.text`）与图片识别演示（`food.vision`）、解析草稿内联修改、`联网核实` 证据徽标、**修改任意字段自动失效核实状态并提示重核**、单条添加或「全部添加」带 5 秒批量撤销 | `food-log.js`、`food-evidence.js`、`ai-vision-pure.mjs`、`search-policy-pure.mjs` |
| **手动食物录入、kJ 换算与别名合并** | `openDietSheet('manual')` + `openEditFoodSheet()` + `openFoodDedupeSheet()` | 食物库/历史检索联想、**`千卡 kcal ↔ 千焦 kJ`（÷4.184）双向即时换算**与实时摄入预览、修改餐次与每 100g 数值、**AI 合并历史同类食物**（规范「煎鸡胸 / 鸡胸肉煎」等别名） | `health-diet.js`、`food-log.js`、`fooddb.js` |
| **体重录入、小米蓝牙秤与趋势** | `体重` 镜头（`weight`）+ `openWeightSheet()` | 最新体重、较上次差值、基于身高实时计算 BMI 及分级（偏瘦/正常/偏胖/肥胖）、`小米体重秤蓝牙读取（实验功能演示）` 填充体重与阻抗、`7天 / 30天 / 90天 / 1年 / 全部` 范围、**`日 / 周 / 月` 聚合粒度**、目标虚线参考线、日均变化与阶段判断、`周 / 月 / 年 / 全部` 周期翻页账本 | `health-weight.js`、`mi-scale-web-bluetooth.js`、`mi-scale-pure.js` |
| **康复反馈、疼痛趋势与 R8 处方** | `训练` 镜头（`training`）+ `openRehabFeedbackSheet()` | 最新康复周处方 `R8` 状态总览（生效中/观察中/缺参/已停做）、近 7 次**疼痛 0–10 与主观疲劳 RPE 1–5 双线走势**、5 级体感选择器（太轻/合适/累/吃力/不行）、疼痛评分与部位、4 项限制勾选（还想继续/不再加量/下次保持/不适合）、记录编辑与撤销删除 | `plan-feedback.js`、`health-profile.js` |
| **训练历史、手动补录、PR 与热力图** | `训练` 镜头 + `openExerciseSheet()` + `openSessionDetailSheet()` | 按月分组折叠训练历史、单次详情抽屉（含动作与平均 RPE）、手动补录有氧（MET×体重计算 kcal）与力量训练（记住到动作库 + 自动刷新 **PR 新纪录**）、可展开 **力量 PR 排行**（估算 1RM、最大负重/次数）、**26 周训练热力图**（点按查看当日分钟数） | `health-exercise.js`、`history-view.js`、`pr-tracker.js`、`volume-heatmap.js` |
| **跨模块日历与单日档案** | `日历` 镜头（`calendar`） | `< 上月 / 本月 / 下月 >` 切换、7 列月历格栅（4 域色点：训练 / 饮食 / 体重 / 康复反馈 + 当日分钟数）、右侧/下方**单日完整档案**（训练/饮食/体重/康复汇总、计划完成率及明细）与快捷补录 | `history-view.js` |
| **周报与月报、版本管理与降载评估** | `报告` 镜头（`reports`） | `周报 / 月报` 切换、周期选择器（`2026-W50` / `2026-W49` / `2026-12` 等）、生成「离线规则」或「AI 复盘（演示）」、**周报「判断降载」评估**、**多版本切换（`1/2`）与删除当前版本（带撤销）**、历史归档点击回看、查看真实周期聚合上下文口径（不编造缺失数据） | `report-panel.js`、`report-metrics-pure.js`、`report-version-pure.js`、`weekly-summary.js` |

---

## 四、阶段三 AI Coach 全能力映射（覆盖全部生产 AI 模块）

> **布局原则**：不复制大面积潮汐 Hero 或工程控制台，以「编辑式个人健康分析正文 + 悬浮玻璃输入层 + 发送前/后可追溯数据依据」为核心体验。

| 生产功能域 | Tide AI Coach 入口 | 完整功能与交互覆盖 | 生产复用模块 |
|---|---|---|---|
| **主对话、生命周期与输入防护** | `coach.html` / `coach.js` | 连续历史流、多行输入自适应、IME 中文组合输入防误发送、`sessionStorage` 草稿恢复、流式渐进输出、停止生成（迟到 chunk 拦截）、向上阅读暂停自动跟随与回到最新提示、轻量快速跳转胶囊 | `advice-panel.js`、`advice-stream-renderer.js`、`advice-stream-renderer-pure.mjs` |
| **历史范围、冷历史与全文检索** | `coLeftRail` / `coMobileSearchPanel` | `今日 / 7天 / 30天 / 全部` 范围过滤、区分「聊天显示范围 vs 发送健康数据范围」、内容/日期/模型名检索、冷历史（1,040 条）穿透搜索与高亮定位跳转 | `advice-virtual-list.js`、`advice-search.worker.js`、`storage/idb-advice-collections.js` |
| **Markdown 排版、表格与版本管理** | `coach-evidence.js` / `coach-messages.js` | 对比卡结论、2 列 KV 网格、宽表横向滚动与原始表格折叠；长回复折叠与展开；编辑原问题原地重问、多版本切换（`1/2`）、星标保留、单版本删除（含 5 秒撤销）与清空二次确认 | `advice-render.js`、`advice-panel.js` |
| **多供应商路由与动态推理档位** | `openModelPicker` / `openReasoningAndSearchSheet` | `{ profileId, modelId }` 联合身份、当前/其他/全部缓存页签、收藏与最近排序、未配置凭据禁用拦截、`advice.chat` 与 `advice.vision` 隔离（默认路由 vs 单次覆盖）、按模型 `paramStyle` 动态呈现推理深度与自定义预算、ACP 门禁、备用模型重试与费用估算 | `ai-routing.js`、`ai-routing-pure.mjs`、`ai-task-settings.js`、`ai-reasoning-pure.mjs`、`ai-models.js`、`ai-model-cache.js`、`ai-model-visual.js`、`ai-pricing.js` |
| **长期健康上下文与规则洞察** | `coRightRail` / `openContextDrawer` / `#coInsights` | `自动 / 轻量 / 仅提问` 三模式、4 维开关（饮食/训练/体重/目标）、指定日期解析、8k/18k 模型预算自动降级与关键痛感/中止优先保留、发送前预估预览、每条回答不可变依据快照、`advice-rules.js` 本地规则诊断分离 | `coach-context.js`、`advice-rules.js` |
| **图片与文件附件** | `openAttachmentSheet` / `coach-attachments.js` | 集中常量限制（`4` 个 / 单文本 `50,000` / 总 `90,000`）、图片缩略图与大图预览、视觉不兼容恢复路径、超长 CSV 截断提示、未解析 PDF 明确仅传元信息、历史释放附件重新添加 | `advice-attachments.js` |
| **联网证据、模板与处方/方案联动** | `openWebSourcesSheet` / `openRoutineSaveSheet` / `openPlanProposalSheet` | 严格区分「搜聊天历史 vs AI 联网检索」、来源列表区分「已深读 vs 仅摘要」、个人记录/R8处方/AI推断/外部资料四层分离、提示词模板与长期偏好入口、`routine` 草案预览保存至方案库（不改日程）、Plan Studio 只读 ChangeSet 移交（遵守 R8 保护） | `search-policy-pure.mjs`、`search-tool-loop.js`、`search-evidence-ui.js`、`ai-templates.js`、`advice-template-manager.js` |
| **12 种异常状态与跨模块衔接** | `buildErrorCard` / `TideShell.coachHandoff` | 未配置/网络/超时/429/401/404/413/502/视觉不兼容/输出上限/主动停止/后台中断完整恢复与脱敏诊断；承接 Today/Records(饮食/体重/训练/报告)/Workout 移交（不自动发送，支持一键返回原模块与活动训练浮条协同） | `ai-api.js`、`coach-context.js`、`advice-panel.js` |

---

## 五、阶段四 Profile 全能力映射（覆盖全部生产档案与配置模块）

> **布局原则**：Tide × Personal Health Profile × Settings Studio——克制实底列表与表单、逐层展开详情，Liquid Glass 仅用于全局导航、粘性页头、浮动保存栏与弹窗抽屉。

| 生产功能域 | Tide Profile 入口 | 完整功能与交互覆盖 | 生产复用模块 / 集成归属 |
|---|---|---|---|
| **Profile 首页与统一搜索** | `profile.html` (`home`) | 紧凑健康身份（姓名/最新有效体重/身高/BMI/当前处方版本）、A–F 分组状态同源摘要、桌面左栏 + 移动顶部统一设置搜索（`[新增设计]`） | `src/features/profile/index.js`（UI 适配） |
| **健康档案、诊断与检查** | `?section=health-profile` | 静态档案 vs 最近有效测量 vs 目标区分；医生确诊/康复评估/自述症状来源分离（禁 AI 自动生成正式诊断）；检查长文本详情；过敏禁忌与普通偏好隔离；脏表单对比与未保存守卫 | `health-profile.js`（复用 + UI 适配） |
| **多目标独立预算与体型方案** | `?section=goals` | 减脂/增肌/维持方向与训练目标非互斥；独立单次时长、每周频率与暂停保配置（`[新增设计·Plan Studio 契约]`）；`goal-plan.js` 推进速度预览与确认 | `goal-plan.js`（复用） + 多目标结构（新增需求） |
| **康复处方管理** | `?section=prescriptions` | 当前有效 `R8` 与历史 `R7/R6` 分离；NL 录入 → 模拟解析 → 差异审阅（含冲突拦截与无 AI 手工路径）；观察不阻断、缺参 `null` 保留、普通 AI 禁解停做、最新确认覆盖旧限制且不改写历史事实 | `health-profile.js`、`rehab-policy.js`、`training-dose-pure.js`（版本归档增强待评估） |
| **动作库、方案库与器材偏好** | `?section=actions\|routines\|equipment` | 224 条动作渐进分页、稳定 `actionId` 隔离同名动作、DoseV2 编辑器、跨周历史关联核对；方案复制/删除影响/完整剂量保存/活动会话防覆盖；内置+自定义器材双向同步与阶段放松偏好 | `routine-library.js`、`training-catalog-pure.js`、`action-identity.js`、`plan-equipment.js`（直接复用） |
| **AI 供应商、模型与 15 项任务** | `?section=ai-*` | 5 种协议（含 ACP）、默认遮蔽防泄漏、48 模型缓存与 `{profileId, modelId}` 同名隔离、全部 15 项任务默认/覆盖/视觉拦截/动态推理/备用/联网、7 类搜索服务、Prompt 模板导入校验、按任务偏好、长期规则（`[新增设计]`）、超时重试策略与用量费用（未知价不显示 `$0`） | `ai-provider-manager.js`、`ai-task-settings.js`、`ai-routing.js`、`ai-reasoning-pure.mjs`、`ai-model-cache.js`、`ai-pricing.js`、`search-settings.js`、`search-registry.js`、`advice-template-manager.js`、`ai-templates.js`（直接复用） |
| **Appearance 完整主题与语音** | `?section=appearance\|voice` | 6 预设 × 明暗独立 6 色源 × 三滑杆 × 主色保护手工色板 × 预览/取消/保存事务隔离 × 6 模块实时预览 × 独立命名主题（`[新增设计]`）；WebSpeech/Legado 四优先级、导入校验、Header JSON 校验、缓存与超时、活动训练无重置、语言与触觉反馈 | `palette.js`、`appearance.js`、`theme.js`（需迁移映射）、`workout-voice.js`、`voice-engine.js`、`voice-cache.js`、`voice-legado-adapter.js`（直接复用） |
| **同步、备份、加密 AI 与系统** | `?section=sync\|backup\|system` | 仅本地/S3/WebDAV 独立保存与凭据遮蔽、离线/失败队列/冲突/脱敏诊断；JSON/GZ/CSV 导出、分步导入校验、快照恢复保护与活动会话拦截；加密 AI 上传/下载/解密三态；小米秤与 ACP 实验开关、版本 `v504`、隔离缓存、PWA 状态、活动训练延迟更新与脱敏调试报告 | `sync.js`、`sync-ui.js`、`sync-status.js`、`backup.js`、`backup-import-pure.js`、`backup-ring-pure.js`、`ai-profile.js`、`app-update.js`、`debug-tools.js`（直接复用 + `pre-restore` 安全评估） |

---

## 六、阶段五 Plan Studio 全能力映射（训练计划工作台与跨页契约）

> **布局原则**：Tide × Adaptive Training Planner × Personal Intelligence——主区周/日历与审阅面板采用稳定清晰表面，Liquid Glass 仅用于全局导航、粘性页头、撤销条与抽屉；保留 5 个一级导航，不设第 6 Tab。

| 生产功能域 | Tide Plan Studio / 跨页入口 | 完整功能与交互覆盖 | 生产复用模块 / 集成归属 |
|---|---|---|---|
| **PS-00 跨页配置契约与防覆盖** | `tide-shell.js`（`demoConfigStore` / `demoDraftStore` / `planStudioStateStore`）+ `profile.js`（`getPlanStudioSnapshot()`） | 统一演示配置源、草稿/已确认/已应用三态隔离、`revision`/`_revSeq` 单调版本锁、切换返回不恢复默认、嵌套深拷贝防外部污染、脱敏持久化守卫 | `health-profile.js`、`src/features/profile/index.js`、`plan-ui.js`（状态层契约对齐） |
| **PS-00 处方状态保护与剂量契约** | `profile-prescriptions.js` + `tide-shell.js`（`doseContract`）+ `plan-studio-engine.js` | 全动作通用无条件停做识别（防条件误判）、全量替换保留活跃禁忌、无法可靠识别文本转 `needs_review`；按执行模式判完整性（`unknown`/`zero`/`not_applicable` 三态分离）；单次调整绑定 `sessionId` + `rxVersionAtTime` 并在处方更新后强制重核 | `rehab-policy.js`、`training-dose-pure.js`（DoseV2 + 统一康复政策复用） |
| **体型目标自由周期与可行性计算** | `profile.html?section=goals`（`profile-health.js` + `TideShell.bodyGoalCalc`） | 快捷 `1/2/4/8/12w` + 任意有效周数/天数（支持 3 天、5 天，去掉 `Math.max(2/7)` 硬底限）+ 目标日期双向同步；`体重幅度 × 7 ÷ 天数` 估算所需每周速度；区分期望周期/可行性/AI 推荐/选中周期/实测修正；过激/缺资料/冲突显式说明并给替代方案；「按我的目标周期生成方案」仅预览不越权改饮食目标；达标转维持不终止其他训练目标 | `goal-plan.js`（需迁移放开 `normalizeBodyPlan` 7 天下限并补充自定义周期与维持模型） |
| **多目标独立预算与可用时间冲突** | `plan-studio.html?view=goals` + `profile.html?section=goals` | 康复/力量/有氧各自独立启用、单次时长、每周频率、优先级、阶段目标与暂停保配置；周可用时间、单日时段、固定休息日、临时不可用与同日多次训练设置；预算超限时展示净差额与解决选项，不静默削减目标；区分长期预算 vs 本次计划临时覆盖 | `goal-plan.js`（多目标结构扩展）+ `plan-ui.js` |
| **独立训练计划周期与日历边界** | `plan-studio.html?view=brief` / `week` | 支持今日/单周/自定义多周/自定义起止日/延续与剩余周期；真实本地日期驱动，处理跨月、跨年、ISO 周号、首尾非完整周、过期日期与复诊日期；跨越复诊日自动标明处方届时需重核 | `plan-ui.js`、`training-compiler-pure.js`（日历/复诊边界扩展） |
| **Plan Brief 计划生成前简报** | `plan-studio.html?view=brief` | 聚合同源快照：独立目标与预算、计划覆盖周期、可用时间、有效处方版本 `R8`、必留/停做/缺参动作、器材偏好、休息日、已生效长期规则、已确认体型/饮食目标及路由模型；缺参/冲突直问，提供现有生成/临时微调/返回 Profile 三选一 | `plan-ai-pure.js`、`plan-equipment.js`、`ai-routing.js` |
| **统一周/日日程与 `(n-1)*T` 共享计分** | `plan-studio.html?view=week` / `day`（`plan-studio-engine.js`） | 多周总览、本周周历（色点+日时长+非完整周+复诊提醒）、单日执行序列（调序、DoseV2 改参、改间歇、换/加/删/移/锁、历史入口、保存方案、进 Workout）；同名不同 `actionId` 与跨日实例不误并；`(n-1)×T` 准确去重，区分目标要求/计划贡献/已完成/去重实算/剩余/`manual-reps` 估算范围及未知参数阻塞；独立统计训练天数/会话数/目标完成数 | `training-compiler-pure.js`、`training-dose-pure.js`、`action-identity.js`、`routine-library.js`（核心复用 + 共享去重口径扩展） |
| **自然语言局部调整、长期规则与本地备用** | `plan-studio.html?view=review` / `goals` | 显式范围路由（单日/指定动作/剩余周期/长期/体型周期/新增规则），指明具体日期无匹配任务时拒绝跨日降级篡改；4 类有效期规则（本次/本计划/当前康复阶段/长期）需确认生效且不能解除临床禁忌；模型失败时调用 `local_fallback`，仍严格遵守处方、锁定、休息日与长期规则 | `plan-ai-pure.js`、`plan-auto-adjust.js`、`rehab-policy.js` |
| **AI 建议审阅、原子应用与安全撤销** | `plan-studio.html?view=review` + `TideShell.planProposalQueue` + `TideShell.workoutHandoff` | ChangeSet 转译为「计划调整建议」逐项比对（日期/动作/原 vs 建议/理由/耗时/目标影响/保护态）；接受≠应用；`targetPlanId` 跨计划隔离（跨计划撤销拒退且保留原批撤销资格）；同批修改不同字段自动合并、同字段冲突 `batch_field_conflict` 拦截；重排保留无冲突锁定或显式冲突确认；未绑定跨模块提案强制先绑定真实任务才可应用；严格剂量校验拦截负数/空差异；低风险批处理受处方/锁定/规则/缺参门控；应用前核对 `basePlanVersion`/`profileRevision`/`rxVersion` 零部分应用；按真字段级 Diff 精确撤销；Plan Studio 与 `workout.js` 开始训练及弹窗退场后同步原子替换门禁实时校验最新处方（即使退场动画期间处方改为停做亦拦住新训练并完整保留原会话、浮条及累计时长） | `plan-auto-adjust.js`、`plan-ui.js`、计划结算与撤销模块（原子事务与真字段级 Diff 撤销对齐） |
