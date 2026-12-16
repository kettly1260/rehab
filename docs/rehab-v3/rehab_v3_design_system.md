# Rehab V3.1 全产品设计系统规范（Rehab Design System）

> **设计版本**: V3.1（Rehab Full Product Experience）  
> **设计定位**: **Premium Wellness × Editorial Minimalism × Adaptive Interface**  
> **范围校正声明**: `Plan Studio` 是 Rehab 内置的多目标与处方编排子系统，而非整个产品本身。本规范面向 Rehab 完整的五大一级模块（`今日 / 训练 / 记录 / AI 教练 / 我的`）及嵌入式 `Plan Studio` 子系统，所有设计均以项目真实生产能力（`index.html`、`today-view-core.js`、`training-dose-pure.js`、`workout-core.js`、`health-*.js`、`history-view.js`、`advice-panel.js`、`routine-library.js`、`sync*.js` 等）为事实依据。

---

## 一、产品定位与反管理后台十大准则

Rehab 是一个本地优先（Local-First PWA）的个人健康、运动康复、力量有氧训练、饮食体重管理与 AI 教练协同平台。V3.1 延续 Plan Studio V3.0 验证成功的 **Organic Editorial（林间晨露 / 深林夜色）** 视觉语言，并将其扩展为全产品统一、但各业务模块高度差异化的设计系统：

1. **Tonal Layering 替代线框围栏**：用亚麻暖白画布（`#F6F4EF`）、纯白微光浮面（`#FDFCFA`）和温润石色内块（`#EDEAE2`）的明度阶差建立秩序，大幅撤除 `1px solid` 表格边框与嵌套卡框。
2. **拒绝全页同质化矩形卡片**：不要把每个数字变成 KPI 小方格；健康趋势用细腻连续曲线、餐次用轻盈时间轴、设置用分组列表、训练执行用零干扰画布。
3. **衬线情感 × 等宽精准（Editorial Serif + Tabular Sans）**：问候标题、页面主标题与关键核心时长采用衬线体树立刊物级宁静感；训练倒计时、重量组次、热量与体重数值全部使用 `tabular-nums`，杜绝跳动。
4. **减少无意义徽章与分割线**：仅在真正需要区分来源（如 `康复师处方`、`AI 建议`、`联网核验`）或状态警戒时保留克制胶囊，常规行距与留白本身就是分隔。
5. **玻璃态严格克制（Selective Soft Glass）**：遵循 V7 性能与渲染代价红线——常规内容区一律使用稳定实底 Surface，仅移动端悬浮底导、跨页训练保活条、以及临态浮层可启用轻度 `backdrop-filter`，且在 V7 `economy` 动效档位自动降级为纯实底。
6. **业务语义色彩独立于情绪装饰**：康复绿、力量陶土、有氧静海蓝、拉伸熏灰紫、饮食暖琥珀、临床警示珊瑚红各自承担唯一明确的功能语义。
7. **训练专注至上（Distraction-Free Execution）**：进入训练执行态后，立即收起预设表单、历史统计、配置选项与 AI 建议，屏幕只保留当前动作、剩余时间/进度和核心控制。
8. **记录重时间线与趋势**：饮食、体重、健康与康复、训练日历分开承接，突出时间流动与阶段对比，不混杂在单一超长页面中。
9. **AI 教练重对话与显式上下文**：让用户清晰看到 AI 正在读取哪些训练/饮食/体重/处方记录、引用了哪条联网来源、处于哪个对话与版本，避免退化成空洞聊天框。
10. **设置清晰分层但不删减入口**：所有系统级能力（健康档案、目标、处方、动作库与器材、AI 路由、S3/WebDAV 同步、备份 CSV、语音、主题外观、实验功能、调试诊断）以清晰层级妥善安置。

---

## 二、五大一级模块与 Plan Studio 的差异化交互语法

