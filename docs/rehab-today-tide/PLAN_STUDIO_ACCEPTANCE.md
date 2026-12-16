# Rehab Tide — Phase 05 Plan Studio 验收报告（PLAN_STUDIO_ACCEPTANCE.md）

## 1. 验收结论与汇总指标

- **验证脚本**：[verify-plan-studio.mjs](verify-plan-studio.mjs)（真实 Chromium 无头浏览器 + 本地静态服务器端到端执行，含 Phase 05.1 15 项 + Phase 05.2 14 项阻断/边界/事务与实时处方门禁用例）
- **Plan Studio 验收汇总**（共 **83** 项）：
  - **PASS**：**81** 项（覆盖任务书 `A01–I05` 共 52 项 + Phase 05.1 `P51-01–P51-15` 共 15 项 + Phase 05.2 `P52-01–P52-14` 共 14 项）
  - **FAIL**：**0** 项
  - **BLOCKED**：**1** 项（`I06-KBD`：桌面无头 Chromium 无法调起真机移动端系统软键盘，需真机目视/手工补测）
  - **NOT RUN**：**0** 项
  - **DEFERRED**：**1** 项（`PROD-01`：生产 `goal-plan.js` / IndexedDB / DoseV2 运行时正式接线按工程边界保留至 Sol 生产集成阶段）
- **控制台与运行时错误**：`consoleErrors = 0`，`pageErrors = 0`。

### 相关回归与共享基础设施验证
| 检查项 | 实测输出摘要 |
|---|---|
| `node docs/rehab-today-tide/verify-plan-studio.mjs` | **83 total: 81 PASS, 1 BLOCKED (`I06-KBD`), 1 DEFERRED (`PROD-01`), 0 FAIL**（0 console/page errors） |
| `node docs/rehab-today-tide/verify-profile.mjs` | **187 total: 172 PASS, 14 DEFERRED, 1 BLOCKED (`J18`), 0 FAIL**（0 console/page errors） |
| `node docs/rehab-today-tide/verify-coach.mjs` | **83 PASS, 2 BLOCKED (`G06`, `P31-I`), 0 FAIL**（0 console/page errors） |
| `node docs/rehab-today-tide/verify-records.mjs` | **96 scenarios: 95 PASS, 1 BLOCKED (`G15`), 0 FAIL**（0 console/page errors） |
| `node docs/rehab-today-tide/checks.mjs` | **exit code 0（17 组调色板与 Token 对比度检查全部 PASS）** |

> [!NOTE]
> 以上全部为原型静态环境真实浏览器或 Node 脚本实测结果；未虚构任何未经执行的测试，未调用真实 AI 接口或写入生产数据库。

---

## 2. 重点验收场景明细（A01–I05 + 工程边界项）

### A 组：Phase 05.00 跨页配置持久性与快照隔离（4 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `A01` | Profile 修改康复单次预算为 `38` 分钟 → 跳转 Coach 与 Plan Studio → 返回 Profile | **PASS** | `before: 30` → Coach 读取 `38` → Plan Studio 读取 `38` → 返回 `#pfGoalMin_goal-rehab` 仍为 `38`（未重置回默认 `30`） |
| `A02` | Profile 录入并确认新处方后刷新重入 | **PASS** | `before: 'R8'` → `after: 'R9'` 持久保留 |
| `A03` | Profile 更新导致旧快照过期冲突检测 | **PASS** | 顶部弹出 `#psProfileStaleStrip`，旧版本待审建议标为 `expired`，不静默应用 |
| `A04` | 在外部修改快照嵌套对象 | **PASS** | 修改返回快照的 `sessionMinutes = 777` 与 `status = 'stopped'` 后，再次读取 `demoConfigStore` / `planStudioHandoff` 原值不受影响 |

