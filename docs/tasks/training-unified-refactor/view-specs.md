# V01–V07 统一视图规格与组件归属

> 所有新增/重构 UI 均使用 `60-v7-tokens.css` 语义变量与 Material Symbols Rounded 图标，不另建样式框架。

## 统一任务壳（Task Shell）
- 容器：`#trainingTaskShellRoot` 挂载于 `document.body` 末尾（脱离 `#workout` 祖先 transform/overflow），`data-testid="training-task-shell"`，`role="dialog"`，`aria-modal="true"`。
- 布局：三段 flex 列布局：
  1. `header`：左返回/关闭按钮（≥44×44px）、居中或左对齐标题 + 范围/步数胶囊（如 `仅本次训练，不改变原处方`）；
  2. `content`：唯一纵向滚动区域（`flex: 1; overflow-y: auto; overscroll-behavior: contain`）；
  3. `footer`：文档流内底部操作栏（不采用 `position: fixed` 悬浮覆盖列表末尾），随 `visualViewport` 与 `env(safe-area-inset-bottom)` 自动留白。
- 生命周期：打开时对 `#today`, `#workout`, `#records`, `#ai-coach`, `#profile`, `.bottom-nav` 设置 `inert` 与 `aria-hidden="true"`；接入 `navStack` 与 `focusTrap`；关闭时按栈恢复焦点与滚动。

## V01：训练工作台（`#workout` idle/draft 区）
- 元素顺序：准备度卡片 → 上下文切换条（各今日计划 tab / 自由训练草稿 tab）→ 模式切换（计时训练 / 有氧 / 补录）→ 当前队列头（上下文名、日期/来源、保存状态、唯一“添加动作”主入口与“导入方案 / 存为方案 / 批量调参”次级菜单）→ 动作清单（`data-testid="training-item-{itemId}"`，每行显示名称、模式标签、剂量摘要、侧别、来源徽标、待处理提示，操作：编辑、替换、上移/下移、移除 `data-testid="training-item-remove-{itemId}"` ≥44×44px）→ 底部单一主 CTA（“开始训练”或待补项定位提醒）。
- 边界状态：
  - 已完成今日计划：显示已完成状态与“查看详情 / 重做或切回自由训练”，不显示“空训练”。
  - 缺量或待确认风险：主 CTA 标注待处理数量并点击聚焦首条待处理项，不自动补默认值。

## V02：统一动作选择器（Task Shell 视图）
- `data-testid="training-action-picker"`。
- 元素顺序：header（返回 + “选择动作”）→ 固定搜索输入（`data-testid="training-picker-search"`，输入不重建外框）+ 来源筛选 chips（全部 / 康复处方 / 个人动作 / 个人方案 / 已确认计划 / 最近使用）→ 结果列表（仅更新列表区；支持多选框、同身份多来源版本切换按钮、详情预览入口；零结果提供“直接新建动作”）→ footer（已选计数 + 单一按钮 `data-testid="training-picker-confirm"`“添加 N 个动作”）。

## V03：统一动作与剂量编辑器（Task Shell 视图）
- `data-testid="training-dose-editor"`。
- 元素顺序：顶部范围条（“仅本次训练，不改变原处方/默认值” 或 “动作库默认定义”）→ 身份/执行模式选择（`manual-reps`/`paced-reps`/`timed-set`/`repeated-hold`）+ 只读处方原文折叠卡 → 常用剂量（组数、次数或时长、组间休息、侧别）→ 各组相同 / 逐组设置开关 + 纵向逐组列表（`data-testid="training-set-{setId}"`）→ 折叠“间隔与换边”（折叠态显示非零/非默认摘要；含次间、每 N 次休息规则、换边、动作间）→ 负荷/单位、目标 RPE、备注 → 明确范围选项（仅管理/显式需要时出现的未默认勾选开关：“同时更新个人默认值”/“更新个人方案”）→ footer 单一主按钮 `data-testid="training-editor-save"`。
- 校验失败：保留全部已填输入、展开状态、未变风险确认与滚动位置，高亮错误字段并聚焦首个错误字段。

## V04：导入预览（Task Shell 步骤）
- 显示来源名称、版本/日期、待导入条目的剂量/缺失/风险摘要、与当前草稿重复项提示（默认跳过或明确仍然添加，每项独立 `itemId`）。
- 选项：默认“追加到当前草稿”；“替换当前草稿”需二次确认且备份原草稿可撤销；提交使用 `operationId` 幂等。

## V05：训练执行与暂停编辑（`#workout` running/paused）
- 保留现有计时面板、语音、唤醒锁、PiP、Media Session。
- 新增运行态休息微调控制：`data-testid="training-runtime-rest-minus"`（-15s）、`data-testid="training-runtime-rest-plus"`（+15s）、“结束本次休息”，仅作用于当前 phase。
- 新增暂停态“修改接下来”按钮：`data-testid="training-runtime-edit-remaining"`，点击先暂停，允许编辑未开始组或后续条目；取消保持暂停。

## V06：结果与回写
- 结算页记录原计划、本次调整、实际完成/跳过、实际工作/休息/手动等待时长、反馈；支持“另存为个人方案”（不影响原处方）；按 `taskId`/`itemId` 幂等回写今日计划并恢复自由草稿。

## V07：动作库管理（`#profile` → 方案/动作库）
- 复用共享目录行、搜索、筛选与 V03 编辑器（`management` 模式）；顶栏提供“新建动作”按钮；支持编辑默认参数、别名/标签/部位、归档/撤销（绝不与工作台“从本次移除”混用）；处方条目只读展示医嘱原文与关联。
