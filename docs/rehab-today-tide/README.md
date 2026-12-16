# Rehab V3.x · 今日

直接用浏览器打开 [index.html](index.html)（今日）、[workout.html](workout.html)（训练）、[records.html](records.html)（记录）、[coach.html](coach.html)（AI 教练）、[profile.html](profile.html)（我的）或 [plan-studio.html](plan-studio.html)（Plan Studio 训练计划工作台），无需安装依赖、启动服务器或构建。查看 [Gemini V3.1 对照](compare.html) 或 [六场景实时调色](review.html)；Phase 02 Records 详细设计与实测报告见 [RECORDS_DESIGN.md](RECORDS_DESIGN.md) 与 [RECORDS_ACCEPTANCE.md](RECORDS_ACCEPTANCE.md)；Phase 03 AI Coach 详细设计与实测报告见 [COACH_DESIGN.md](COACH_DESIGN.md) 与 [COACH_ACCEPTANCE.md](COACH_ACCEPTANCE.md)；Phase 04 Profile 详细设计与实测报告见 [PROFILE_DESIGN.md](PROFILE_DESIGN.md) 与 [PROFILE_ACCEPTANCE.md](PROFILE_ACCEPTANCE.md)；Phase 05 Plan Studio 详细设计与实测报告见 [PLAN_STUDIO_DESIGN.md](PLAN_STUDIO_DESIGN.md) 与 [PLAN_STUDIO_ACCEPTANCE.md](PLAN_STUDIO_ACCEPTANCE.md)。

## 调整整套颜色

点今日首页右上角的调色盘，或打开「我的 → 主题与材质」。默认是 Sage，明暗跟随系统。色带从左至右是**底色、表面、内衬、文字、主色、辅色**。每种预设分别设计日间和夜间两套色组。

1. 选一套预设，点下方任一色块单独改色。试着只改内衬，观察动作图标底、快捷抽屉与导航选中层，主按钮会保留原本的主色。
2. 「自动配色」接受主色或十六进制输入，重新生成该预设的日间与夜间色板，会替代这一套的手动覆盖。建议先自动配色，再逐色微调。经典主色在滑杆下方。
3. 调节透明度、模糊和浓度。点「预览首页」可收起面板，滚动看主界面，再切换明暗或继续编辑。点击「取消」撤销本次编辑，「恢复预设默认值」只重置当前预设。
4. 「保存主题」会保留各预设的独立配置。主题偏好使用单独的 `rehab.tide.v3x.appearance` 存储键；禁用本地存储时仅在本页生效。六场景预览通过页面消息同步颜色，不读取生产数据。

[完整 Token、明暗映射和算法](TOKENS.md) · [对比度数值记录](CONTRAST.md) · [浅色编辑器](views/design.png) · [深色编辑器](views/design-dark.png) · [收起后滚动预览](views/inspect-scroll.png)

## 首页交互与边界

- 问候语下方先展示概览；它与问候、训练操作共用潮汐背景，不再套独立卡片。演示档案默认[有减脂目标](views/home419.png)，「今日状态」排在首位并选中；[无减脂目标](index.html?goal=none)时优先展示[今日恢复](views/recovery.png)。可在「我的 → 减脂目标」切换；选择通过当前页面地址保留，不更改真实档案。手动切换概览后，记饮食、更新体感或完成训练会保留当前视角。
- 手机底栏右侧、宽屏右下角的[悬浮「＋」](views/quick419.png)打开「记饮食、记体重、记运动、问 AI」四个入口。滚动时位置固定，抽屉或主题预览打开时收起。
- 点击计划标题切换计划、创建本地计划或预览 AI 调整。点进度或「查看全部」打开动作清单。训练可以开始、继续、完成或结束且不记录。完成后观察剩余时长、下一项、趋势和时间线。
- 通过状态胶囊填写[不适反馈](views/feedback.png)。点日期或近期计划可打开 [Plan Studio 周计划样本](views/preview-plan.png)。
- [主导航](views/nav.png)提供本页快捷操作和原应用入口。「在原应用打开」通过仓库根目录的 `index.html` 跳转；若单独复制原型目录，这些外部入口需要原仓库路径。首页与调色预览自身可独立运行。
- 本次只设计今日首页。训练、记录、AI 教练、我的、Plan Studio 均为检验主题的交互样本，各自使用独立演示数据。训练、饮食、疼痛等记录只保存在当前页面，刷新会重置；AI 为本地模拟。

## 视觉审查