### B 组：体型目标自由周期与独立训练周期（10 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `B01` | 选择 `1 周` 体型目标快捷项 | **PASS** | `#pfBodyCycleDays = 7`，预览方案 `estDays = 7`、`estWeeks = 1`，未强制变为 2 周 |
| `B02` | 输入不足一周的 `5 天` 目标周期 | **PASS** | `#pfBodyCycleDays = 5`，`#pfBodyCycleEval` 明确显示 `5 天`，未自动改写为 7 天 |
| `B03` | 自定义 `3 周`（21 天）vs `6 周`（42 天）生成方案 | **PASS** | `requestParams.requestedDays` 分别为 `21` 与 `42`，且 `options[0].dailyCal` 随之真实改变（见 [ps-01-body-goal-cycle.png](views/ps-01-body-goal-cycle.png)） |
| `B04` | 小幅减重目标（`69.9 kg -> 69.2 kg`） | **PASS** | AI 推荐候选中允许产生 `estDays < 14` 的合理短周期方案 |
| `B05` | 激进 `7 天` 减重至 `66.5 kg`（不可行周期） | **PASS** | 允许用户输入，明确输出冲突/激进原因并提供替代周期操作 `#pfBodyAltBtn_0` |
| `B06` | 修改目标日期至未来 `35 天` | **PASS** | `#pfBodyCycleDays` 自动同步为 `35`、`#pfBodyCycleWeeks` 同步为 `5` 且重算所需每周变化 |
| `B07` | 清空目标体重（数据缺失） | **PASS** | 明确提示缺失，不虚构变化速度或热量/营养处方 |
| `B08` | 修改减脂目标周期 | **PASS** | 变更前后 `state.health.trainingGoals`（康复/力量/有氧）完全不变 |
| `B09` | 生成自定义方案预览后点击关闭不确认 | **PASS** | 现有已确认 `dietGoal` 前后序列化完全一致，未被预览覆盖 |
| `B10` | Plan Studio 设置自定义 `4 周` 训练覆盖周期 | **PASS** | `planDays = 28`，同时快照中体型周期仍为 `bodyDays = 35`，二者独立（见 [ps-02-plan-period.png](views/ps-02-plan-period.png)） |

### C 组：多目标独立预算与可用时间冲突（3 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `C01` | 独立将康复预算改为 `35` 分钟 | **PASS** | 康复 `35`，力量保持 `45`、有氧保持 `30`（见 [ps-03-multi-goal.png](views/ps-03-multi-goal.png)） |
| `C02` | 暂停有氧目标 | **PASS** | `paused = true` 且原 `sessionMinutes = 30` 保留，历史关联不变 |
| `C03` | 周可用时间调为 `180` 分钟低于多目标净需求 | **PASS** | `#psAvailabilityCard` 显示明确差额/冲突与解决选项，力量预算仍保持 `45` 未被静默削减（见 [ps-05-budget-conflict.png](views/ps-05-budget-conflict.png)） |

### D 组：处方状态保护与模式感知剂量（7 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `D01` | 输入「坐姿末端伸膝明确停做」并切换完整替换 | **PASS** | 任意动作进入 `stopped`（`0 组`）；完整替换模式强制保留既有停做动作 `act-single-hop` (`stopped`) |
| `D02` | 确认新版有效康复师处方 `R9` 恢复原停做动作 | **PASS** | `act-single-hop` 状态升为 `progressed` 并进入 `R9` |
| `D03` | `watch` 观察中动作尝试加量至 `4 组` | **PASS** | 拦截加量，原处方 `dose.sets = 2` 保持不变 |
| `D04` | `reps` 模式 `sets=3, reps=null` vs `hold` 模式 `sets=3, work=30` | **PASS** | `partialReps.complete === false`、`validHold.complete === true`；缺参 `act-step-up` 与停做 `act-single-hop` 均不进入可执行清单（见 [ps-10-missing-dose.png](views/ps-10-missing-dose.png)） |
| `D05` | AI 建议尝试覆盖处方剂量（`chg-init-3`） | **PASS** | `reviewStatus === 'blocked'`，原 `tsk-d3-leg.dose.sets = 3` 未变（见 [ps-11-rx-protection.png](views/ps-11-rx-protection.png)） |
| `D06` | 局部更新处方为 `R9` | **PASS** | 未提及的 `act-bridge-brick` 与 `act-step-up` 完整保留 |
| `D07` | 旧处方下保存 `1 组` 单次调整后更新处方至 `R9` | **PASS** | `sessionAdjustments['act-side-abduction'].needsRecheck === true`，正式剂量仍为 `2` 组 |