| 模块 | 心智定位 | 参考气质（非复制） | 核心交互形态 | 禁止事项 |
|---|---|---|---|---|
| **今日 (`today`)** | 每日个人健康封面 | Apple Health + Oura | **首屏主焦优先级**：紧凑顶部状态 + 多计划选择器（按 `planId` 隔离任务）+ 突出呈现的今日训练计划卡；次要信息（营养摘要/体重/AI洞察/7日节奏）视觉降噪并随滚动呈现 | 禁止塞入多周排期网格、多个同等强度的视觉权重块，或混用多计划任务清单 |
| **训练 (`workout`)** | 专注执行引擎 | Apple Fitness | **双态分离 + 字段解耦**：准备态按 `executionMode`（`timed-set`/`repeated-hold`/`paced-reps`/`manual-reps`/`cardio-met`）展示与排队；执行态仅保留当前阶段（工作/换侧/组休/动作休）与核心控制 | 禁止通过 `goalIds` 反推执行模式；训练中严禁出现统计 KPI、管理按钮或 AI 对话框 |
| **记录 (`records`)** | 个人健康档案库与时间线 | Apple Health + Oura | **5 分段子视图**：总览 / 饮食（AI 文图识别+餐次时间线）/ 体重（趋势曲线+BMI+目标+报告+小米秤）/ 健康与康复（档案+康复周记录+手动运动）/ 训练与日历（月历单日详情+PR+热图+周月报） | 禁止把饮食、体重、训练历史揉在一个长页面无限向下滚 |
| **AI 教练 (`coach`)** | 拥有长期记忆的个人教练 | Linear + Editorial Chat | 顶部模型/历史/用量条 + **教练长期档案卡片**（康复阶段/最近训练变化/体重营养目标/重点留意）+ 按需展开的 `上下文设置 ⚙` + 结构化流式对话与建议跳转 | 禁止简化为单输入聊天盒，禁止默认在首屏堆砌工程上下文开关 |
| **我的 (`profile`)** | 分层生活与系统控制中心 | Apple Settings + Linear | 身份摘要卡 + **4 大清晰分组**（健康与目标 / 训练资产 / AI 与数据同步 / 外观与系统；移动端下钻带 `< 返回我的`，桌面 1280px 主从双栏） | 禁止把所有设置同时展开在首页，或把本地模拟成功提示伪装成已联通生产接口 |
| **Plan Studio**（嵌入子系统） | 专业而亲和的编排工作台 | V3.0 Organic Editorial | 从 `今日 → 管理计划` 等入口入栈：动态多目标周律条 / 8 态处方与独立目标次数·分钟预算 / 6 步 ChangeSet 审阅应用与撤销闭环 / DoseV2 抽屉 | **严禁**放入全局底导；严禁硬编码三目标、虚假自动分配孤立动作、或将「已采纳」直接当「已应用」 |

---

## 三、Design Token 规范（离线原生 CSS 变量与 V7 桥接）

### 3.1 色彩 Token 矩阵（Light × Dark）

| Token 变量 | 浅色 · 林间晨露 (`light`) | 深色 · 深林夜色 (`dark`) | 语义与使用边界 |
|---|---|---|---|
| `--rh-bg` | `#F6F4EF` | `#101512` | 全局画布底色 |
| `--rh-surface` | `#FDFCFA` | `#181F1B` | 主卡片、工作面板、抽屉底层 |
| `--rh-subtle` | `#EDEAE2` | `#222A25` | 嵌套色块、未选中胶囊、环轨底色 |
| `--rh-subtle-hover` | `#E4E0D6` | `#2B342E` | 次级可交互块悬停态 |
| `--rh-text` | `#1D2420` | `#EDF2EE` | 主正文、标题、计时数字 |
| `--rh-muted` | `#626D66` | `#9FA9A2` | 辅助描述、标签、副标题 |
| `--rh-faint` | `#8B958E` | `#737E77` | 时间戳、占位说明、低权重线稿基准 |
| `--rh-divider` | `rgba(29, 36, 32, 0.08)` | `rgba(237, 241, 238, 0.09)` | 仅用于极细列表内部区隔与桌面侧栏边线 |
| `--rh-rehab` / `-on` / `-soft` | `#3A664D` / `#FFFFFF` / `#DCE8E0` | `#7BC49B` / `#0E2418` / `#1D392A` | 品牌主色、康复目标、主行动按钮、有效处方 |
| `--rh-strength` / `-soft` | `#B56343` / `#F3E2DA` | `#E08F6E` / `#3A231A` | 力量训练、负重 PR、力量预算环 |
| `--rh-cardio` / `-soft` | `#4B6E84` / `#DFEAEE` | `#84B2CE` / `#1E313D` | 有氧运动、减脂管理、`watch` 观察执行、同步信息 |
| `--rh-stretch` / `-soft` | `#6F6684` / `#ECE8F2` | `#BDB0D4` / `#302A3C` | 拉伸与恢复、放松阶段 |
| `--rh-amber` / `-soft` | `#9E6B3B` / `#F4E9D8` | `#DFB17A` / `#3B2D1D` | 饮食营养、待补剂量提醒、版本差异确认 |
| `--rh-danger` / `-soft` | `#A54E4E` / `#F4E2E2` | `#E19191` / `#3F2121` | 临床停做、处方超预算、错误态、删除确认 |

