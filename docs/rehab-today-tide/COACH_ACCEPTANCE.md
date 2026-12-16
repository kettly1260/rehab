# Rehab Tide — Phase 03 AI Coach 验收报告（COACH_ACCEPTANCE.md）

- **验收脚本**：[verify-coach.mjs](verify-coach.mjs)
- **验收环境**：Chromium (Playwright Headless) · 本地静态服务 `127.0.0.1` · Node `v24.12.0`
- **实测总计**：**85 个场景（既有 76 项 + Phase 03.1 补充 9 项）：83 PASS，2 BLOCKED（`G06` 与 `P31-I` 手机原生虚拟软键盘无法在无头桌面 Chromium 模拟），0 FAIL，0 个 `console.error` / `pageerror`**
- **关联回归**：[checks.mjs](checks.mjs) 全 2,037 组配色（1,163,127 对颜色）全部 PASS；[verify-records.mjs](verify-records.mjs)（95 PASS / 1 BLOCKED / 0 FAIL）确认对 Today / Workout / Records 无视觉与功能回归。

---

## 1. 全量验收场景明细（A01–G12）

### A：基础对话（11/11 PASS）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| A01 | 从其他一级模块进入 Coach | **PASS** | 点击 Today 底部/顶栏「AI 教练」直接跳转 `coach.html` |
| A02 | 无历史记录 | **PASS** | `preset=empty&goal=empty-data` 下展示无记录引导，绝无虚假统计或默认减脂文案 |
| A03 | 输入并发送 | **PASS** | 发送问题后启动渐进式流式问答 |
| A04 | 多行输入 | **PASS** | `Shift+Enter` 换行保留多行文本，输入高度自适应 |
| A05 | 中文输入法 | **PASS** | `compositionstart` 期间按 `Enter` 绝不误发送 |
| A06 | 流式输出 | **PASS** | 分阶段渐进追加文本，非结束后一次性呈现 |
| A07 | 停止生成 | **PASS** | 停止后保留部分回复并标记「已停止」；注入迟到 chunk 验证 `injectLateChunk` 被拒绝且不覆盖回复 |
| A08 | 向上阅读 | **PASS** | 流式期间向上滚动暂停自动跟随，出现「回到最新」提示，不被拉回底部 |
| A09 | 回到最新 | **PASS** | 点击 `#coNewMsgBtn` 恢复自动跟随 |
| A10 | 草稿恢复 | **PASS** | 重载或切换视图后输入草稿完整恢复 |
| A11 | 快速提问 | **PASS** | 点击快速提问卡片正确填入输入框并支持前往记录补录 |

### B：历史与版本（12/12 PASS）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| B01 | 今日/7天/30天/全部 | **PASS** | 展示范围严格过滤各时间窗口记录 |
| B02 | 搜索消息内容 | **PASS** | 匹配文本内容并高亮关键词与上下文摘要 |
| B03 | 搜索日期及模型 | **PASS** | 按 `2026-10-18` 与 `gpt-4o-mini` 均可精准命中 |
| B04 | 搜索冷历史 | **PASS** | 勾选「包含全部历史」命中当前未渲染的冷历史条目 |
| B05 | 定位历史结果 | **PASS** | 点击搜索命中项自动切换范围/展开窗口并滚动定位高亮原消息 |
| B06 | 编辑原问题 | **PASS** | 在对应位置原地生成新回答版本并保留历史回答 |
| B07 | 重新生成 | **PASS** | 重新生成追加新版本，原有版本完整保留 |
| B08 | 切换版本 | **PASS** | 左右切换版本同步切换正文、模型标识与独立数据依据快照 |
| B09 | 星标版本 | **PASS** | 星标切换及状态保持正确 |
| B10 | 删除单版本 | **PASS** | 仅移除当前版本，其余兄弟版本完好且弹出 5 秒撤销条 |
| B11 | 清空历史 | **PASS** | 触发二次确认抽屉，取消不误删 |
| B12 | 长回复展开 | **PASS** | 长分析折叠时诚实提示原文总字符数（非模型截断），点击完整展开表格与方案块 |