### E 组：共享动作去重、估算诚实性与频次口径（7 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `E01` | 两目标共享同一动作执行实例 | **PASS** | 当日 `totalContributionMin > actualPlannedMin`，`sharedSavedMin > 0`（见 [ps-09-shared-time.png](views/ps-09-shared-time.png)） |
| `E02` | 三个目标共享同一次执行（`act-rdl-rehab`） | **PASS** | `shared3Count === 3`，`savedMinSec === 2 * singleMinSec`（严格 `(n - 1) × T`） |
| `E03` | 同名不同身份动作（`单腿硬拉`：`act-rdl-rehab` vs `act-rdl-strength`） | **PASS** | 当日两个 `actionId` 分别保留，未按名称误合并 |
| `E04` | 不同日期同一动作（`act-bridge-brick`） | **PASS** | 跨日分别计入实算时长，保留 `2` 个独立任务实例 |
| `E05` | `manual-reps`（高脚杯深蹲）与周内存在未知剂量任务 | **PASS** | `squatDur.isRange === true` 输出区间估算；周统计 `exactKnown === false` 明确带出待确认项 |
| `E06` | 同日两个独立训练会话 | **PASS** | 统计 `totalSessionsCount === 2`、`trainingDaysCount === 1` |
| `E07` | 已完成与剩余训练分开统计 | **PASS** | 当日 `completedMin > 0` 与 `remainingMin > 0` 明确分离 |

### F 组：日程编辑、休息日、移动、锁定与覆盖隔离（4 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `F01` | 将已有任务的日期设为休息日并选择保留任务 | **PASS** | 任务数 `afterCount === beforeCount`，未隐藏或丢失已有任务 |
| `F02` | 单项移动 `tsk-d1-row` 至次日 `d2` | **PASS** | `tsk-d1-row.date === d2`，同日另一项 `tsk-d1-rdl-strength.date` 保持为 `d1` |
| `F03` | 锁定/解锁任务 | **PASS** | 锁定状态切换为 `true` 并阻止 AI 自动变更 |
| `F04` | 在 Plan Studio 将本次力量预算临时调为 `35` 分钟 | **PASS** | 工作台生效预算为 `35`，Profile 长期存储仍为 `45` |

### G 组：Plan Brief、自然语言范围调整、长期规则与本地备用（4 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `G01` | 查看 AI 生成前 Plan Brief | **PASS** | 同步展示目标「右膝康复强化」、有效处方 `R8`、停做「单脚落地跳」、缺参项、器材与长期规则（见 [ps-04-plan-brief.png](views/ps-04-plan-brief.png)） |
| `G02` | 输入「明天力量训练缩短到 20 分钟」 | **PASS** | 生成变更 `scope === 'single_day'` 且 `date === tomorrow`，未波及他日（见 [ps-12-nl-adjust.png](views/ps-12-nl-adjust.png)） |
| `G03` | 识别并确认保存长期规则 | **PASS** | 写入共享 `longTermRules` 列表并在规则区持久显示（见 [ps-13-long-term-rules.png](views/ps-13-long-term-rules.png)） |
| `G04` | 触发 AI 失败切换本地备用调整 | **PASS** | `sourceKind === 'local_fallback'` 且 `touchesPrescription === false`，遵守锁定/休息日/规则 |

