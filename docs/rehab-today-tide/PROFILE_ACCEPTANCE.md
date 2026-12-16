# Rehab Tide — Phase 04 Profile 验收实测报告（PROFILE_ACCEPTANCE.md）

## 1. 测试环境与总览

- **测试脚本**：[verify-profile.mjs](verify-profile.mjs) · 另附带色板脚本 [checks.mjs](checks.mjs) 与既有模块回归 [verify-coach.mjs](verify-coach.mjs)、[verify-records.mjs](verify-records.mjs)
- **浏览器环境**：Playwright Headless Chromium
- **测试视口**：`320×840`、`360×840`、`390×844`、`419×840`、`640×840`、`1280×840`
- **主题覆盖**：Forest / Ocean / Sage / Graphite / Amber / Lavender × 浅色 / 深色（12 种全覆盖实测 + `2,037` 组色板数学对比度校核）
- **数据规模**：完整档案 + 不完整情景档案、224 条目录动作、4 套训练方案、8 个 AI 供应商（含归档与未配凭据）、50 个模型缓存、15 项任务路由、4 类搜索服务、6 套循环备份快照、3 版历史康复处方
- **总计统计（`verify-profile.mjs` · Phase 04.1）**：**`172 PASS` / `14 DEFERRED` / `1 BLOCKED` / `0 FAIL` / `0 NOT RUN` / `0 Console Errors` / `0 Page Errors`**（[views/](views/) 共输出 26 张浏览器实拍截图；含基础 A–J 共 177 项 + Phase 04.1 独立补充验收 `P41-A` 至 `P41-J` 共 10 项 = 187 项）

> **关于 `DEFERRED` 与 `BLOCKED` 的诚实边界**：
> - `J18`（原生手机虚拟软键盘弹出视口遮挡）标记 **BLOCKED**：无头桌面 Chromium 无法拉起 iOS/Android 系统软键盘，需真机实测。
> - `I01–I13 / I15`（共 14 项）显式标记 **DEFERRED**：涉及生产 IndexedDB 跨模块数据库持久化联调，静态原型未写生产数据库，待 Sol 集成生产数据时端到端验证。
> - `E21–E22`（独立命名自定义主题）在本原型中已实现并归档于独立存储键 `rehab.tide.v3x.customThemes`，生产集成时是否纳入跨设备同步仍需用户确认；**不宣称生产已具备**。

---

## 2. 分组实测结果明细（A–J 共 177 项实测断言）

### A 组：导航与健康档案（9 PASS / 0 FAIL）
| 编号 | 场景 | 结果 | 关键实测断言与证据 |
|---|---|---|---|
| A01 | 从其他模块进入 Profile | **PASS** | 在 `records.html` 点击底部「我的」跳转进入真实 `profile.html` |
| A02 | 设置分类切换 | **PASS** | 点击「健康档案与身体数据」正确切换子视图与标题 |
| A03 | 编辑基础信息 | **PASS** | 修改年龄 `31 → 32` 并保存，诊断数与体重历史数组长度不变 |
| A04 | 取消编辑 | **PASS** | 修改后点「取消编辑」，内存档案年龄仍保持 `31` |
| A05 | 缺失体重或身高 | **PASS** | 切换「空缺档案」后 `heightCm===null`、`weights.length===0`，展示「不编造/不推算」 |
| A06 | 新增诊断 | **PASS** | 来源下拉仅含医生确诊/康复师评估/用户自述，排除“AI 生成”，保存成功 |
| A07 | 编辑检查结果 | **PASS** | 更新 MRI 备注后 `exam-fms-202612` 仍完整保留 |
| A08 | 过敏和普通偏好 | **PASS** | 危险红框「过敏与食物不耐受」与普通运动偏好明显隔离 |
| A09 | 未保存退出 | **PASS** | 脏表单点击返回触发守卫弹窗，提供继续编辑/放弃/保存 |

