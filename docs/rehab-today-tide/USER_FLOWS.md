# Rehab Tide 用户旅程（阶段一 Workout + 阶段二 Records + 阶段三 Coach + 阶段四 Profile + 阶段五 Plan Studio）

## 一、全模块入口衔接

1. 从 [index.html](index.html) 或 [workout.html](workout.html) 底部导航点击 **「记录」**（或在桌面顶栏切换），直接进入 [records.html](records.html)。
2. 移动端非「今日」面板自动隐藏顶部品牌/工具栏以释放首屏与图表浏览空间（可通过底部「我的」调出主题与深浅模式）；桌面端顶栏随滚动自然离开视野。

---

## 二、阶段一：Workout 核心流程（UI 方向已冻结）

```mermaid
flowchart LR
    Mode["选择模式（全部 / 力量 / 康复 / 有氧 / 拉伸）"] --> Scope["getActiveScope() 统一过滤清单与统计"]
    Scope --> Check{"存在缺失必填剂量?"}
    Check -->|"是"| Editor["渐进式 DoseV2 编辑器（空白不编造）"]
    Check -->|"否（watch 不阻断）"| Active{"已有活动会话?"}
    Active -->|"有"| Guard["冲突抽屉：继续当前 / 结束结算 / 放弃开新"]
    Active -->|"无"| Live["进入全屏 #liveOverlay 圆盘；收起后底部浮条支持暂停/恢复/结束"]
```

---

## 三、阶段二：Records 多镜头探索与数据录入

> 完整设计说明与验收记录见 [RECORDS_DESIGN.md](RECORDS_DESIGN.md) 与 [RECORDS_ACCEPTANCE.md](RECORDS_ACCEPTANCE.md)。

### 3.1 总览、日历与周/月报联动

```mermaid
flowchart TD
    Date["全局记录日期（selectedDate · 仅总览/饮食显示）"] --> O["总览镜头（#goalPrefsBtn 改目标不重置记录 · 趋势进首屏）"]
    O -->|点按任意趋势点| Inspect["真实时间轴图表 + 非手势缩放/平移 + 单行 Glass 选点胶囊"]
    O -->|点按近两周活动日| Cal["日历镜头：合并年月/类型筛选 + 7 列月历 + 单日档案"]
    Cal -->|查看单日档案| Dossier["同日聚合：训练折叠(按 sessionId 去重)、饮食、体重、计划、休息日与空日"]
    Dossier -->|深链跳转饮食/体重并浏览器返回| Back["popstate 精确恢复原月份、选中日期与 scrollY"]
    O -->|点击顶部 阶段报告 胶囊| Rep["报告镜头（ISO 周历 / 月报隔离 · 阅读优先，管理后置）"]
    Rep -->|离线生成 / AI 模拟 / 判断降载| Ver["追加不可变快照版本（上限 3 版），支持内容哈希过期检测、切换与归档"]
```

### 3.2 AI 食物识别、联网核实与 5 秒批量撤销

```mermaid
sequenceDiagram
    participant U as 用户
    participant D as "openDietSheet 饮食抽屉"
    participant V as "联网核实状态"
    participant L as "饮食餐次账本 + #rcUndoBar"

    U->>D: 输入文本或触发图片识别演示（food.text / food.vision）
    D-->>U: 生成多条可编辑食物草稿（克数 / kcal / 蛋白）
    U->>D: 点击「联网核实」
    D->>V: 标记为「已联网核实」并展示证据摘要
    U->>D: 修改其中克数或热量数值
    V-->>D: 自动失效为「已编辑需重核」，防止错配证据入库
    U->>D: 点击「全部添加」
    D->>L: 写入对应餐次（早/午/晚/加餐）并刷新宏观营养进度条
    L-->>U: 底部弹出 5 秒「已批量添加 N 项 · 撤销」浮条
```

### 3.3 体重趋势、蓝牙秤与康复痛感闭环

- **体重镜头**：用户可通过「记录体重」手工录入或模拟触发「小米体重秤蓝牙读取」，系统即时计算 BMI，并在 `7天 / 30天 / 90天 / 1年 / 全部` 与 `日 / 周 / 月` 聚合视角下重绘含目标虚线的趋势图。
- **训练与康复镜头**：用户完成训练后可通过「记录康复反馈」记录 `1–5` 级体感、疼痛 `0–10` 与部位，及「不再加量 / 不适合」等标记；数据同步反映到近 7 次疼痛—RPE 双线图、`R8` 处方参考与每周降载判断。

---

## 四、阶段三：AI Coach 编辑式对话、可追溯依据与跨模块闭环

### 4.1 跨模块上下文移交与只读预填保护