### H 组：审阅隔离、原子应用冲突与安全差异撤销（8 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `H01` | 部分接受单条建议 `chg-init-1` | **PASS** | `chg-init-1.reviewStatus === 'accepted'`，其余建议保持原状（见 [ps-14-review-diff.png](views/ps-14-review-diff.png)） |
| `H02` | 仅接受建议但未点击应用 | **PASS** | 计划版本未变、`tsk-d1-row.dose.rest` 仍为 `60` |
| `H03` | 批量接受低风险建议 | **PASS** | 受处方保护的 `chg-init-3` 保持 `blocked`，未绕过保护 |
| `H04` | 计划版本推进导致旧批次过期冲突 | **PASS** | 应用被拒绝，`chg-init-1` 自动标为 `expired` |
| `H05` | 批次含失败项或版本冲突时执行原子事务回滚 | **PASS** | 弹出冲突详情（见 [ps-15-apply-conflict.png](views/ps-15-apply-conflict.png)），计划版本不变，`tsk-d1-row.dose.rest` 保持 `60`（零部分应用） |
| `H06` | 重新核对有效建议并提交应用 | **PASS** | `tsk-d1-row.dose.rest` 更新为 `45`，生成 `appliedBatches.length === 1` |
| `H07` | 应用并完成深蹲训练后执行安全撤销 | **PASS** | `tsk-d0-squat.status` 保持 `'done'`，训练历史不丢失（见 [ps-16-safe-undo.png](views/ps-16-safe-undo.png)） |
| `H08` | 应用并手动修改 `tsk-d1-row.dose.reps = 15` 后执行撤销 | **PASS** | 后续手动修改的 `reps = 15` 完整保留，未被 Diff 覆盖 |

### I 组与工程边界：主题、响应式、键盘焦点与跨模块回归（5 PASS / 1 BLOCKED / 1 DEFERRED）
| 编号 | 场景 | 状态 | 实测结论 |
|---|---|---|---|
| `I01` | 6 套预设主题 × 浅/深色渲染与 WCAG 对比度 | **PASS** | 最小对比度实测 `ink/surface = 11.80:1`、`dim/inlay = 5.05:1`（全部 `>= 4.5:1`，见 [ps-18-themes-light.png](views/ps-18-themes-light.png) 与 [ps-18-themes-dark.png](views/ps-18-themes-dark.png)） |
| `I02` | 自定义命名主题共用引擎不覆盖预设 | **PASS** | 共享 `window.TideStyle` 引擎与预设隔离 |
| `I03` | 6 种视口宽度（`320 / 360 / 390 / 419 / 640 / 1280px`） | **PASS** | 全部零水平溢出，无关键操作遮挡（桌面布局见 [ps-17-desktop.png](views/ps-17-desktop.png)） |
| `I04` | 键盘 `Tab`、`Escape` 关抽屉、焦点恢复与活动训练浮条 | **PASS** | 抽屉可由 `Escape` 关闭且焦点正常落回有效控件；活动训练浮条正常显示与避让 |
| `I05` | 五个既有模块（Today/Workout/Records/Coach/Profile）回归加载 | **PASS** | 全模块零溢出、零控制台/页面错误 |
| `I06-KBD` | 移动端系统虚拟软键盘弹出视口避让 | **BLOCKED** | 桌面无头 Chromium 无法唤起真机 OS 虚拟软键盘，需真机测试补齐 |
| `PROD-01` | 生产 `goal-plan.js` / IndexedDB / DoseV2 运行时正式接线 | **DEFERRED** | 按设计任务书第 24 条工程边界留交 Sol 生产集成阶段执行 |