### B 组：多目标与康复处方（15 PASS / 0 FAIL）
| 编号 | 场景 | 结果 | 关键实测断言与证据 |
|---|---|---|---|
| B01 | 同时启用多个目标 | **PASS** | 康复/力量/有氧 3 目标同时启用互不覆盖 |
| B02 | 修改康复单次时长 | **PASS** | 康复改 `35` 分钟后力量仍保持 `45` 分钟 |
| B03 | 修改力量每周频率 | **PASS** | 力量改 `4` 次后康复(`5`)、有氧(`4`)频率不变 |
| B04 | 暂停某个目标 | **PASS** | 暂停有氧减脂后 `paused===true` 且保留原 `30` 分/`4` 次配置 |
| B05 | 查看当前处方 | **PASS** | 正确显示最新有效版本 `R8` |
| B06 | 查看历史处方 | **PASS** | `R7`/`R6` 明确标示「历史归档版本」 |
| B07 | 自然语言录入 | **PASS** | 解析产生草稿，不修改当前生效处方 `R8` |
| B08 | 核对处方差异 | **PASS** | 新增/进阶/观察/停做标签与自然语言变化清晰区分 |
| B09 | 缺失剂量 | **PASS** | 台阶控制上步保持 `缺失剂量 · 待确认`（`null`），不编造 `0` |
| B10 | 观察动作 | **PASS** | 侧卧髋外展标示「观察中（不阻断）」，不升级为停做 |
| B11 | 当前明确停止 | **PASS** | 触发「AI 建议解除单脚落地跳」被安全门禁拦截 |
| B12 | 最新确认恢复处方 | **PASS** | 确认 `R9` 复诊恢复后，`currentVersion==='R9'` 且旧 `R8.isCurrent===false`（含冲突示例自动阻断确认） |
| B13 | 取消处方草稿 | **PASS** | 取消后 `currentVersion` 保持 `R8` 不变 |
| B14 | 原始处方来源 | **PASS** | 明确区分 `康复师原始处方 / AI 解析草稿 / 用户核对修正 / 缺失待确认` |
| B15 | 更新当前处方 | **PASS** | 启用 `R9` 后比对更新前后 `historyFacts` 字符串完全一致 |

### C 组：训练资源（10 PASS / 0 FAIL）
| 编号 | 场景 | 结果 | 关键实测断言与证据 |
|---|---|---|---|
| C01–C02 | 搜索与分类筛选 | **PASS** | 搜索「单腿硬拉」返回 2 条独立条目；切「康复处方动作」仅剩 `act-rdl-rehab` |
| C03–C04 | 改名保身份 & DoseV2 | **PASS** | 改名保存后 `actionId` 仍为 `act-rdl-rehab`，组数更新为 `3` |
| C05–C06 | 方案保存与复制 | **PASS** | 复制方案保留 4 项完整 DoseV2 剂量，原方案不变 |
| C07 | 删除资源 | **PASS** | 归档/删除前弹窗展示受影响方案与历史事实数 |
| C08 | 历史关联 | **PASS** | 依据稳定 `actionId` 关联，提供跨周中等置信度候选核对 |
| C09 | 添加自定义器材 | **PASS** | 新增「壶铃 12kg」自动同步进健康档案可用器材数组 |
| C10 | 加载训练方案 | **PASS** | 开启活动训练模拟条时点击加载方案弹出「活动训练会话保护」拦截 |

### D 组：AI 设置与 15 项任务（20 PASS / 0 FAIL）
| 编号 | 场景 | 结果 | 关键实测断言与证据 |
|---|---|---|---|
| D01–D04 | 供应商新增/协议/模拟验证 | **PASS** | 协议切换同步模板 URL；模拟失败保留原用户输入；模拟成功正常保存 |
| D05 | 凭据保护（P0-6） | **PASS** | 输入 `sk-PROBE-SECRET-998877` 后扫描 DOM/`localStorage`/`sessionStorage`/Console 全文零出现 |
| D06–D07 | 模型添加与同名隔离 | **PASS** | `prof-openai::gpt-4o` 改别名后，`prof-openai-resp::gpt-4o` 别名仍为 `原生联网版` |
| D08–D09 | 归档供应商与删除模型 | **PASS** | 归档 OpenAI 后 `advice.vision` 显示「模型不可用」且历史回答保留；删除前提示受影响路由 |
| D10–D13 | 全局默认与 15 项任务 | **PASS** | 15 项任务全数渲染；改全局默认后继承项更新而独立项不变；支持单任务覆盖与恢复继承 |
| D14–D17 | 视觉拦截/动态推理/备用/联网 | **PASS** | `advice.vision` 拦截点击纯文本 `o3-mini`；推理选项按模型 `paramStyle` 变化；主备独立 |
| D18–D20 | Prompt 模板与用量 | **PASS** | 编辑模板保存生效；无效 JSON 阻止导入；未知单价模型显示「未配置单价 · 无法估算」 |

