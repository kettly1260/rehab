# Rehab Tide — Phase 03 AI Coach 设计说明（COACH_DESIGN.md）

## 1. 视觉定位与独立节奏

**Tide × Personal Intelligence × Editorial Conversation**

- **Today（状态与行动）**：全屏潮汐头区 + 今日概览 + 即刻开始计划。
- **Workout（任务与执行）**：待办动作序列 + DoseV2 校验 + 专注圆盘计时。
- **Records（数据与时间）**：克制潮汐头区 + 细线数字账本 + 趋势图表与时间轴日志。
- **AI Coach（对话与分析）**：编辑式长文个人健康分析体验——不复制大面积潮汐 Hero、不堆叠状态卡片、不使用工程控制台风格或 AI 专属紫色主题。仅保留极淡的顶部环境潮汐呼应（`.coAmbientField` 32% 透明度 + 遮罩渐隐），将空间集中留给阅读排版、证据来源与输入交互。

### 材质与克制原则

- **Liquid Glass 边界**：仅用于共享导航胶囊、紧凑控制顶栏（`.coTopBar`）、悬浮输入层（`.coComposer`）、快速跳转胶囊（`.coJumpDock`）与弹窗抽屉（`<dialog id="quickSheet">`）。
- **编辑式正文表面**：每条 AI 回复承载于稳定实底纸面（`--co-reading-surface: var(--surface)`），严格禁用逐条玻璃模糊；用户提问采用带轻微主题倾向的紧凑气泡（`--co-user-bg`）。

---

## 2. 信息架构与双端布局

在不新增第 6 个一级导航的前提下，通过五栏主导航进入 `coach.html`，内部结构分为 6 个协同区域：

1. **紧凑顶部控制区（`.coTopBar`）**：移动端仅保留 `AI 教练`、历史搜索开关、依据入口与更多菜单；桌面端额外提供左/右侧栏折叠开关。
2. **跨模块移交条与可按需展开的健康洞察（`#coHandoffBanner` & `#coInsights`）**：
   - 从 Today / Records / Workout 进入时显示移交摘要与一键返回原页面入口（**绝不自动发送请求**）。
   - 本地规则洞察默认单行折叠，明确标记 `本地规则发现` / `已记录事实`，绝不伪装为 AI 实时判断。
3. **连续对话时间线（`#coTimeline`）**：保持生产连续对话结构，支持 `今日 / 7天 / 30天 / 全部` 展示范围与日期分隔线。
4. **悬浮快速跳转与新消息提示（`.coFloatRail`）**：横排紧贴输入区右上角（避免遮挡桌面右侧栏或手机正文行末），包含回到顶部、上/下一段、回到最新及暂停跟随时的新消息提示按钮。
5. **悬浮玻璃输入与附件区（`.coComposerWrap`）**：自适应多行输入框（IME 组合输入防护）、附件条、当前有效模型标识、推理/联网调控胶囊与发送/停止按钮。
6. **上下文、模型、来源与演示设置抽屉**：
   - **桌面端（`≥1024px`）**：三栏居中编辑布局（左栏历史范围与全历史搜索 + 中栏最大 760px 正文阅读区 + 右栏「发送前依据 / 回答证据」实时检查器），左右侧栏均可独立收起。
   - **移动端（`≤860px`）**：中央单列全宽阅读，输入层悬停在底部导航胶囊之上，活动训练保活条（`.tideSessionBar`）停靠在顶栏下方，零相互遮挡。

---

## 3. 集中式 Coach 语义 Token（全部衍生自 `RehabPalette.tokens()`）

所有颜色在 [coach.css](coach.css) 的 `html[data-module="ai-coach"]` 中统一定义，零硬编码十六进制色值，完整适配 6 套预设 × 浅/深色 × 6 色源自定义：

| Coach Token | 映射来源 | 用途 |
|---|---|---|
| `--co-reading-surface` | `var(--surface)` | AI 回复纸面阅读底、桌面左右边栏底 |
| `--co-user-bg` | `color-mix(in srgb, var(--accent) 11%, var(--inlay))` | 用户提问气泡底色 |
| `--co-user-border` | `color-mix(in srgb, var(--accent) 24%, var(--line))` | 用户气泡与方案草稿提示描边 |
| `--co-quote-border` | `var(--accent)` | 引用块左竖线 |
| `--co-code-bg` | `var(--inlay)` | 行内代码与代码块背景 |
| `--co-hit-bg` / `--co-hit-ink` | `color-mix(in srgb, var(--warning) 28%, var(--surface))` / `var(--ink)` | 搜索命中关键词高亮标记 |
| `--co-composer-bg` | `var(--sheet)` | 底部悬浮玻璃输入面板底色 |
| `--co-evidence-bg` | `var(--inlay)` | 数据依据与外部来源折叠面板底色 |
| `--co-card-border` | `var(--line)` | 卡片分隔与结构描边 |