### C：模型与推理（8/8 PASS）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| C01 | 切换供应商 | **PASS** | 「当前连接 / 其他连接 / 全部缓存」页签正确切换列表 |
| C02 | 模型收藏 | **PASS** | 收藏按钮与「仅收藏」筛选实时同步 |
| C03 | 最近使用 | **PASS** | 选中新模型后写入该任务最近使用列表 |
| C04 | 未配置供应商 | **PASS** | DeepSeek 未配置项标示 `aria-disabled="true"` 与「未配置 API Key」，点击拦截不可误选 |
| C05 | 添加图片 | **PASS** | 添加图片自动使用 `advice.vision` 模型，绝不静默修改 `advice.chat` 路由 |
| C06 | 推理档位 | **PASS** | Gemini 3 Pro 展示动态自然语言思考档位，`thinkingLevel` 等协议细节收纳于 `<details class="coRawFold">` |
| C07 | 备用模型 | **PASS** | 上游 502 失败后点击备用模型重试，成功完成并明确标记 `备用完成：GPT-4o` |
| C08 | 切换模型后查看旧回答 | **PASS** | 历史回答模型标识保持原样不被改写 |

### D：健康上下文（11/11 PASS）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| D01 | 自动模式 | **PASS** | 发送前预估正确计算重点、预计范围与记录数量 |
| D02 | 轻量模式 | **PASS** | 明确展示轻量模式裁剪说明与关键疼痛/中止记录优先保留 |
| D03 | 仅提问 | **PASS** | 断言模拟请求载荷 `attachedHealthRecordsCount === 0` 且明确排除个人健康档案与阶段报告，同时保留附件/模板边界说明 |
| D04 | 关闭饮食维度 | **PASS** | 关闭饮食开关后发送前预览实时标示「饮食已排除」 |
| D05 | 关闭训练维度 | **PASS** | 关闭训练开关后预览实时排除训练与计划数据 |
| D06 | 输入指定日期 | **PASS** | 提问包含 `2026-12-10` 时预览准确聚焦该日记录数 |
| D07 | 更改模型 | **PASS** | 切换 8k 本地通道模型后预估预算上限同步更新为 `8000 字符` |
| D08 | 无健康数据 | **PASS** | `empty-data` 档案不生成任何虚假记录或分析依据 |
| D09 | 查看历史回答依据 | **PASS** | 历史回答保持生成时不可变上下文快照 |
| D10 | 切换聊天历史范围 | **PASS** | 切换「全部」聊天记录时明确提示≠发送全部健康数据 |
| D11 | 最新康复处方 | **PASS** | 有效处方 `R8`（45–60°）覆盖旧版 `R7`，`watch` 不阻断，`missing_dose` 保持待确认 |

### E：附件、联网与错误（12/12 PASS）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| E01 | 图片添加及移除 | **PASS** | 图片进入处理中→就绪，移除同步更新任务路由 |
| E02 | 图片预览 | **PASS** | 点击图片缩略图打开大图预览抽屉 |
| E03 | 文本附件 | **PASS** | 64,200 字符 CSV 准确截断至 `50,000` 字符并标注 `已截断(50k)` |
| E04 | 未解析 PDF 等文件 | **PASS** | `knee-mri-report.pdf` 明确标注「仅元信息」，不误宣称全文已解析 |
| E05 | 超过附件数量限制 | **PASS** | 达到 `MAX_ATTACHMENTS = 4` 上限后阻止第 5 个添加 |
| E06 | 图片模型不兼容 | **PASS** | 视觉任务选非视觉模型 `o3-mini` 时展示「切换视觉模型 / 移除图片」恢复条 |
| E07 | 联网来源 | **PASS** | 区分「已深读」与「仅摘要」，并与「我的健康记录」分离呈现 |
| E08 | 搜索失败 | **PASS** | 模拟检索失败时提示失败且绝不生成虚假来源或引用编号 |
| E09 | 超时及网络失败 | **PASS** | 保留原提问与恢复按钮 |
| E10 | 上下文超限 | **PASS** | 413 失败卡提供「轻量重试」与「仅提问重试」按钮 |
| E11 | 输出达到上限 | **PASS** | 保留部分输出并展示「达到上限」徽标与「继续生成后续」按钮 |
| E12 | 请求诊断 | **PASS** | 诊断详情已脱敏，不含 API Key、Bearer 或完整敏感载荷 |