### 3.2 与现有 V7 CSS Token 桥接关系（工程落地参考）

| Rehab V3.1 Token | 现有生产 V7 / Material 桥接目标（`css-src/60-v7-tokens.css` & `37-dark-mode.css`） | 说明 |
|---|---|---|
| `--rh-bg` | `--v7-bg` → `--md-sys-surface` | 若保留 Monet 动态取色，将中性暖白偏移混入 Surface，不硬覆盖主色相 |
| `--rh-surface` | `--v7-surface` → `--md-sys-surface-container-lowest` | 保持高可读低对比阴影层 |
| `--rh-subtle` | `--v7-surface-muted` → `--md-sys-surface-container` | 替代高饱和卡片套卡片 |
| `--rh-rehab` | `--v7-primary` → `--md-sys-primary` | 康复与主 CTA 与用户所选主题主色桥接 |
| `--rh-cardio` / `--rh-amber` / `--rh-stretch` / `--rh-danger` | `--v7-info` / `--v7-warning` / `--v7-stretch` / `--v7-danger` | 业务语义色保持独立，不受用户主题种子影响 |
| `--rh-text` / `--rh-muted` / `--rh-faint` | `--v7-text` / `--v7-text-muted` / `--v7-text-faint` | 保证 WCGA AA 对比度（正文 ≥ 4.5:1，大号计时 ≥ 7:1） |

### 3.3 字体、圆角、间距与动效阶梯

- **字体栈（100% 离线系统字体回退，零 CDN）**：
  - 展示衬线 `--rh-font-serif`: `Georgia, "Noto Serif SC", "Songti SC", "STSong", serif`
  - 正文与功能 `--rh-font-sans`: `Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`
  - 等宽数字规则：所有计时器、重量、组次、kcal、日期胶囊启用 `font-variant-numeric: tabular-nums`。
- **排版阶梯**：
  - `display-timer`: `52px–64px` / `line-height: 1.0`（仅训练执行页中心倒计时）
  - `editorial-title`: `24px–28px` / `line-height: 1.25`（页面主标题/问候）
  - `section-title`: `16px–18px` / `font-weight: 600`（区段标题）
  - `body`: `14px` / `line-height: 1.5`（标准正文）
  - `caption`: `12px`（次级说明与胶囊标签；`320px` 极窄底导标签允许 `11px`）
- **圆角与阴影**：
  - 主焦卡片 `24px`（`--rh-radius-card`），内嵌色块 `18px`（`--rh-radius-tonal`），分段容器/按钮 `999px`（全胶囊），底部抽屉顶部 `28px`。
  - 阴影只用两阶极柔扩散：`--rh-shadow-card`（`0 4px 20px rgba(29,36,32,0.045)`）与 `--rh-shadow-float`（`0 12px 32px rgba(29,36,32,0.11)`）。
- **交互触控与动效**：
  - 所有核心按钮与列表行保证最小触控尺寸 `44px × 44px`。
  - 动效曲线统一 `cubic-bezier(0.22, 1, 0.36, 1)`，时长 `140ms–240ms`；遵循 `prefers-reduced-motion: reduce` 与 V7 `economy` 模式降级约定。

---

## 四、全产品导航与状态持久化架构

### 4.1 响应式布局断点
- **320px / 360px / 390px（移动端）**：单栏流式布局 + 悬浮底部胶囊导航（`今日 / 训练 / 记录 / 教练 / 我的`）。`320px` 下底导收窄外边距并采用 `11px` 标签，确保五栏单行不折行、不溢出。
- **640px（大屏手机/平板竖屏）**：内容区居中限宽 `560px–600px`，记录页可双列排布营养与体重摘要，弹窗居中浮现或宽幅抽屉。
- **1280px（桌面端）**：固定 `228px` 左侧导航栏（品牌标识 + 五大一级模块 + Plan Studio 快捷入口 + 同步状态 + 快速记录触发器），主区自适应双栏（如训练准备左表单右序列、AI 教练左列表右对话、我的左分类右设置页、Plan Studio 左周律条右单日详情）。