### E 组：主题与外观（22 PASS / 0 FAIL）
| 编号 | 场景 | 结果 | 关键实测断言与证据 |
|---|---|---|---|
| E01–E08 | 6 预设、明暗隔离、6 色源 | **PASS** | 浅/深/跟随系统正常；修改浅色 `inlay` 后深色 `inlay` 未被覆盖 |
| E09 | 修改主色保护手工色板 | **PASS** | 存在手工 6 色时改主色弹窗确认，选择保留后原手工 `inlay` 完好 |
| E10–E12 | 三滑杆控制 | **PASS** | 浓度、玻璃透明度、背景模糊动态同步 CSS Token |
| E13–E17 | 事务预览/取消/保存/重置 | **PASS** | 预览不写 `localStorage`，取消后完整对比 `TideStyle.getSavedState()` 一致；重置仅影响当前预设 |
| E18–E20 | 极端色保护、语义色与 6 模块预览 | **PASS** | `RehabPalette` 亮度钳制与 6 模块联动卡同源变量验证 |
| E21–E22 | 独立命名自定义主题 | **PASS** | 新建与删除自定义主题不改写 `rehab.tide.v3x.appearance` 预设（注明为原型新增扩展） |

### F 组：训练语音与偏好（16 PASS / 0 FAIL）
- **F01–F16 全部 PASS**：开关/语速/四优先级/可用与不可用本地语音区分、Legado 预览确认导入、无效 JSON 阻止、Header JSON 校验、删除音源提示、模拟测试成功与在线失败自动回退本地语音、缓存开关与清空缓存保留 `68` 条训练历史、超时 `1000–15000ms` 校验、语言与触觉偏好、活动训练期间修改提示条不重启计时器。

### G 组：数据、同步与备份（30 PASS / 0 FAIL）
- **G01–G30 全部 PASS**：仅本地/S3/WebDAV 切换各自保留配置、凭据遮蔽防 `secretProbe` 泄漏、模拟失败队列与重试、离线状态本地保存不丢数据、JSON/GZ 与饮食/训练 CSV 分离预览、损坏包阻止导入、减量风险包取消保持原数据不变、快照恢复弹窗确认与活动会话拦截、加密 AI 包错密码保留现有配置及三态分离、脱敏诊断不含密钥。

### H 组：实验功能与应用管理（13 PASS / 0 FAIL）
- **H01–H13 全部 PASS**：小米体重秤与蓝牙条件回退、ACP 开关联动 AI 供应商可用状态、版本 `v504` 与隔离缓存说明、活动训练延迟更新提示、复制版本脱敏校验、PWA 三态切换、低频诊断折叠。

### I 组：跨模块配置一致性（2 PASS / 14 DEFERRED / 0 FAIL）
- **I14**：**PASS** — 实测 `window.TideProfileStudio.getPlanStudioSnapshot()` 完整深拷贝导出脱敏移交快照（含 `revisionId`、独立目标、当前 `R9` 处方、完整 DoseV2 `savedRoutines` 与长期规则）。
- **I16**：**PASS** — 从 `coach.html` 模型选择器点击「管理供应商配置」跳转至 `profile.html?from=ai-coach&section=ai-providers`，再点击横幅「返回 AI 教练」准确返回 `coach.html`。
- **I01–I13 / I15（共 14 项）**：**DEFERRED** — 统一原型语义与不覆写历史契约已落地，跨页面真实生产 IndexedDB 联调测试留待 Sol 生产集成阶段执行（不在静态原型中伪标 PASS）。

### J 组：响应式、可访问性与回归（25 PASS / 1 BLOCKED）
- **J01–J06**：`320 / 360 / 390 / 419 / 640 / 1280px` 全部通过 `scrollWidth <= clientWidth + 1` 无横向溢出检验。
- **J07 / J21**：实测 6 预设 × 浅/深色共 12 种组合：全部无溢出；浏览器真实计算对比度最低值 **`--ink` on `--surface` = `11.80:1`**、**`--dim` on `--inlay` = `5.05:1`**（均远超 4.50:1）。
- **J08–J11 / J17 / J19–J20**：实测超长模型名不撑破、长处方展开不溢出、224 条动作分页加载 `30 -> 80`、键盘 Tab 焦点转移、`prefers-reduced-motion` 生效、底部安全区与活动训练浮条零重叠（`btnBottom <= sessionBarTop`）。
- **J12–J15**：IME `isComposing` Enter 防误提交、Escape 关闭抽屉、焦点恢复与 `popstate` 浏览器返回全部通过。
- **J23–J26**：`index.html`、`workout.html`、`records.html`、`coach.html` 回归零报错、零溢出。
- **J18**：**BLOCKED**（桌面无头浏览器无法拉起真实手机系统软键盘）。

