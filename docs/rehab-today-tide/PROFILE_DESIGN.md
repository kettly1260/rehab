# Rehab Tide — Phase 04 Profile 设计说明（PROFILE_DESIGN.md）

## 1. 视觉定位与独立节奏

**Tide × Personal Health Profile × Settings Studio**

Profile 是整个 Rehab 的个人健康档案与配置中心，承担长期档案、处方核对、训练资源、AI 设置、完整主题与数据/系统治理的职责，而非普通个人主页或后台控制台：

- **Today（状态与行动）**：全屏潮汐头区 + 今日概览 + 即刻开始计划。
- **Workout（任务与执行）**：待办动作序列 + DoseV2 校验 + 专注圆盘计时。
- **Records（数据与时间）**：克制潮汐头区 + 细线数字账本 + 趋势图表与时间轴日志。
- **AI Coach（对话与分析）**：编辑式个人健康分析长文 + 悬浮输入层 + 依据检查。
- **Profile（档案与配置）**：**安静、清晰、克制、逐层展开的 Settings Studio**——不堆叠大头像宣传 Hero、不在首页平铺几十个输入框、不为每行设置加玻璃模糊、不暴露底层协议细节到首页。

### 材质与交互原则

- **Liquid Glass 边界**：仅用于共享五栏导航胶囊、顶部粘性页头 `.pfStickyHeader`、移动端搜设置抽屉 `.pfMobileSearch`、底部浮动未保存提示条 `.pfStickySaveBar`、局部撤销条 `.pfUndoBar` 与弹窗抽屉 `<dialog id="quickSheet">`。
- **实底正文表面**：设置分组列表 `.pfList`、档案卡 `.pfCard`、表单控件均采用稳定实底表面（`--pf-surface: var(--surface)` / `--pf-inlay: var(--inlay)`），保障高频表单与长文配置的可读性。
- **M3E 交互连续性**：分层列表到详情页的转场与 `popstate` 返回恢复（保留上一级滚动位置、搜索词、筛选条件与触发焦点）、形态一致的 `.pfSwitch` 开关与 `.pfSeg` 分段控制、高危操作强制二次确认且文字与图标双重提示。

---

## 2. 信息架构与双端布局

保持五栏一级导航不变，从任意模块点击 **「我的」** 进入 [profile.html](profile.html)，内部划分为 A–F 六大功能域：

| 组别 | 子页面路由 (`?section=...`) | 覆盖核心能力 | 新增设计标识 |
|---|---|---|---|
| **概览** | `home` | 紧凑健康身份摘要（姓名、最新测量体重 `69.9 kg`、身高 `175 cm`、BMI `22.8`、R8 处方状态）+ A–F 状态同源入口 | 统一设置搜索（桌面左栏 + 移动顶部胶囊） |
| **A. 我的健康** | `health-profile` / `goals` / `prescriptions` | 基础资料与测量区分、医生确诊/康复评估/自述症状分离、检查结果长文编辑、过敏禁忌分离、多目标独立预算、体型 AI 方案预览、R8 处方与 NL 解析审阅 | 多目标独立时间与频率预算（Plan Studio 契约） |
| **B. 训练资源** | `actions` / `routines` / `equipment` | 224 条动作分页目录、稳定 `actionId` 隔离同名动作、DoseV2 编辑器、跨周历史关联确认、方案库增删改复制与活动会话加载保护、器材与日程偏好 | — |
| **C. AI 与智能服务** | `ai-overview` / `ai-providers` / `ai-tasks` / `ai-search` / `ai-prompts` / `ai-usage` | 8 供应商（OpenAI/Responses/Claude/Gemini/ACP）、凭据默认遮蔽、48 模型缓存、**15 项任务全量路由**、7 类搜索服务、Prompt 模板与导入校验、按任务偏好、长期规则、请求参数与用量估算 | 长期训练规则统一入口（Plan Studio 契约） |
| **D. 外观与体验** | `appearance` / `voice` | 完整 6 预设 × 明暗独立 6 色源 × 三滑杆 × 主色保护 × 6 模块实时预览 × 独立命名主题；Web Speech / Legado 音源管理、四优先级、缓存超时与语言/触觉偏好 | 独立命名自定义主题方案（独立存储键） |
| **E. 数据与同步** | `sync` / `backup` | 仅本地 / S3 / WebDAV 独立配置、离线/队列/冲突/脱敏诊断、JSON/GZ/CSV 导出、分步导入校验向导、循环快照恢复保护、加密同步 AI 配置 | 恢复前自动建立 `pre-restore` 保护快照需求 |
| **F. 系统** | `system` | 小米体重秤与 ACP 实验开关、生产参照版本 `v504`、隔离缓存提示、PWA 安装态、活动训练延迟更新与脱敏调试诊断 | — |

