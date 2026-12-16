# Rehab Tide — Phase 02 / 02.1 Records 验收报告（RECORDS_ACCEPTANCE.md）

- **验收脚本**：[verify-records.mjs](verify-records.mjs)
- **验收环境**：Chromium (Playwright Headless) · 本地静态服务 `127.0.0.1` · Node `v24.12.0`
- **最近一次全量运行结果**：**96 个实测场景：95 PASS，1 BLOCKED（`G15` 手机原生软键盘无法在无头桌面 Chromium 模拟），0 FAIL，0 个 `console.error` / `pageerror`**

---

## 1. 六大验收门槛（Gate 1–6）状态

| 门槛 | 验收要求 | 状态 | 实测依据 |
|---|---|---|---|
| **Gate 1：视觉质量** | 保持 Tide 品牌一致性、独立数据日志排版、图表克制、六套主题协调 | **PASS** | [records-overview-light.png](views/records-overview-light.png)、[records-themes-light.png](views/records-themes-light.png)、[records-themes-dark.png](views/records-themes-dark.png) |
| **Gate 2：功能覆盖** | 全部生产 Records 功能均有入口；无未授权删除；差异均已记录 | **PASS** | 见 [FUNCTION_MAPPING.md](FUNCTION_MAPPING.md) 与 [RECORDS_DESIGN.md](RECORDS_DESIGN.md) |
| **Gate 3：交互闭环** | 饮食 AI/手动/核实/撤销、体重录入趋势、训练详情、康复周处方、日历、报告版本、主题定制 | **PASS** | 全部 7 条闭环均通过 Playwright 真实点击/输入/提交验证 |
| **Gate 4：数据表达** | 区分零值与缺失值、AI 估算与核实、跨目标不重计时长、ISO 周、内容哈希过期检测 | **PASS** | A07/B10–B15/C09–C10/D07–D16/E04–E06/F01–F14 均通过断言 |
| **Gate 5：响应式与无障碍** | 320/360/390/419/640/1280px 零溢出；6 主题浅深色与自定义主题实时对比度达标；键盘/焦点恢复/Back 滚动恢复 | **PASS（G15 标 BLOCKED）** | 6 宽度 × 6 视图零横向溢出；390×844 六域首屏可见；`G15` 诚实标记 `BLOCKED` |
| **Gate 6：已验收模块保护** | Today 与 Workout 视觉不变、共享导航正常、不修改生产代码 | **PASS** | Today/Workout 页面布局回归检查与 `checks.mjs`（2,037 组）全通过，零生产文件改动 |

---

## 2. 第 16 节全场景验收明细（A01–G20）

### R-A：导航与记录总览
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| A01 | 从 Today 进入 Records | PASS | 点击 Today 底部/顶栏「记录」直接进入 `records.html` |
| A02 | 从 Workout 进入 Records | PASS | 点击 Workout「记录」直接跳转，`aria-current="page"` 正确 |
| A03 | 切换 Records 子视图 | PASS | 切换饮食/总览仅挂载当前活跃视图，无热力图等旧视图残留 |
| A04 | 切换记录日期 | PASS | 点击前一天切换为 `2026-12-13`，日期标签与统计同步更新 |
| A05 | 返回今天 | PASS | 点击「回今天」恢复 `2026-12-14` 及当日数据 |
| A06 | 切换不同健康目标 | PASS | 经 `#goalPrefsBtn` 切换目标改变总览优先级并完整保留用户已有记录；康复 2000 kcal 不误判减脂 |
| A07 | 无记录状态 | PASS | 空白档案显示「暂无记录」，不虚构体重/热量/训练数据 |
| A08 | 快捷记录 | PASS | 点击「记录体重」直接打开体重录入抽屉 |