---

## 3. Phase 04.1 独立补充验收明细（P41-A 至 P41-J · 10 PASS / 0 FAIL）

| 编号 | 独立验收场景 | 结果 | 关键实测断言 |
|---|---|---|---|
| **P41-A** | 局部更新单动作保持其他有效动作与停做限制 | **PASS** | 局部输入后审阅草稿保留未提及的 4 项 `R8` 动作；确认 `R9` 后共保持 5 项且 `单脚落地跳` 维持 `stopped` / `painRule==='禁止'` |
| **P41-B** | 原文剂量待确认保持 `null` 与未识别原文人工核对 | **PASS** | 输入「坐姿末端伸膝继续，具体剂量待确认」解析得 `sets===null && reps===null && work===null && doseSource==='pending'`；未识别文本进人工核对、确认锁定、不伪造“陈理疗师”署名或痛感规则 |
| **P41-C** | 普通编辑无法解除停做及分层审计隔离 | **PASS** | `单脚落地跳` 编辑抽屉显示锁定警告、禁用状态下拉且无 `continued` 选项；「本次训练调整」仅写 `sessionAdjustments` 不改 `actions`/`originalActions`；「录入纠错」保持 `originalActions` 不变并写入 `auditLog` |
| **P41-D** | 最新确认康复师恢复处方替代旧限制 | **PASS** | 确认含康复师复诊来源的 `R9` 后，`单脚落地跳` 恢复 `progressed` 且 `painRule!=='禁止'`，同时 `R8` 保持 `stopped` 历史归档 |
| **P41-E** | 移交快照任意嵌套字段深拷贝隔离 | **PASS** | 篡改 `getPlanStudioSnapshot()` 返回的 `enabledTrainingGoals` / `activePrescription` / `planAiTaskConfigs` / `savedRoutines` / `longTermRules`，验证 `ProfileApp.state` 及再次读出完全不变 |
| **P41-F** | 移交快照零凭据与修订标识 | **PASS** | 扫描 `getPlanStudioSnapshot()` 与 `localStorage['rehab.tide.v3x.planStudioSnapshot']` 不含任何 `sk-demo` / `maskedKey` / `apiKey` / `secretKey` / `baseUrl`，且携带 `pf-rev-*` 修订标识与完整 `savedRoutines[].items` |
| **P41-G** | 命名自定义主题全生命周期不覆写原预设 | **PASS** | 设置 `forest` 定制值后完成「创建 → 应用 → 编辑色块保存 → 重命名 → 复制 → 删除」，前后比对 `TideStyle.getSavedState().library.forest` 完全一致 |
| **P41-H** | 旧全局调色悬浮窗 `#designer` 主色保护 | **PASS** | 在 `index.html` 手工修改 `inlay` 后改变 `.hex` 主色，立即显示 `#designerSeedGuard` 阻止静默清空 `light/dark`，点击保留按钮后原手工 `inlay` 完好 |
| **P41-I** | 跨独立页面读取同一发布快照与 stale/reload | **PASS** | 在 `profile.html` 修改康复时长为 `38` 分后跳转 `coach.html` 通过 `TideShell.planStudioHandoff.read()` 读出 `38` 分；Profile 再改为 `42` 分后跨页检测 `checkFreshness(rev1).status==='stale'`，调用 `reload()` 读出 `42` 分 |
| **P41-J** | 未执行跨模块数据库项诚信标示 `DEFERRED` | **PASS** | 断言结果集中 `I01–I13` 与 `I15` 共 14 项均为 `DEFERRED` 且 0 FAIL |

---

## 4. 关联工具与跨模块回归记录

| 命令 | 结果 | 说明 |
|---|---|---|
| `node docs/rehab-today-tide/verify-profile.mjs` | **172 PASS / 14 DEFERRED / 1 BLOCKED (`J18`) / 0 FAIL** | 0 Console / 0 Page Error；输出 26 张实拍截图；含 `P41-A..J` |
| `node docs/rehab-today-tide/checks.mjs` | **PASS** | 2,037 组配色共 1,163,127 对颜色全部通过对比度门槛 |
| `node docs/rehab-today-tide/verify-coach.mjs` | **83 PASS / 2 BLOCKED / 0 FAIL** | 0 Console / 0 Page Error；Phase 03.1 修复与共享主题/跳转无回归 |
| `node docs/rehab-today-tide/verify-records.mjs` | **95 PASS / 1 BLOCKED (`G15`) / 0 FAIL** | 0 Console / 0 Page Error；跨模块导航与主题无回归 |