### 桌面端与移动端适应

- **桌面端（`≥ 1121px`）**：三栏 Settings Studio 布局——左栏 `272px`（紧凑身份 + 统一设置搜索 + A–F 分类目录）、中栏最大 `780px` 配置正文、右栏 `292px`（当前语境、R8 摘要、外观参数与跨模块边界说明，可折叠）。
- **平版 / 中宽（`861–1120px`）**：自动收起右栏，保持左栏目录 + 中央主表单两栏。
- **移动端（`≤ 860px`）**：分层详情浏览，自动隐藏外层品牌栏，粘性子页头提供返回与快捷搜设置，底部动态联动 `--pf-bottom-pad` 与 `scroll-padding-bottom` 避让悬浮保存条、活动训练保活条与五栏主导航。

---

## 3. 集中式 Profile 语义 Token（全部衍生自 `RehabPalette.tokens()`）

所有颜色在 [profile.css](profile.css) 的 `html[data-module="profile"]` 中集中定义，零硬编码十六进制色值：

| Profile Token | 映射来源 | 用途 |
|---|---|---|
| `--pf-surface` | `var(--surface)` | 身份卡、分组列表、配置卡片及桌面左右边栏底色 |
| `--pf-inlay` | `var(--inlay)` | 搜索框、KV 指标格、嵌套说明卡、预设与色源槽底色 |
| `--pf-elevated` | `var(--elevated)` | 分段控件选中滑块底色 |
| `--pf-border` | `var(--line)` | 分组列表分割线、卡片与输入框描边 |
| `--pf-hover` / `--pf-pressed` | `var(--hover)` / `var(--pressed)` | 列表行悬停与按压叠色 |
| `--pf-active-bg` | `var(--nav-active)` | 左栏选中目录项、选中预设与高亮标签底色 |
| `--pf-glass-bar` | `var(--sheet)` | 粘性页头、浮动未保存保存条与撤销条 Liquid Glass 底色 |
| `--pf-ok-bg` / `--pf-warn-bg` / `--pf-danger-bg` / `--pf-rehab-bg` | `color-mix(in srgb, var(--success\|warning\|stop\|rehab) 11–12%, var(--surface))` | 校验通过、观察警示、停做/高危与康复处方专用状态容器底色 |

---

## 4. 关键业务保护契约（P0-1 ~ P0-6）

1. **P0-1 康复处方权威与版本保护**：AI 自然语言解析仅生成审阅草稿；取消草稿不改写当前有效 `R8`；最新确认的康复师处方（如 `R9`）可按明确确认恢复此前 `R7/R8` 停做的动作，而普通 AI 建议禁止解除当前 `stopped` 限制；存在新发肿胀或高痛感冲突时锁定确认按钮进入核对流程；`watch` 不等同于停做；缺参保持 `null`（`缺失剂量 · 待确认`）绝不编造；更新处方绝不改写 `historyFacts` 历史训练事实。
2. **P0-2 多目标独立预算**：康复、力量、有氧减脂、柔韧目标相互独立；修改单次时长或每周频率不影响其他目标；暂停目标仅标记 `paused: true` 并保留原预算；切换营养方向不清除训练目标；不将各目标之和直接冒充去重执行总时长。
3. **P0-3 AI 路由配置完整性**：严格对齐 `ai-routing.js` 全部 15 项任务；`{ profileId, modelId }` 联合键隔离同名模型；图片任务拦截不支持视觉的模型；全局默认与独立覆盖清晰分离；归档供应商后受影响任务标示不可用但 `immutableHistoryReplies` 历史回答身份保持不变。
4. **P0-4 主题编辑事务保护**：修改任意预设、色源或材质均先进入预览草稿（通过 `TideStyle.preview` 实时渲染 6 场景但不写 `localStorage`），取消无损恢复；存在手工 6 色微调时修改主色弹出保护弹窗，禁止静默覆盖；编辑浅色不覆盖深色；恢复默认仅重置当前选中预设。
5. **P0-5 备份与恢复保护**：导入先经校验与数量/版本风险对比，损坏包直接拦截，取消保持原数据；历史快照禁止单击行直接覆盖，且活动训练进行中触发运行时保护拦截；区分加密 AI 包的下载、解密、应用状态，错密码保留现配置。
6. **P0-6 凭据与隐私保护**：所有密钥/密码默认遮蔽，用户输入的测试凭据仅在内存中做不可逆掩码处理并立即丢弃明文，绝不写入 `localStorage`、`sessionStorage`、Console、Toast、截图或诊断报告。