---

## 4. 生产模块对齐与原型差异记录

| 模块 / 能力 | 生产模块参考 | 原型对齐实现与边界说明 |
|---|---|---|
| **主对话、生命周期与草稿** | `advice-panel.js` | 保留连续对话流、`sessionStorage` 草稿恢复、IME `compositionstart/end` 防护、桌面 Enter/Shift+Enter 设置。 |
| **长期上下文与裁剪** | `coach-context.js` | 复现 `parsePromptTargetDate`、`parsePromptAnalysisRange`、`detectAdviceFocus`、`auto/light/none` 三模式、4 维开关、8k/18k 模型预算自动降级与疼痛/中止关键记录优先保留。 |
| **本地健康洞察** | `advice-rules.js` | 基于档案实算蛋白质缺口与近期疼痛中止告警，强制区分「本地规则发现 / 已记录事实 / AI 模拟分析」。 |
| **长历史与搜索** | `advice-virtual-list.js`、`advice-search.worker.js`、`storage/idb-advice-collections.js` | 演示 `renderWindow = 40` 分段展开 + 1,040 条跨 14 个月历史；全历史搜索覆盖未渲染冷历史（内容/日期/模型）并支持定位高亮。 |
| **Markdown 与表格** | `advice-render.js` | 复现对比卡（更优结论）、2 列 KV 网格、宽表横向滚动容器与「查看原始表格」折叠；原型将长回复折叠阈值设为 `1500` 字符（生产为 `12000` 字符）。 |
| **流式输出与停止** | `advice-stream-renderer.js`、`advice-stream-renderer-pure.mjs` | 渐进分片输出（waiting → searching → generating → finalizing），仅展示可确认状态；停止后通过单调 `runId` 拦截迟到 chunk，保留部分内容。 |
| **模型路由与推理深度** | `ai-routing.js`、`ai-routing-pure.mjs`、`ai-task-settings.js`、`ai-reasoning-pure.mjs`、`ai-models.js`、`ai-model-cache.js` | 保留 `{ profileId, modelId }` 联合身份、收藏与最近排序、未配置凭据禁用拦截、`advice.chat` 与 `advice.vision` 任务隔离（支持改默认路由或临时覆盖）、按模型 `paramStyle` 动态呈现推理档位与自定义预算；ACP 仅在启用时展示。 |
| **附件管理** | `advice-attachments.js` | 严格引用统一常量：`MAX_ATTACHMENTS = 4`、`MAX_TEXT_CHARS = 50000`、`MAX_TOTAL_TEXT_CHARS = 90000`；图片缩略图/大图预览与视觉兼容性校验；未解析 PDF/DOCX 明确标记「仅发送文件元信息」。 |
| **联网政策与来源证据** | `search-policy-pure.mjs`、`search-tool-loop.js`、`search-evidence-ui.js` | 严格隔离「搜聊天历史」与「AI 联网检索」；来源列表明确标注 `已深读` vs `仅摘要`、`https://` 安全链接；失败时不伪造引用。 |
| **提示词模板与偏好** | `ai-templates.js`、`advice-template-manager.js` | Coach 内提供模板快速切换与摘要，长期偏好（`aiPromptPrefs`）与本次临时提问隔离；完整模板编辑器留归 Phase 04 Profile。 |
| **处方保护与方案保存** | `advice-panel.js` (`extractAdviceRoutineBlocks`) | 提取 ```` ```routine ``` ```` 草案，核对预览后保存至方案库但不改写日程；Plan Studio 移交仅生成含 R8 保护条件（R8 覆盖 R7、`watch` 不阻断、`stopped` 不可解除、缺参保持待确认）的只读 ChangeSet。 |
| **多会话扩展边界** | `—` | **待确认扩展设计**：独立多会话切换、会话命名/分组/整会话收藏在当前生产 `ai_messages` 表结构中尚无对应数据模型，本轮严格保留连续对话结构，不擅自改写存储模型。 |

---

## 5. 留给 Sol 的生产集成清单