### Phase 05.1 阻断与边界反例复验（15 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `P51-01` | `R8` 下保存旧方案 → Profile 确认停做臀桥生成 `R9` → 同步后分别尝试载入旧方案、切换备选计划与手动添加 | **PASS** | 载入旧方案后 `act-bridge-brick` 不入可执行清单；切换至 `plan-recovery-lite` 顶部同步显示 `R9`、臀桥 `rxStatus === 'stopped'`、`sets === 0`；手动添加窗口拦截不关闭 |
| `P51-02` | `R8` 初始化后在 Profile 完整替换为仅含 `坐姿末端伸膝` 的 `R9` → 同步并重新生成简报日程 | **PASS** | 同步后与重新生成后均不含被移除的 `act-bridge-brick` 与 `act-side-abduction`，同时保留既有停做禁忌 `act-single-hop` |
| `P51-03` | Profile 录入「坐姿末端伸膝继续原剂量；坐姿末端伸膝明确停做」 | **PASS** | 拦截为 `needs_review` 冲突，未确认前 `#pfRxConfirmDraftBtn` 禁用；点击 `#pfRxResolveStop_act-leg-ext` 确认后 `R9` 最终态为 `stopped` |
| `P51-04` | 主计划中接受单车移动建议后切换备选计划并点击应用 | **PASS** | 弹出跨计划冲突提示（`不可跨计划应用`），备选计划版本与单车日期零改动 |
| `P51-05` | 连续应用 Batch A（划船组休 `60s -> 45s`）与 Batch B（划船组数 `3 -> 2`），再撤销 Batch A | **PASS** | 应用后 `{ sets: 2, rest: 45 }`；精确字段级撤销 A 后变为 `{ sets: 2, rest: 60 }`，完整保留 Batch B 的组数改动 |
| `P51-06` | 编辑调整建议输入 `-2` 组及直接调用事务应用无效剂量 | **PASS** | 编辑器校验拦截弹窗不关闭；`applyAcceptedChanges` 返回 `applied === false`、`code === 'invalid_dose'`，计划版本不变 |
| `P51-07` | Records 跨页提案队列入队未绑定具体任务的建议，检查直接应用与绑定后应用 | **PASS** | 入队时 `op === 'unbound_proposal'`，无直接接受按钮、`validateBatchForApply` 拦截；绑定具体任务并设参数后应用，生成 `diffs.length >= 1` 并升版 |
| `P51-08` | 在简报视图设定自定义 `4 周` 周期并生成日程 | **PASS** | 生成任务实际覆盖至第 4 周末尾 `maxTaskDate === period.endDate` |
| `P51-09` | Profile 暂停有氧目标后在 Plan Studio 重新生成计划 | **PASS** | 生成 `0` 个单车/有氧任务，且 `0` 项错误归属到康复目标 |
| `P51-10` | 在有休息日设置下重新生成计划 | **PASS** | 所有标为 `isRest === true` 的日期排程任务数为 `0` |
| `P51-11` | 确认保存保护 `弹力带坐姿划船` 长期规则后使用「本地备用调整」缩减明日力量 | **PASS** | 备选规则严格跳过 `act-band-row`，未生成对其减组/改休息的建议 |
| `P51-12` | 输入否定句「本周不要增加有氧」 | **PASS** | 未建议新增 `act-zone2-bike`，转为待确认范围约束候选项 |
| `P51-13` | 输入中文数字「我的减脂目标改为两周内完成」 | **PASS** | 正确识别 `14 天` 体型目标周期并弹出提示，未误改高脚杯深蹲或训练日程 |
| `P51-14` | 从已同步 `R9` 的 Plan Studio 点击进入 Workout | **PASS** | `workout.html?from=plan-studio` 顶部显示 `R9`，清单包含当日可执行动作且排除停做的 `骨盆内收夹砖臀桥` 与 `单脚落地跳`（见 [ps-19-workout-handoff-r9.png](views/ps-19-workout-handoff-r9.png)） |
| `P51-15` | `390px` 下二级导航五 Tab 首屏完整可见与主界面去工程化术语检查 | **PASS** | `#psTab_week..#psTab_review` 全部在 `[0, 390]` 可见且无横向裁剪，周日历位于首屏高区（`top < 480px`）；五视图主内容零 `DoseV2 / 执行门禁 / 原子应用 / ChangeSet / 安全差异撤销` 工程术语 |