### F：跨模块与业务保护（10/10 PASS）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| F01 | Today 洞察移交 | **PASS** | 从 Today「问 AI」移交保留日期 `2026-12-14` 且不自动发送 |
| F02 | Records 饮食分析 | **PASS** | 从 `records.html?lens=diet&date=2026-12-12` 移交准确保留日期与范围 |
| F03 | 体重趋势分析 | **PASS** | 从体重镜头「问 AI 体重趋势」移交带入时间窗与趋势摘要 |
| F04 | 报告分析 | **PASS** | 从阶段报告移交保留周期 `2026-W50` 与报告版本 |
| F05 | 康复记录分析 | **PASS** | 从康复追踪移交明确携带处方 `R8` 状态 |
| F06 | 保存方案草稿 | **PASS** | 从长分析提取 `routine` 方案，先预览核对动作后保存至本地演示方案库 |
| F07 | Plan Studio 移交 | **PASS** | 生成含 R8 保护条件的只读变更提案，绝不自动改写训练计划 |
| F08 | 进入 Coach | **PASS** | 任何跨模块进入均为只读预填，绝不自动发出模型请求 |
| F09 | 活动训练期间切换 | **PASS** | 显示共享 `.tideSessionBar` 保活条（停靠顶栏下方），不创建第二套训练会话 |
| F10 | 返回来源模块 | **PASS** | 点击移交条返回按钮精确恢复 `records.html?lens=diet&date=2026-12-12` |

### G：主题与可访问性（11 PASS / 1 BLOCKED）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| G01 | 六套主题浅深色 | **PASS** | Forest/Ocean/Sage/Graphite/Amber/Lavender 浅深色全部协调 |
| G02 | 六个色源自定义 | **PASS** | 自定义六色源实时同步背景、正文、表面与输入区 |
| G03 | 玻璃透明度及模糊 | **PASS** | 调整不透明度与模糊后正文清晰可读 |
| G04 | 320px 窄屏 | **PASS** | 320px 零横向溢出（已修复Grid长按钮换行约束） |
| G05 | 其他五种宽度 | **PASS** | 360 / 390 / 419 / 640 / 1280px 全部零横向溢出 |
| G06 | 手机软键盘 | **BLOCKED** | 无头桌面 Chromium 无法模拟 iOS/Android 系统虚拟软键盘弹出，留待真机实测 |
| G07 | 焦点及 Escape | **PASS** | 打开抽屉按 `Escape` 关闭并精确恢复焦点到触发按钮 |
| G08 | reduced motion | **PASS** | `prefers-reduced-motion: reduce` 下动画过渡归零 |
| G09 | 长历史 | **PASS** | 1,040 条跨 14 个月大历史下冷历史检索与跳转准确定位 |
| G10 | 底部悬浮层 | **PASS** | 滚动到底部时输入区、导航胶囊与训练浮条均不遮挡最终消息 |
| G11 | 返回及滚动恢复 | **PASS** | 浏览器前进/后退与会话搜索/范围状态恢复正常 |
| G12 | Today/Workout/Records 回归 | **PASS** | 三大已验收模块无横向溢出与控制台报错，`verify-records.mjs` 95 PASS / 0 FAIL |

---

## 2. Phase 03.1 补充验收明细（P31-A .. P31-I，8 PASS / 1 BLOCKED）

| 编号 | 场景 | 结果 | 实测验证说明 |
|---|---|---|---|
| P31-A | 带图请求路由快照一致性 | **PASS** | 添加图片后发送快照 `taskId=advice.vision`、`profileId=prof-openai`、`modelId=gpt-4o`，与发送前一致且未污染 `advice.chat` |
| P31-B | 历史图片问题重生成路由 | **PASS** | 对历史图片消息 `msg-today-2` 点击「重新生成」，草稿为空仍从原消息附件正确识别 `advice.vision` / `gpt-4o` |
| P31-C | `none` 模式综合提问全零边界 | **PASS** | `none` 模式下提问周报/月报/综合总结，预估与实际请求 `counts` 中 7 项（含 `reports`）全部动态为 `0` |
| P31-D | 禁用训练维度防越权泄漏 | **PASS** | 关闭 `training` 后自动排除 `reports` 与 `rehabWeeks`，模拟回答正文不包含任何个人 `R8` 处方动作细节 |
| P31-E | 临时模型覆盖单次生命周期 | **PASS** | 选「仅本次请求临时覆盖」发第 1 问使用 `gpt-4o`，发送接受后立即消费，第 2 问恢复 `claude-3-7-sonnet` 且第 1 条历史身份保持 `GPT-4o` |
| P31-F | 跨模块日期冲突与清除移交 | **PASS** | Records 移交 `2026-12-12` 后在提问改看 `2026-12-09`，依据抽屉显式提示冲突且请求范围同步按 `2026-12-09` 发送；清除移交彻底清理状态与 URL 参数 |
| P31-G | 390×844 控制层实测高度与阅读区 | **PASS** | 空闲 `#coComposer` **`94px`**（90–110px 目标内）、顶部固定区 **`62px`**、底部浮层占位 **`186px`**、连续无遮挡阅读区 **`596px`**，冗余 `#coCtxBtn` 已移除且 `#coJumpDock` 按需出现 |
| P31-H | 极端高度叠加底部防遮挡 | **PASS** | 空闲、5 行多行输入、4 附件、活动训练 `.tideSessionBar` 四种组合下，滚动到底部均不遮挡最后一条消息或顶/底控件 |
| P31-I | 原生手机软键盘视口适配 | **BLOCKED** | 无头桌面 Chromium 无法模拟 iOS/Android 系统软键盘弹出视口压缩（留待真机实测） |