```mermaid
flowchart LR
    Src["Today 洞察 / Records(饮食·体重·训练·报告) / Workout 结算"] -->|"写入 TideShell.coachHandoff（不自动发请求）"| Coach["coach.html 展示移交条与预填问题"]
    Coach --> Preview["右侧栏/抽屉实时预估本次携带依据（自动/轻量/仅提问 + 4维）"]
    Preview -->|"用户确认后点击发送"| Stream["渐进流式输出（支持随时停止且拦截迟到 chunk）"]
    Coach -->|"点击「返回来源」"| BackSrc["精准恢复原模块镜头与选中日期"]
```

### 4.2 回答版本、方案保存与 Plan Studio 只读移交

```mermaid
sequenceDiagram
    participant U as 用户
    participant C as "coach.html 主对话区"
    participant M as "模型路由 / 联网证据"
    participant P as "方案库 / Plan Studio"

    U->>C: 发送图文提问（触发 advice.vision，不改写 advice.chat 路由）
    C->>M: 模拟执行并区分「我的记录 / 处方 R8 / AI 推断 / 外部已深读·仅摘要」
    U->>C: 编辑原问题重问或重新生成
    C-->>U: 保留原有版本，原地切换 1/2/3 版（含独立数据快照）与星标保护
    U->>C: 点击「核对并保存至方案库」或「移交 Plan Studio」
    C->>P: 核对保存模板方案（不改日程）或生成带 R8 护栏的只读 ChangeSet
```

---

## 五、阶段四：Profile 健康档案、处方审阅与系统工作室

### 5.1 康复处方自然语言录入与 P0-1 权威保护

```mermaid
flowchart LR
    Base["当前有效处方 R8"] --> NL["自然语言录入 / 无 AI 手工替代"]
    NL -->|"模拟 AI 解析"| Draft["AI 解析草稿（含新增/进阶/观察/停做/缺参）"]
    Draft -->|"检测到新肿胀或高痛感冲突"| Gate["锁定确认 · 进入人工冲突核对"]
    Draft -->|"取消草稿"| Keep["R8 与历史事实保持不变"]
    Draft -->|"核对确认生效"| NewRx["新处方 R9 生效（覆盖旧限制，历史训练事实不改写）"]
```

### 5.2 Appearance 完整主题事务与 Plan Studio 移交

- **主题编辑事务**：修改 6 预设 / 明暗 6 色源 / 三滑杆 → 实时渲染预览（不写 `localStorage`）→ 修改主色如遇手工调整弹出保护确认 → 取消无损还原 / 保存持久化。
- **Plan Studio 移交**：`TideProfileStudio.getPlanStudioSnapshot()` 输出完整配置快照（独立目标预算、自由体型目标周期、当前处方、器材、阶段、长期规则及 AI 任务路由），与 `TideShell.demoConfigStore` 同源持久。

---

## 六、阶段五：Plan Studio 多目标协同、审阅应用与安全撤销

### 6.1 跨模块入口与配置同步流

```mermaid
flowchart LR
    T["Today / Workout / Profile"] -->|"带 ?from=...&view=... 进入"| PS["plan-studio.html（5 区域工作台）"]
    C["AI Coach / Records 复盘"] -->|"写入 TideShell.planProposalQueue（不直接写入计划）"| PS
    PS -->|"checkFreshness()"| F{"Profile 修订是否已更新?"}
    F -->|"stale"| Sync["顶部提示条 · 旧建议标为已过期 · 用户主动重同步"]
    F -->|"fresh"| Brief["Plan Brief + 独立覆盖周期配置"]
```

### 6.2 AI 调整审阅、原子应用与安全差异撤销

```mermaid
sequenceDiagram
    participant U as 用户
    participant NL as "自然语言 / 本地备用"
    participant R as "计划调整建议审阅"
    participant P as "正式周计划 (vN)"
    participant H as "历史事实与后续编辑"

    U->>NL: 提出局部范围调整或模拟 AI 失败降级
    NL-->>R: 生成带作用域与保护标记的审阅项（接受 ≠ 已应用）
    U->>R: 单项接受 / 低风险批处理（自动跳过处方与锁定项）
    U->>R: 点击「应用已接受建议」
    R->>P: 事务校验（计划版本 + Profile 修订 + 处方版本 + 锁定/完成态）
    alt 任一项存在冲突或过期
        R-->>U: 整体中止并展示冲突清单（零部分应用）
    else 全部校验通过
        R->>P: 原子写入并升级计划版本 vN+1，生成字段级 Diff 批次
    end
    U->>R: 触发「安全撤销此批调整」
    R->>H: 逐项核对是否发生后续训练完成或手动编辑
    R-->>P: 仅回滚无冲突差异，完整保留已完成训练与后续手动修改
```