1. **虚拟列表与冷历史 IndexedDB 挂载**：用生产 `advice-virtual-list.js`、`storage/idb-advice-collections.js` 与 `advice-search.worker.js`（FlexSearch）替换 `coach-messages.js` 的内存窗口与同步搜索循环，保持本原型设计的冷历史跳转定位、高亮、范围提示与日期索引交互契约。
2. **真实请求引擎与后台保活恢复**：接入 `ai-api.js`、`ai-routing.js`、`search-tool-loop.js`、`advice-stream-renderer.js` 与 Wake Lock / `visibilitychange` 生命周期；确保 abort 后丢弃所有晚到达的 SSE chunk，并把脱敏诊断字段（不含 API Key 或完整健康载荷）填入 `renderErrorCard` 对应结构。
3. **真实跨模块上下文桥接**：将 `TideShell.coachHandoff`（`sessionStorage` 原型协议）替换或桥接为生产路由参数与 `coach-context.js` 的 `options.analysisRange / options.targetDate / options.reportMeta` 入口，保证**进入 Coach 永不自动发起模型请求**。
4. **模板、供应商与长效偏好联动**：将「管理供应商配置」与完整模板导入导出入口对接 Phase 04 Profile 的 `ai-provider-manager.js` 与 `advice-template-manager.js`。
5. **方案库写入与 Plan Studio 移交**：复用生产 `extractAdviceRoutineBlocks` / `saveAdviceRoutine` 写入 `db.routines`，并将 `openPlanProposalSheet` 生成的只读 ChangeSet 接入 Phase 05 Plan Studio 审阅队列。
6. **生产常量与阈值保持**：原型为演示长分析折叠交互采用 `1500` 字符阈值，**正式生产（`advice-render.js` 第 379 行）继续保持现有 `12000` 字符规则不变**；其余附件上限常量（`4 / 50,000 / 90,000`）与模型预算（`8,000 / 18,000`）已与生产完全一致。

---

## 6. Phase 03.1 定向修订摘要

1. **移动端减法与动态防遮挡**：
   - 底部空闲 `#coComposer` 采用双行紧凑结构，在 `390×844` 下实测高度 **`94px`**（落在 `90–110px` 目标区间）。
   - 移除输入区冗余 `#coCtxBtn`，上下文状态统一收敛至顶栏 `#coTopCtxBtn`（实时显示 `自动 / 轻量 / 仅问 / x/4`）；输入区模型胶囊使用 `shortDisplayName()` 精简简称（如 `Claude 3.7`、`GPT-4o`、`Qwen 14B`），完整名称与供应商 ID 收纳于模型选择器及回答详情。
   - 已有对话时本地洞察栏保持单行折叠，空数据（`empty-data`）零消息时隐藏冗余洞察条；四按钮 `#coJumpDock` 按需显示（`scrollY > 90`、暂停跟随时或手动置顶），不占用首屏正文空间。
   - 引入 `ResizeObserver` 实时同步 `--co-bottom-space`，保证空闲、5 行多行输入、4 附件及活动训练 `.tideSessionBar` 叠加时均不遮挡最后一条消息。
   - `#coTuneBtn` 升级为统一双页签设置抽屉（`推理与联网 | 依据与模板`），主界面采用自然语言表达，协议细节收纳于 `<details class="coRawFold">`。
2. **P0 发送时任务路由与临时覆盖一致性**：
   - 新增 `CoachModels.taskIdForAttachments()` 与 `CoachModels.buildRequestSnapshot()`；`sendCurrentPrompt()` 在清空 `draftAttachments` 前构建不可变请求快照，并仅在请求被接受时消费 `state.tempOverrides[taskId]`，保证带图提问与历史图片重生成均稳定命中 `advice.vision`，第二条新提问自动恢复默认模型且历史回答模型身份不变。
3. **P0 `none` 模式、维度授权与跨模块上下文边界**：
   - 修复 `estimatePreSendContext()`：`none` 模式强制排除全部 7 类自动健康数据（含阶段报告 `reports`、`dailyPlans`、`futurePlans`、`rehabWeeks`、`history`、`foods`、`weights`），所有计数严格从实际选定数组动态计算（零硬编码）。
   - 关闭任一核心维度（`training` / `diet` / `weight`）时自动排除含跨维度汇总的 `reports`，且 `buildSimulatedReplyPayload()` 仅从 `pre.selectedData.rehabWeeks` 读取处方，严防越权引用 R8 个人处方。
   - 新增移交范围与提问日期冲突检测（`handoffConflict` + `handoffRangeMode`），提供显式切换；点击「清除」同步清除 `state.handoff`、`sessionStorage` 与 URL 查询参数；明确标示跨页演示数据尚未接入生产数据库，由 Sol 后续桥接。