### R-B：饮食记录
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| B01 | 手动添加食物 | PASS | 录入香煎三文鱼后餐次与营养汇总同步更新 |
| B02 | 搜索历史食物 | PASS | 搜索「三文鱼」选中候选并自动填充每 100g 参数 |
| B03 | 修改食物重量 | PASS | 修改重量至 200g，实际摄入预览实时重算为 400 kcal |
| B04 | kcal/kJ 切换 | PASS | 200 kcal ↔ 836.8 kJ ↔ 200.0 kcal 往返精确无重复换算 |
| B05 | 编辑食物记录 | PASS | 编辑保存后餐次列表条目总数不变，保留原 ID |
| B06 | 修改餐次 | PASS | 将三文鱼移至晚餐餐次并正常折叠展示 |
| B07 | 删除与撤销 | PASS | 删除后底部弹出撤销条，点击撤销恢复餐次及总摄入 |
| B08 | AI 文本识别 | PASS | 解析「星巴克大杯燕麦拿铁 和 糙米饭 160g」生成可编辑多候选 |
| B09 | AI 图片识别 | PASS | 演示照片识别展示状态进度、克数编辑与核实证据 |
| B10 | 食物联网核实 | PASS | 展示 `official-exact` 证据级别与来源列表 |
| B11 | 编辑已核实候选 | PASS | 修改已核实候选热量后立即失效为「已编辑 · 原核实已失效」 |
| B12 | 单项及批量保存 | PASS | 严格执行 `aiFoodSaveDecision`，跳过失效项并防重复保存 |
| B13 | AI 识别失败 | PASS | 网络失败保留输入文本，提供重试、备用模型重试与手动录入 |
| B14 | 未配置 AI | PASS | 展示配置指引（Profile）与直接切换手动录入路径 |
| B15 | 营养目标未设置 | PASS | 切换「无目标」隐藏目标进度百分比，仅展示真实摄入 |
| B16 | 历史同类食物合并 | PASS | 写入 `foodAliasGroups`，原始每日饮食记录总数保持不变 |
| B17 | 取消识别 | PASS | 识别中点击「取消识别」，等待超时窗后无迟到草稿或记录写入 |

### R-C：体重记录
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| C01 | 新增体重 | PASS | 保存体重后顶部读数、趋势图与账本同步刷新 |
| C02 | 补录历史体重 | PASS | 补录 `2026-12-06` 体重按日期正确归入历史列表并排序 |
| C03 | 切换 7/30/90 天、1 年、全部 | PASS | 趋势图点数与范围同步切换 |
| C04 | 切换粒度 | PASS | `1年` 范围下显示 `记录/周均/月均` 并正确聚合均值 |
| C05 | 点击图表数据点 | PASS | 点击曲线点更新右上角 Glass 读数浮层日期与数值 |
| C06 | 图表缩放 | PASS | 缩放/平移按钮正常缩放窗口，纵向页面滚动不受干扰 |
| C07 | 记录周期前后切换 | PASS | 周期账本 `< / >` 同步更新周期标题与记录列表 |
| C08 | 删除与撤销 | PASS | 展开旧月分组删除 `2026-12-06` 并通过 5 秒撤销条恢复 |
| C09 | 仅有一条记录 | PASS | `single-weight` 档案仅画单点并诚实提示「仅 1 条记录」 |
| C10 | 缺失身高或目标体重 | PASS | `unset` 档案显示「未设身高 · 不编造」，不生成虚假 BMI |
| C11 | 小米体重秤未启用 | PASS | 默认未启用，明确提示实验未启用且不伪装已连接 |
| C12 | 蓝牙读取失败 | PASS | 模拟读取失败提示明确错误并引导直接使用手动录入 |

### R-D：训练与康复历史
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| D01 | 切换训练类型 | PASS | 力量/全部等分类筛选正确刷新记录 |
| D02 | 查看力量训练详情 | PASS | 展示实际组数、次数、负重、RPE/RIR 与总容量 |
| D03 | 查看康复训练详情 | PASS | 展示侧别、目标/实际剂量、疼痛分值与 R8 处方版本 |
| D04 | 查看有氧训练详情 | PASS | 展示实际时长、距离与 MET 热量估算口径 |
| D05 | 补录运动 | PASS | 补录记录即时更新训练历史与本周统计 |
| D06 | 补录力量训练 | PASS | 关联 `actionId` 并刷新力量 PR 排行 |
| D07 | 查看单动作历史 | PASS | `act-rdl-rehab` 与 `act-rdl-strength` 按身份 ID 严格隔离 |
| D08 | 查看 PR 排行 | PASS | 仅统计力量动作（`reps ≤ 12`），排除康复动作 |
| D09 | 查看训练容量热力图 | PASS | 26 周热力图格点点击显示精确日期与分钟数 |
| D10 | 查看康复周记录 | PASS | 可在 `R8 / R7 / R6` 周次间切换 |
| D11 | 查看最新与历史处方 | PASS | 清楚区隔「最新有效 R8」与「历史处方 R7 只读快照」 |
| D12 | 查看观察中动作 | PASS | `侧卧抬腿` 标注「观察中动作不禁止训练」 |
| D13 | 查看明确停止动作 | PASS | `单脚跳` 标注硬阻断且无任何解除/绕过按钮 |
| D14 | 多目标共享训练 | PASS | 共享会话 `ses-1213-shared` 时长仅累计 1 次 |
| D15 | 删除历史记录 | PASS | 需弹出二次确认并支持 5 秒撤销恢复 |
| D16 | 查看未完整完成训练 | PASS | `2026-12-12` 提前收尾记录标注「部分完成 · 跳过1项」 |