---

## 3. 浏览器截图索引（17 组洁净截图）

1. [coach-empty.png](views/coach-empty.png) — AI Coach 空状态（无虚假统计）
2. [coach-chat-light.png](views/coach-chat-light.png) — 正常对话时间线（浅色）
3. [coach-long-analysis.png](views/coach-long-analysis.png) — 长篇分析回答（KV 网格 + 横向滚动表 + 方案提取）
4. [coach-streaming-stopped.png](views/coach-streaming-stopped.png) — 流式输出及主动停止状态
5. [coach-history-search.png](views/coach-history-search.png) — 全历史搜索（包含冷历史关键词高亮）
6. [coach-versions.png](views/coach-versions.png) — 多版本回答切换与星标保留
7. [coach-model-picker.png](views/coach-model-picker.png) — 多供应商模型选择器（收藏/最近/未配置禁用）
8. [coach-reasoning-settings.png](views/coach-reasoning-settings.png) — 动态推理档位与联网策略抽屉
9. [coach-attachments-preview.png](views/coach-attachments-preview.png) — 图片缩略图、截断文本与仅元信息 PDF 附件
10. [coach-context-preview.png](views/coach-context-preview.png) — 发送前健康上下文依据预览与四维控制
11. [coach-answer-evidence.png](views/coach-answer-evidence.png) — 回答不可变实际数据依据快照
12. [coach-web-sources.png](views/coach-web-sources.png) — 外部联网来源（区分已深读与仅摘要）
13. [coach-error-recovery.png](views/coach-error-recovery.png) — 上游 502 失败恢复与脱敏诊断详情
14. [coach-records-handoff.png](views/coach-records-handoff.png) — Records 饮食上下文移交与一键返回（不自动发送）
15. [coach-routine-preview.png](views/coach-routine-preview.png) — 结构化方案保存前预览核对抽屉
16. [coach-themes-light.png](views/coach-themes-light.png) · [coach-themes-dark.png](views/coach-themes-dark.png) — 六套预设主题浅深色对照矩阵
17. [coach-desktop.png](views/coach-desktop.png) — 1280px 桌面三栏宽屏编辑布局

---

## 4. 已知限制与待确认设计决策

1. **环境限制（G06 & P31-I BLOCKED）**：无头桌面 Chromium 无法模拟原生系统虚拟软键盘的 `visualViewport` 压缩行为，需在 iOS Safari / Android Chrome 真机复核底部输入栏贴顶与消息避让。
2. **待用户确认的新增/扩展设计决策**：
   - **长回复原型折叠阈值**：为在演示数据下直观验证长篇分析折叠与展开交互，原型将折叠阈值设为 `1,500` 字符；**正式生产（`advice-render.js` 第 379 行）保持现有 `12,000` 字符规则不变**，不擅自更改生产配置。
   - **独立多会话扩展边界**：本阶段严格维持生产连续对话历史结构，未私自重构 `ai_messages` 数据模型。若未来需要「多会话切换 / 命名 / 分组」，需在下一轮架构评审中单独确认数据结构。
   - **活动训练保活条停靠位置**：在 Coach 页面中，为防止 `.tideSessionBar` 与移动端悬浮输入层及五栏底栏三层重叠，将 Coach 页内的 `.tideSessionBar` 统一停靠于顶部控制条下方（`top: 62px` / 桌面 `top: 136px`），请确认是否满意该避让布局。