### Phase 05.2 最终收尾强契约复验（14 PASS）
| 编号 | 场景 | 状态 | 关键前后数据断言 |
|---|---|---|---|
| `P52-01` | 双标签页：`R8` 下进入 Workout 准备页后，另一页签确认停做臀桥生成 `R9`，返回点「开始训练」 | **PASS** | `startSession` 实时校验 `#wkRxGuardSheet` 拦截，`liveOverlay.hidden === true` 禁止开练；点击 `#wkSyncLatestRxBtn` 同步 `R9` 后移除停做臀桥 |
| `P52-02` | Profile 将臀桥缩为 `1 组 10 秒`（`R9`），Plan Studio 未主动同步直接点前往训练 vs 同步后进入并启动执行 | **PASS** | 未同步时留在 `plan-studio.html` 并弹出 `#psStaleLaunchSheet`（明确提示臀桥剂量已调整）；点 `#psSyncAndRecheckLaunchBtn` 同步后再进入 Workout，渲染 `R9` 与 `1 组` `10 秒`，且点击「开始训练」后 `#liveClockReadout` 真实按 `00:10`（`00:10`/`00:09`）倒计时 |
| `P52-03` | Profile 完整替换为仅含 `坐姿末端伸膝` 的 `R9` 后，旧计划未同步点前往训练 | **PASS** | `#psStaleLaunchSheet` 明确拦截并提示已在完整替换处方 `R9` 中移出，禁止按旧处方启动 |
| `P52-04` | 先锁定臀桥 `tsk-d0-bridge`，再在 Profile 录入「骨盆内收夹砖臀桥剂量待确认」生成 `R9` 并同步 | **PASS** | 用户锁定 `locked === true` 保留，同时新版处方待确认优先级覆写旧剂量：`sets === null`、`work === null`、`doseSource === 'pending'`、`isTaskExecutable === false` 并隔离进 `#psDayPendingCard` |
| `P52-05` | 简报点击「从已有计划延续生成下一阶段」后生成日程 | **PASS** | 未来日期 `futureDoneCount === 0`（零虚构未来已完成任务与 `doneAt`） |
| `P52-06` | 延续与重新生成跨周期、跨日期全部任务实例 | **PASS** | `uniqueCount === tasks.length`（全部生成与既有任务 ID 100% 全局唯一） |
| `P52-07` | 同一批次对 `tsk-d1-row` 同时应用不同字段建议（`chg-init-1` 改 `rest=45` + NL 改 `sets=2`） | **PASS** | 预基线差异合并后 `{ sets: 2, rest: 45 }`，两个字段均真实生效 |
| `P52-08` | 同一批次两条已接受建议同时修改 `tsk-d1-row` 同一字段 `rest`（`35` vs `25`） | **PASS** | `validateBatchForApply` 返回 `applied === false`、`code === 'batch_field_conflict'`，计划版本与原 `rest` 保持不变 |
| `P52-09` | 主计划应用并记录批次后切至备选计划点击主计划撤销，再切回主计划撤销 | **PASS** | 备选计划上弹出 `#psCrossPlanUndoRejectSheet` 拒绝执行，原批次 `undone === false` 保留撤销资格；切回主计划后成功撤销并将 `rest` 恢复为 `60` |
| `P52-10` | 锁定 `tsk-d0-squat` 后从简报重新生成，并在锁定日期设为不可用休息日时重排 | **PASS** | 无冲突时自动保留 `locked === true`；遇休息日冲突时弹出 `#psRegenLockConflictSheet` 让用户显式选择保留或释放锁定，绝不静默丢失 |
| `P52-11` | `timed-set` / `repeated-hold` 由 `30s -> 10s` 同步后校验真实倒计时，及徽标已显示 `R9` 但条目录入仍停留在 `30s` 的二次防伪拦截 | **PASS** | `timed-set` 与 `repeated-hold` 点击 `#wkSyncLatestRxBtn` 同步 `R9` 后 `#liveClockReadout` 真实进入 `00:10`（非旧 `00:30`），且当徽标已为 `R9` 但剂量字段仍滞留 `30s` 时二次点击开练仍触发 `#wkRxGuardSheet` 拦截 |
| `P52-12` | 进行中有氧会话最小化后从列表触发新训练弹出「已有进行中的训练」确认框，随后另一页签将臀桥设为停做再点「放弃当前并开始新训练」 | **PASS** | 最终确认前先重读最新有效处方并触发 `#wkRxGuardSheet` 拦截（`#liveOverlay.hidden === true`），`.tideSessionBar`（`低冲击有氧训练`）完整保留；关闭弹窗点击「回到执行」正常恢复原有氧计时 |
| `P52-13` | 退场动画时序竞争：点击「放弃当前并开始新训练」后、Web Animation 退场动画暂停期间，另一页签确认停做臀桥生成 `R9`，再释放动画 | **PASS** | 退场中（`leaving === true, playState === 'paused'`）不提前清理 `S.session` / `.tideSessionBar`；释放动画后弹窗关闭、触发 `#wkRxGuardSheet` 拦截（`#liveOverlay.hidden === true`），原 `.tideSessionBar` 保留且点「回到执行」恢复原有氧动作与累计用时（`>= 30s` 不归零） |
| `P52-14` | 正向对照：点击「放弃当前并开始新训练」后、退场动画期间处方未变，校验重复点击禁用与单一启动 | **PASS** | 禁用按钮防重入，`#wkRxGuardSheet` 未弹出；释放动画后 `data-live='1'` 与启动提示均严格仅触发 `1` 次，启动目标新训练（`骨盆内收夹砖臀桥 · 第 1 / 3 组 · 00:30`）且旧训练条正确隐藏 |