---

## 5. Phase 05 Plan Studio 移交契约（第 30 节 13 项）

Profile 通过只读接口 `window.TideProfileStudio.getPlanStudioSnapshot()` 向 Phase 05 移交统一配置快照，包含：

1. 已启用训练目标列表（`enabledTrainingGoals`）
2. 每目标独立单次时长（`sessionMinutes`）
3. 每目标独立每周频率（`weeklyFreq`）
4. 优先级（`priority`）、阶段性目标（`stageTarget`）与暂停保留状态（`pausedGoalsPreserved`）
5. 每周实际可用总预算（`weeklyAvailableMinutes`）
6. 当前有效康复处方与版本（`activePrescription.version` / `weekStart` / `followUpDate`）
7. 处方动作稳定 `actionId` 与已确认 DoseV2 剂量（`dose` / `doseSource`）
8. 观察要求（`watchNonBlocking`）与明确停做门禁（`hardStopped`）
9. 可用器材清单（`availableEquipment`）
10. 当前训练阶段（`trainingStage`）
11. 放松模式与进阶询问偏好（`cooldownPreference`）
12. 长期训练规则列表（`longTermRules`，含作用域 `temporary / current_phase / long_term` 与来源状态）
13. 已保存训练方案（`savedRoutines`）及排程/康复相关 AI 任务有效路由（`planAiTaskConfigs`）

> 本阶段严格遵守边界：不执行自动周排程、不计算跨目标共享扣减时长、不自动修改计划或实现 ChangeSet 撤销引擎。

---

## 6. 留给 Sol 的生产集成清单（第 32 节）

| 域 | 生产复用模块 | 集成策略分类 | 具体对接说明 |
|---|---|---|---|
| **A. 健康档案** | `health-profile.js`、`src/features/profile/index.js` | **已有能力可复用 + UI 适配** | 复用 `db.health.profile`、`conditions`（补齐来源字段映射）、`examResults`（`conditionId` 关联）及只读 `sortedWeights()`；切勿在保存个人资料时覆写体重记录。 |
| **B. 康复处方** | `health-profile.js`、`rehab-policy.js`、`action-identity.js`、`training-dose-pure.js` | **已有能力复用 + 需新增版本归档能力** | 复用 NL 解析、DoseV2（保持 `null` 与 `0` 分离）与 `runRetroactiveLink()`；**待评估新增**：不可变处方版本历史与历史纠错影响评估机制。 |
| **C. 多目标配置** | `goal-plan.js`、`plan-equipment.js` | **已有能力复用 + 需新增数据结构** | `goal-plan.js` 的减重/增肌方案预览可直接复用；**需新增** `trainingGoals[]`（多目标独立预算模型）与 `longTermRules[]` 存储契约以迁移旧版单一 `weeklyGoalSessions`。 |
| **D. AI 配置** | `ai-provider-manager.js`、`ai-task-settings.js`、`ai-routing.js`、`ai-routing-pure.mjs`、`ai-reasoning-pure.mjs`、`ai-model-cache.js`、`ai-pricing.js`、`search-settings.js`、`search-registry.js`、`advice-template-manager.js`、`ai-templates.js`、`ai-api.js` | **已有能力可直接复用 + UI 适配** | 全面复用现有 15 项任务注册表、`{profileId, modelId}` 联合主键、能力校验、请求快照契约、搜索服务策略与模板偏好存储；保留凭据安全隔离边界。 |
| **E. 主题系统** | `theme.js`（`rehab_pro_theme_cfg`） | **需数据迁移 + UI 适配** | 将生产 `theme.js` 一次性只读映射至 Tide 6 预设（`green→forest`, `blue/teal→ocean`, `amber/orange→amber`, `purple/rose→lavender`）并保留 `colorMode`；独立命名自定义主题（`rehab.tide.v3x.customThemes`）需确认是否纳入跨设备同步。 |
| **F. 数据与同步** | `sync.js`、`sync-ui.js`、`sync-status.js`、`backup.js`、`backup-import-pure.js`、`backup-ring-pure.js`、`ai-profile.js` | **已有能力复用 + 安全增强评估** | 复用 S3/WebDAV、导入校验、循环备份与 PBKDF2/AES-GCM 加密 AI 同步；**建议新增**快照恢复前自动保存 `pre-restore` 本地快照保护及活动训练锁拦截。 |
| **G. 系统与运行时** | `workout-voice.js`、`voice-engine.js`、`voice-cache.js`、`voice-legado-adapter.js`、`app-update.js`、`debug-tools.js` | **已有能力可直接复用** | 复用四优先级语音队列、Legado 解析与缓存控制；复用 `appUpdate` 活动会话延迟刷新与 `debugTools` 脱敏诊断导出；复用实验功能开关与蓝牙条件检查。 |