### R-E：健康日历
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| E01 | 切换月份 | PASS | 上月/下月/今天/年月跳转准确更新月历 |
| E02 | 选择日期 | PASS | 选中 `2026-12-13` 展示完整单日档案 |
| E03 | 同一天多类记录 | PASS | 方形/圆形/菱形/描边方框分别标识训练/饮食/体重/康复 |
| E04 | 同一天多项训练 | PASS | `2026-12-13` 多项训练折叠显示 `共 2 次训练` 并可展开 |
| E05 | 选择无记录日期 | PASS | `2026-12-15` 提示「无记录不代表训练失败」 |
| E06 | 查看休息日 | PASS | `2026-12-04` 明确标注「休息日」，不记为未达标 |
| E07 | 进入单条详情并返回 | PASS | 跳饮食视图保留日期，浏览器后退恢复日历月份与选中日 |
| E08 | 编辑或删除当天记录 | PASS | 增删记录同步更新日历标记与单日档案 |
| E09 | 月末、跨年与闰年 | PASS | `2024-02` 为 29 天、`2026-02` 为 28 天、`2025-12` 跨年正确 |

### R-F：报告与 AI 分析
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| F01 | 查看周报 | PASS | 展示 `2026-W50` 统计周期与快照指标 |
| F02 | 查看月报 | PASS | 切换月报独立显示 `2026-12` 周期 |
| F03 | 选择历史周期 | PASS | 切换至其他周/月仅显示匹配周期内容 |
| F04 | 生成离线复盘 | PASS | 明确标记「离线规则生成」 |
| F05 | 模拟 AI 复盘 | PASS | 明确标记模拟来源与所选模型名称 |
| F06 | 重新生成报告 | PASS | 追加生成新版本而不覆盖既有版本 |
| F07 | 切换报告版本 | PASS | `上一版本 / 下一版本` 同步切换内容与历史指标快照 |
| F08 | 删除当前版本 | PASS | 删除单版本后保留同周期其余版本（如 `3/3` → `2/2`） |
| F09 | 打开历史归档 | PASS | 归档列表展示并可回看历史周报与月报 |
| F10 | 数据不足 | PASS | `2026-W48` 明确展示数据覆盖不足提示 |
| F11 | AI 生成失败 | PASS | 模拟失败保留已有版本完整并提供重试入口 |
| F12 | 进入 AI Coach 分析 | PASS | 打包周期、日期、指标与处方上下文移交 Coach 入口 |
| F13 | 报告提出训练调整 | PASS | 仅生成只读提案供 Plan Studio 审阅，不直接修改计划或处方 |
| F14 | 后续修改原始记录 | PASS | 修改 `2026-12-13` 燕麦克重（总条数不变）后 `2026-W50` 检出「原始健康记录已更新」且历史快照保持 `175 分钟` 不变 |

### R-G：主题、响应式与可访问性
| 编号 | 场景 | 结果 | 验证方式与摘要 |
|---|---|---|---|
| G01 | 六套预设主题 | PASS | Forest/Ocean/Sage/Graphite/Amber/Lavender 渲染协调 |
| G02 | 浅深色切换 | PASS | 12 组浅深色组合界面与图表变量同步适配 |
| G03 | 修改六个独立色源 | PASS | 通过外观编辑器修改 `paper` 色源实时更新全页令牌 |
| G04 | 修改玻璃透明度 | PASS | 拉至最大透明度后叠层文本与数据阅读依然清晰 |
| G05 | 修改模糊强度 | PASS | 拉至 40px 模糊强度浮层可读性保持稳定 |
| G06 | 自定义极端配色 | PASS | 实测自定义主题实时渲染对比度（正文 `4.76:1`、图表线 `9.09:1`）及 `checks.mjs` 极端压测全通过 |
| G07 | 320px 窄屏 | PASS | 6 个子视图均无横向溢出与关键按钮遮挡 |
| G08 | 360/390/419px | PASS | 手机布局、单排快捷按钮与 390×844 六大功能域首屏核心内容（`rect.top < 844`）全达标 |
| G09 | 640px | PASS | 平板过渡布局无溢出 |
| G10 | 1280px | PASS | 桌面端采用主趋势区 + 粘滞侧栏双栏布局 |
| G11 | 键盘操作 | PASS | `Tab` / `Enter` / `Escape` 行为正常 |
| G12 | 抽屉焦点管理 | PASS | 关闭抽屉后焦点精准恢复至原触发控件（实测 `#recordsFab` 与 `#goalPrefsBtn`） |
| G13 | reduced motion | PASS | `prefers-reduced-motion: reduce` 禁用过渡动画 |
| G14 | 浏览器返回 | PASS | 从日历向下滚动后深链跳饮食再 `page.goBack()`，恢复原月份、选中日与 `scrollY` 位置 |
| G15 | 手机软键盘 | **BLOCKED** | Headless Chromium 无法触发真实移动端 OS 软键盘弹出与视口收缩；已部分验证抽屉内滚动与 `inputMode="decimal"` 声明 |
| G16 | 图表非颜色识别 | PASS | 实虚线、异形节点、文字标签与图例完善 |
| G17 | 图表非手势操作 | PASS | 提供放大/缩小/左移/右移/重置与上一点/下一点按钮 |
| G18 | 页面滚动到底部 | PASS | 移动端底部预留安全间距，底栏不遮挡最后一条记录 |
| G19 | 模块间切换主题 | PASS | `ocean/dark` 在 Records ↔ Today ↔ Workout 间完全同步 |
| G20 | Today 与 Workout 回归 | PASS | Today 与 Workout 无布局回归与控制台错误 |