---

## 3. 真实浏览器截图清单（`docs/rehab-today-tide/views/`）

1. 自定义体型目标周期：[ps-01-body-goal-cycle.png](views/ps-01-body-goal-cycle.png)
2. 自定义训练计划周数：[ps-02-plan-period.png](views/ps-02-plan-period.png)
3. 多目标独立预算设置：[ps-03-multi-goal.png](views/ps-03-multi-goal.png)
4. AI 生成前 Plan Brief：[ps-04-plan-brief.png](views/ps-04-plan-brief.png)
5. 可用时间预算冲突：[ps-05-budget-conflict.png](views/ps-05-budget-conflict.png)
6. 多周日程总览：[ps-06-multi-week.png](views/ps-06-multi-week.png)
7. 周计划主视图（移动端首屏日历优先）：[ps-07-week-plan.png](views/ps-07-week-plan.png)
8. 单日训练执行顺序：[ps-08-day-training.png](views/ps-08-day-training.png)
9. 共享动作与去重时间统计：[ps-09-shared-time.png](views/ps-09-shared-time.png)
10. 剂量缺失待确认隔离状态：[ps-10-missing-dose.png](views/ps-10-missing-dose.png)
11. 康复处方保护拦截：[ps-11-rx-protection.png](views/ps-11-rx-protection.png)
12. 自然语言局部范围调整：[ps-12-nl-adjust.png](views/ps-12-nl-adjust.png)
13. 长期规则管理：[ps-13-long-term-rules.png](views/ps-13-long-term-rules.png)
14. 计划调整建议逐项审阅 Diff：[ps-14-review-diff.png](views/ps-14-review-diff.png)
15. 应用冲突与原子回滚拦截：[ps-15-apply-conflict.png](views/ps-15-apply-conflict.png)
16. 安全差异撤销与保护报告：[ps-16-safe-undo.png](views/ps-16-safe-undo.png)
17. 1280px 桌面三栏/侧栏工作台布局：[ps-17-desktop.png](views/ps-17-desktop.png)
18. 六套主题浅色矩阵：[ps-18-themes-light.png](views/ps-18-themes-light.png)
19. 六套主题深色矩阵：[ps-18-themes-dark.png](views/ps-18-themes-dark.png)
20. Plan Studio R9 → Workout 真实当日任务移交：[ps-19-workout-handoff-r9.png](views/ps-19-workout-handoff-r9.png)

---

## 4. 已知问题与原型边界说明

1. **真机虚拟软键盘遮挡（`I06-KBD`）**：自动化环境使用桌面端无头 Chromium，无法测试 iOS/Android 输入法弹起时抽屉输入框滚动居中行为，需设计冻结评审时配合真机检查。
2. **自然语言本地解析能力边界**：原型内 `profile-prescriptions.js` 与 `plan-studio-engine.js` 不充当临床/通用语义 NLU 引擎；复杂或歧义自然语言指令按要求先转入 `needs_review` 或向用户展示范围反问，真实模型推断留待生产 AI 链路接入。
3. **无真实存储与模型请求（`PROD-01`）**：原型数据存储在独立命名空间 `localStorage` / `sessionStorage`，不触碰生产 IndexedDB、WebDAV/S3 凭据与真实 LLM 接口；正式上线需由 Sol 按 [PLAN_STUDIO_DESIGN.md](PLAN_STUDIO_DESIGN.md) 第 5–6 节清单完成生产接线与旧版方案迁移。