### 4.2 全局训练保活条（Global Training Bar）与导航安全
- 严格遵循 `Workout UI Lifecycle ≠ Workout Session Lifecycle`：
  - 当用户在 `训练` 启动力量、有氧或康复计时后切换到 `今日`、`记录`、`AI 教练`、`我的` 或进入 `Plan Studio`，后台训练计时器、音频保活、WakeLock 语义与阶段进度持续运行。
  - 在非 `训练` 页面，底导上方（桌面端左下侧栏上方或顶部悬浮条）出现 `#rhGlobalWorkoutBar`，实时展示当前动作名、阶段与跳动计时，点击立即返回专注训练执行页，也可直接点暂停/继续。
- **二级路由与跨页直达训练契约**：
  - Plan Studio、我的子页、记录单日详情、饮食 AI 确认抽屉、模型选择器等全部入栈 `navStack`，支持顶部 `< 返回 [来源页]` 与 `Escape` 逐层回退。
  - **计划内容任选直达训练**：今日计划列表、训练准备动作序列、Plan Studio 单日清单与 DoseV2 动作详情抽屉均支持点击任意可执行动作直达该项专注训练；训练中通过底部轻量 `切换项目 ▾` 抽屉随时跨项跳转且保持累计计时不丢失；结算时按实际执行/标记的项目精确回写计划完成态。

### 4.3 软键盘、无障碍焦点陷阱与异常状态规范
- **Focus Trap 与焦点恢复**：底部/居中浮层 `#rhSheetCard` 具备 `tabindex="-1"`；打开弹窗时记录触发元素并将焦点移入弹窗，弹窗期间拦截 `Tab / Shift+Tab` 实现循环焦点陷阱；按 `Escape` 或关闭时安全恢复焦点至原触发元素。
- **浏览器返回栈与 `popstate`**：所有二次入栈视图（Plan Studio、Profile 分层二级页）在受控环境中调用 `history.pushState` 并监听 `window.popstate`（含 `try/catch` 兼容 `file://`），按系统返回键逐层出栈回退。
- **软键盘弹出避让 (`visualViewport`)**：监听 `window.visualViewport.resize` 实时计算键盘高度并写入 `--rh-kb-inset`；软键盘弹出时自动隐藏底部悬浮主导航和全局快捷 `+` 按钮，将底部输入栏抬升至键盘上方可视区，绝不遮挡正文或“失去焦点吞点击”。
- **动效降级 (`prefers-reduced-motion` + `economy`)**：系统开启减少动态效果或应用切至 V7 `economy` 档位时，自动关闭玻璃态 `backdrop-filter`（降级为稳定实底）并缩短/关闭过渡动画，保障低端机与敏感用户零眩晕。
- **离线态、持久化与重置**：原型状态自动持久化至 `localStorage`（`rehab.v3_1.proto.v1`），审阅工具栏提供一键 `重置数据`；PWA 顶部显示克制亚麻灰离线横幅，训练中断检测未结算 Journal 呈现继续/丢弃恢复条。

---

## 五、业务模型规则与工程兼容性边界声明

1. **P0-2 动态多目标核算与孤立目标保护**：
   - 周会计引擎严禁硬编码固定目标键名，所有扩展/自定义目标均进入动态统计、7 日叠色胶囊图，且**每周次数 (`contribSessions`) 与每周分钟数 (`contribMin`) 分别计算**。
   - 共享省时按逐动作服务目标数核算：$$T_{\text{saved}} = \sum_i \max(0, n_i - 1) T_i$$（其中 $n_i$ 为该动作实际服务的启用目标数，$T_i$ 为单次物理耗时）。
   - 当某目标被停用/删除导致动作失去全部目标时，`syncGoalAssociations()` **禁止**将其虚假自动分发给所有启用目标，而是保留为空数组并标为 `未归属目标`，通过 `assignGoals` 抽屉由用户或 AI 建议后显式确认。
2. **P0-4 三字段严格解耦与零运行时推倒**：
   - 每个动作独立维护 `executionMode`（`timed-set` / `repeated-hold` / `paced-reps` / `manual-reps` / `cardio-met`）、`sourceKind`（`prescription` / `ai` / `routine` / `custom`）与 `goalIds`，三者绝不互相替代或反向推断。
   - 继续沿用现有 `data.db` 集合与 `training-dose-pure.js` DoseV2 Schema；训练执行页视觉重构直接绑定现有 `workout-engine.js`、`workout-core.js`、`workout-cardio.js`、`workout-voice.js`、`workout-wakelock.js`、`workout-media-session.js` 与 `workout-pip.js` 状态流，原型仅作多阶段演示。
3. **本阶段仅交付设计、原型与验证**：不修改任何生产 JS/CSS/HTML 代码、不改动 `docs/plan-studio-v2/` 与 `docs/plan-studio-v3/` 历史设计基线。