---

## 7. Phase 04.1 定向收尾修订记录

针对 Phase 04 独立审查发现的问题，在不推翻现有视觉与桌面三栏架构的前提下完成以下 5 项定向加固：

1. **处方局部更新与剂量保护（`profile-prescriptions.js` / `profile-fixtures.js`）**
   - 显式区分 **「局部处方更新」**（默认，自动将未提及有效动作及 `stopped` / `watch` / `pending` 状态继承至新版并标注 `继承自上一版本`）与 **「完整处方替换」**（列出移除清单，须主动勾选确认 `#pfRxAckReplaceCheck` 方可生效）。
   - 子句级匹配配合 `PENDING_DOSE_RE`，遇到「待确认 / 待定 / 下周微调 / 评估后确定 / 具体剂量待确认」等措辞强制保留 `sets/reps/work = null`、`doseSource = 'pending'`，严禁填入默认 `3×12`。
   - 无法识别文本统一生成 `needs_review` 人工核对项，不虚构动作名、部位、痛感规则或默认“陈理疗师”正式署名（任意手工修改文本会自动脱离预置样例的康复师署名）。

2. **正式处方与普通编辑严格分离（`profile-prescriptions.js`）**
   - `openRxActionEditSheet` 强制按操作性质分层：**录入纠错**（必填原因并写入 `auditLog`，保持 `originalActions` 原件不变） vs **本次训练调整**（仅写入 `sessionAdjustments`，不修改正式处方）。
   - 对当前 `stopped` 动作彻底锁定普通纠错与本次调整中的状态下拉和保存入口，杜绝 `status` 与 `painRule: '禁止'` 出现矛盾，仅引导进入具有康复师来源确认的新版处方恢复流程；`watch` 动作禁止普通编辑自动加量。

3. **Plan Studio 移交快照深拷贝隔离与跨页协议（`profile.js` / `tide-shell.js`）**
   - `TideProfileStudio.getPlanStudioSnapshot()` 返回完整 `DEEP_CLONE`，附带单调递增修订标识 `revisionId`（`pf-rev-<seq>-<digest>`）及全量 DoseV2 `savedRoutines`。
   - `planAiTaskConfigs` 仅导出脱敏后的任务身份与有效路由摘要（`taskId / primary{profileId, modelId, displayName, providerName} / fallbacks / fallbackMode / reasoningDepth / networkMode / usable`），零 `maskedKey / apiKey / baseUrl / providers` 内部对象。
   - 新增共享跨页协议 `TideShell.planStudioHandoff`（存储键 `rehab.tide.v3x.planStudioSnapshot`），支持 `publish` / `read` / `checkFreshness(revId)` / `reload`，每次 Profile 状态变更自动发布，供后续 Phase 05 Plan Studio 直接读取同一 live 配置契约。

4. **完整主题保护与跨入口统一（`appearance.js` / `appearance.css` / `profile-preferences.js`）**
   - 区分预设身份与 `activeCustomId`：保存、应用、编辑 6 色、重命名、复制、删除自定义命名主题绝不回写 `state.library[basePresetId]`，并在状态栏清晰标示当前启用Preset vs 自定义主题。
   - 全局调色悬浮窗 `#designer` 与 Profile 外观页统一接入 `hasManualOverrides()` 检查：存在手工 6 色微调时修改主色不再静默清除 `light/dark`，而是展示内联确认栏 `#designerSeedGuard`（「仅改主色，保留手工 6 色 / 重算完整色板 / 取消」）。

5. **视觉减法与界面去噪（`profile-health.js` / `profile-ai.js` / `profile*.js` / `profile.css` / `profile.html`）**
   - 多目标卡片采用紧凑两栏直改框（`单次(分)` / `每周(次)` 直接可见可编辑）+ 可展开 `<details class="pfGoalMore">` 承载阶段目标、约束及周贡献。
   - AI 15 项任务列表默认仅显示自然语言任务名称与摘要，`taskId` / 联合身份与底层协议参数收纳至详情抽屉折叠区。
   - 处方差异审阅调用 `markDirty(..., { silentBar: true })`，防止底部浮条遮挡参数；清理主界面中残余的内部测试编号与 `Phase`/`P0` 工程术语。