[Gemini V3.1 来源](../rehab-v3/rehab_v3_full_app_prototype.html) 和本原型采用各自的演示内容。对照页按相同视口并排展示两者的浏览器截图：手机 390 × 780（浅色、深色），宽屏 1280 × 780（浅色）。另有 [宽屏深色原图](views/tide-desktop-dark.png)。

Gemini V3.1 的首屏以体感选择和计划清单为主。潮汐把体感收进问候行，用小进度环和并列指标展示目标或恢复，再由一条细分隔线过渡到训练标题与主按钮。宽屏将概览横排为一行；手机保留完整指标，不占用一整张独立卡片。点击训练进度可查看全部动作，快捷记录始终跟随视口。

在批注所用的 419 × 685 视口下，概览底边约在 259 px，训练标题从 276 px 开始（比旧版上移约 61 px），主操作底边约在 411 px，导航从 605 px 开始。首屏能完整看到前两项动作。[浅色首屏](views/home419.png) · [深色首屏](views/night419.png) · [滚动后](views/scroll419.png) · [快捷记录抽屉](views/quick419.png)

| 轮次 | 截图发现与改动 |
|---|---|
| 首屏与构图 | 将当前计划、剩余时间和开始按钮放在首屏，体感收进可展开的胶囊。调整窄屏波峰，避开标题和主要操作；宽屏用顶部导航。 |
| 材质与滚动 | 滚动时有下层字迹穿过导航；分别调整固定栏、导航、抽屉的合成不透明度和模糊。打开导航时隐藏上一次操作的提示。 |
| 多色与可读性 | 将画布、纸面、内衬、墨色及主辅操作拆为六个色源。补上低浓度下的图表数字与类别形状，校准深色渐变中间段，平滑接近灰色时的配色变化。 |
| 调色体验 | 手机抽屉盖住大部分首页，增加收起预览、继续编辑和独立保存。复核 320 px 窄屏及页面间草稿传递、重置、取消与重载。 |
| 概览与快捷记录 | 将概览整体移至训练前，按减脂目标排序。删除原来的快捷横排与顶栏加号，在悬浮导航背后渐进模糊。 |
| 置顶概览融合 | 取消概览底板、描边和阴影，将切换器改为文字和选中下划线。缩小进度环，但保留至少 44 px 高的切换按钮。 |

## 历史配色截图索引

这里保留的是配色验证阶段的截图，仍显示旧版概览卡片；最新版首屏以上方实拍和[可直接打开的本地原型](index.html)为准。

[六套浅色首页](views/themes-light.png) · [六套深色首页](views/themes-dark.png)

| 预设 | 配色关系（浅色） | 今日、训练执行、记录图表、AI 教练、我的、Plan Studio |
|---|---|---|
| Forest | 林绿、米白、苔绿、冷墨、深松、铜橙 | [浅色](views/forest-light-matrix.png) · [深色](views/forest-dark-matrix.png) |
| Ocean | 雾蓝、瓷白、海沫绿、藏青、海蓝、珊瑚 | [浅色](views/ocean-light-matrix.png) · [深色](views/ocean-dark-matrix.png) |
| Sage | 灰绿、奶油、暖沙、深棕、松绿、陶土 | [浅色](views/sage-light-matrix.png) · [深色](views/sage-dark-matrix.png) |
| Graphite | 石墨灰、暖白、灰紫、墨黑、钢蓝、赭金 | [浅色](views/graphite-light-matrix.png) · [深色](views/graphite-dark-matrix.png) |
| Amber | 蜜糖、象牙白、杏桃、可可、琥珀、深青 | [浅色](views/amber-light-matrix.png) · [深色](views/amber-dark-matrix.png) |
| Lavender | 灰紫、贝白、浅藕、紫墨、薰衣草、青绿 | [浅色](views/lavender-light-matrix.png) · [深色](views/lavender-dark-matrix.png) |

在 Chromium 中核对 6 套预设 × 2 种模式 × 6 个场景，每个场景的 54 个变量与父页一致。本次布局调整实测宽度为 320、360、390、419、640、861 和 1280 px，未观察到横向溢出。检查过导航、滚动、抽屉、训练完成、反馈、记录、计划调整、明暗跟随及逐色保存。截图和数值检查分别用于观察界面与校验配色，数值结果不代表每个动画帧或每个屏幕像素。

在仓库根目录运行 `node docs/rehab-today-tide/checks.mjs` 可复算 2,037 组配置，共 1,163,127 对颜色。加 `--write` 可更新两份表格。