---

## 3. 浏览器渲染对比度实测结果（6 主题 × 浅深色）

阈值标准：正文文本 ≥ 4.50:1，图表线条 ≥ 3.00:1。

| 预设 | 模式 | 标题/底色 (`heroInkOnBase`) | 标题/次背景 (`heroInkOnSky`) | 图表标签/内衬 (`plotTitleOnInlay`) | 主折线/内衬 (`plotLineOnInlay`) | 选点玻璃浮层 (`readoutOnGlass`) | 正文/表面 (`surfCheck`) |
|---|---|---:|---:|---:|---:|---:|---:|
| Forest | 浅 | 8.41 | 7.72 | 7.76 | 10.09 | 12.58 | 12.62 |
| Ocean | 浅 | 9.76 | 8.62 | 6.73 | 8.75 | 13.09 | 13.21 |
| Sage | 浅 | 8.35 | 7.22 | 6.96 | 9.09 | 11.77 | 11.82 |
| Graphite | 浅 | 9.41 | 8.33 | 6.68 | 8.73 | 13.32 | 13.39 |
| Amber | 浅 | 9.20 | 8.19 | 6.25 | 8.15 | 11.99 | 12.09 |
| Lavender | 浅 | 8.83 | 7.74 | 6.66 | 8.69 | 12.00 | 12.09 |
| Forest | 深 | 12.30 | 12.19 | 5.05 | 7.21 | 12.66 | 12.78 |
| Ocean | 深 | 13.87 | 14.18 | 5.88 | 7.65 | 12.44 | 12.54 |
| Sage | 深 | 12.42 | 12.48 | 5.53 | 7.90 | 11.74 | 11.80 |
| Graphite | 深 | 14.37 | 14.58 | 6.14 | 8.64 | 12.66 | 12.71 |
| Amber | 深 | 11.93 | 11.89 | 5.77 | 7.96 | 12.32 | 12.39 |
| Lavender | 深 | 12.43 | 12.55 | 5.84 | 7.87 | 12.21 | 12.29 |

---

## 4. 浏览器验证截图索引

- 总览：[手机浅色](views/records-overview-light.png) · [手机深色](views/records-overview-dark.png) · [桌面浅色](views/records-overview-desktop.png) · [桌面深色](views/records-overview-desktop-dark.png)
- 饮食：[浅色](views/records-diet-light.png) · [深色](views/records-diet-dark.png) · [手动录入](views/records-diet-manual.png) · [AI 文本识别](views/records-diet-ai-text.png) · [图片识别与核实](views/records-diet-ai-vision-verify.png) · [异常状态与重试](views/records-diet-error-states.png)
- 体重：[浅色](views/records-weight-light.png) · [深色](views/records-weight-dark.png) · [体重录入与蓝牙秤](views/records-weight-add.png)
- 训练与康复：[浅色](views/records-training-light.png) · [深色](views/records-training-dark.png) · [训练详情](views/records-training-detail.png) · [康复周记录](views/records-rehab-weekly.png)
- 日历与报告：[日历浅色](views/records-calendar-light.png) · [日历深色](views/records-calendar-dark.png) · [报告浅色](views/records-reports-light.png) · [报告深色](views/records-reports-dark.png) · [报告归档](views/records-reports-archive.png)
- 六套主题对比矩阵：[浅色矩阵](views/records-themes-light.png) · [深色矩阵](views/records-themes-dark.png)
