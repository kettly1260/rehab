# Rehab V4.2 · 主题组件配色复核

共计算 **1116 组配置、190,836 次前景 / 背景对比，未见低于目标的配对**。同值配置也计入次数，以核对效果模式与极值。这里检查组件指定的颜色配对，不代表屏幕像素实测或全站 WCAG 认证。

## 样本与口径

- 每套预设各测浅深：默认参数的平衡、节能、完整模式，加平衡模式的透明度 0% / 28% 与浓度 0% / 本主题默认 / 130% 交叉，共 9 组 / 明暗。节能时另验玻璃与抽屉完全不透、模糊为零。
- 自定义使用 14 个主色：`#000000`、`#FFFFFF`、`#808080`、`#777777`、`#FF0000`、`#00FF00`、`#0000FF`、`#00FFFF`、`#FF00FF`、`#FFFF00`、`#FF8A00`、`#19674F`、`#2D3047`、`#A488B8`。分别组合浓度 0 / 65 / 100 / 130%，透明度 0 / 14 / 28%，以及平衡 0 px、节能 18 px、完整 36 px 的模糊输入。共 504 组 / 明暗，属于抽样，不是遍历全部 RGB。
- 在隔离环境调用原型的 `themeTokens` 取得值，独立复算。取实际 8 位透明通道 α，在 sRGB 中以 `round(α × 前景通道 + (1 − α) × 底色通道)` 分别合成黑底与白底。抽屉 sheet 的透底量是玻璃的 0.42 倍。表中 `+黑`、`+白` 表示合成底色。纯黑白是同一均匀透明层的两端，不包含图案、光泽、阴影等叠加。
- RGB 归一化后，分量 ≤ 0.04045 时除以 12.92，否则取 `((c+0.055)/1.055)^2.4`。相对亮度为线性 RGB 分别乘 0.2126、0.7152、0.0722 再求和。比值 `(较亮亮度+0.05)/(较暗亮度+0.05)`，原始值判定，展示到三位小数。所有文字按 4.5:1 检查，图表、进度弧、输入边界与焦点按 3:1 检查。

## 各主题最小值

下表每格为该组全部样本的最低比值（:1）及产生该值的前景 / 背景，Token 略去 `--`。并列时列第一对。预设行包含极限设置，数值可能低于出厂默认值。

| 主题 | 正文 | 次字 | 链接 | 操作 | 语义 |
|---|---|---|---|---|---|
| Forest 浅 | 11.533 `ink/sheet+黑` | 4.607 `muted/selected` | 4.669 `link/selected` | 4.698 `disabled-ink/disabled` | 4.603 `stretch/selected` |
| Forest 深 | 8.257 `ink/selected` | 5.065 `muted/selected` | 5.496 `link/selected` | 5.774 `disabled-ink/disabled` | 4.631 `stop/selected` |
| Ocean 浅 | 11.512 `ink/sheet+黑` | 4.601 `muted/selected` | 4.795 `link/sheet+黑` | 4.699 `disabled-ink/disabled` | 4.603 `stretch/selected` |
| Ocean 深 | 8.218 `ink/selected` | 5.069 `muted/selected` | 5.326 `link/selected` | 5.680 `disabled-ink/disabled` | 4.606 `stop/selected` |
| Sage 浅 | 11.461 `ink/sheet+黑` | 4.647 `muted/selected` | 4.604 `link/selected` | 4.647 `disabled-ink/disabled` | 4.607 `rehab/selected` |
| Sage 深 | 7.682 `ink/selected` | 4.800 `muted/selected` | 5.484 `link/selected` | 5.467 `disabled-ink/disabled` | 4.614 `stop/selected` |
| Graphite 浅 | 11.491 `ink/selected` | 4.612 `muted/selected` | 6.130 `link/selected` | 4.792 `disabled-ink/disabled` | 4.603 `ai/selected` |
| Graphite 深 | 8.121 `ink/selected` | 5.026 `muted/selected` | 5.727 `link/selected` | 5.727 `disabled-ink/disabled` | 4.608 `stop/selected` |
| Amber 浅 | 11.568 `ink/sheet+黑` | 4.657 `muted/sheet+黑` | 4.651 `link/selected` | 4.683 `disabled-ink/disabled` | 4.610 `cardio/selected` |
| Amber 深 | 7.886 `ink/selected` | 4.915 `muted/selected` | 5.135 `link/selected` | 5.448 `disabled-ink/disabled` | 4.617 `stop/selected` |
| Lavender 浅 | 11.491 `ink/sheet+黑` | 4.653 `muted/sheet+黑` | 4.647 `link/selected` | 4.719 `disabled-ink/disabled` | 4.600 `stretch/selected` |
| Lavender 深 | 8.011 `ink/selected` | 4.974 `muted/selected` | 5.359 `link/selected` | 5.551 `disabled-ink/disabled` | 4.610 `stop/selected` |
| 自定义 浅 | 10.109 `ink/chart-track` | 4.602 `muted/chart-track` | 4.602 `link/chart-track` | 4.551 `disabled-ink/disabled` | 4.601 `warning/chart-track` |
| 自定义 深 | 6.355 `ink/selected` | 4.602 `muted/selected` | 4.600 `link/selected` | 4.761 `primary/tint` | 4.600 `error/selected` |

| 主题 | 导航 | 玻璃 | 图表 | 输入边界 | 焦点 |
|---|---|---|---|---|---|
| Forest 浅 | 4.699 `on-glass/nav-glass+黑` | 4.778 `on-glass/glass+黑` | 3.155 `chart-2/selected` | 3.111 `field-border/tint` | 5.087 `focus/selected` |
| Forest 深 | 4.817 `on-glass/nav-glass+白` | 4.673 `on-glass/glass+白` | 3.180 `chart-2/selected` | 3.278 `field-border/tint` | 5.400 `focus/selected` |
| Ocean 浅 | 4.655 `on-glass/nav-glass+黑` | 4.772 `on-glass/glass+黑` | 3.187 `chart-2/selected` | 3.117 `field-border/tint` | 5.050 `focus/selected` |
| Ocean 深 | 4.817 `on-glass/nav-glass+白` | 4.673 `on-glass/glass+白` | 3.161 `chart-2/selected` | 3.267 `field-border/tint` | 5.255 `focus/selected` |
| Sage 浅 | 4.666 `on-glass/nav-glass+黑` | 4.771 `on-glass/glass+黑` | 3.174 `chart-2/selected` | 3.108 `field-border/tint` | 5.114 `focus/selected` |
| Sage 深 | 4.822 `on-glass/nav-glass+白` | 4.679 `on-glass/glass+白` | 3.188 `chart-2/selected` | 3.161 `field-border/tint` | 5.026 `focus/selected` |
| Graphite 浅 | 4.728 `on-glass/nav-glass+黑` | 4.836 `on-glass/glass+黑` | 3.169 `chart-2/selected` | 3.116 `field-border/tint` | 5.636 `focus/selected` |
| Graphite 深 | 4.817 `on-glass/nav-glass+白` | 4.673 `on-glass/glass+白` | 3.283 `chart-2/selected` | 3.258 `field-border/tint` | 5.316 `focus/selected` |
| Amber 浅 | 4.702 `on-glass/nav-glass+黑` | 4.816 `on-glass/glass+黑` | 3.169 `chart-2/selected` | 3.108 `field-border/tint` | 5.326 `focus/selected` |
| Amber 深 | 4.829 `on-glass/nav-glass+白` | 4.673 `on-glass/glass+白` | 3.155 `chart-2/selected` | 3.224 `field-border/tint` | 4.902 `focus/selected` |
| Lavender 浅 | 4.685 `on-glass/nav-glass+黑` | 4.787 `on-glass/glass+黑` | 3.163 `chart-2/selected` | 3.126 `field-border/tint` | 5.136 `focus/selected` |
| Lavender 深 | 4.814 `on-glass/nav-glass+白` | 4.670 `on-glass/glass+白` | 3.161 `chart-2/selected` | 3.224 `field-border/tint` | 5.102 `focus/selected` |
| 自定义 浅 | 4.654 `on-glass/nav-glass+黑` | 4.706 `on-glass/glass+黑` | 3.151 `chart-2/chart-track` | 3.100 `field-border/tint` | 5.000 `focus/chart-track` |
| 自定义 深 | 4.808 `on-glass/nav-glass+白` | 4.655 `on-glass/glass+白` | 3.152 `chart-2/selected` | 3.100 `field-border/tint` | 4.559 `focus/selected` |

| 主题 | 主视觉标题 | 主视觉次字 | 信号色 | 信号文字 | 进度弧 |
|---|---|---|---|---|---|
| Forest 浅 | 6.275 `on-hero/mood` | 6.095 `hero-sub/hero` | 6.350 `signal/hero` | 12.222 `on-signal/signal` | 3.838 `signal/dial-track` |
| Forest 深 | 10.003 `on-hero/mood` | 9.861 `hero-sub/hero` | 9.493 `signal/hero` | 11.392 `on-signal/signal` | 4.931 `signal/dial-track` |
| Ocean 浅 | 6.466 `on-hero/mood` | 6.309 `hero-sub/hero` | 6.588 `signal/hero` | 12.345 `on-signal/signal` | 3.935 `signal/dial-track` |
| Ocean 深 | 9.779 `on-hero/mood` | 9.655 `hero-sub/hero` | 9.237 `signal/hero` | 11.511 `on-signal/signal` | 4.779 `signal/dial-track` |
| Sage 浅 | 5.942 `on-hero/mood` | 5.928 `hero-sub/hero` | 6.209 `signal/hero` | 12.211 `on-signal/signal` | 3.705 `signal/dial-track` |
| Sage 深 | 9.115 `on-hero/mood` | 9.186 `hero-sub/hero` | 9.242 `signal/hero` | 11.663 `on-signal/signal` | 4.858 `signal/dial-track` |
| Graphite 浅 | 7.474 `on-hero/mood` | 7.508 `hero-sub/hero` | 7.749 `signal/hero` | 12.740 `on-signal/signal` | 4.291 `signal/dial-track` |
| Graphite 深 | 9.726 `on-hero/mood` | 9.808 `hero-sub/hero` | 9.714 `signal/hero` | 12.533 `on-signal/signal` | 5.083 `signal/dial-track` |
| Amber 浅 | 6.152 `on-hero/mood` | 6.021 `hero-sub/hero` | 6.256 `signal/hero` | 12.119 `on-signal/signal` | 3.766 `signal/dial-track` |
| Amber 深 | 9.302 `on-hero/mood` | 9.337 `hero-sub/hero` | 8.816 `signal/hero` | 11.100 `on-signal/signal` | 4.607 `signal/dial-track` |
| Lavender 浅 | 6.044 `on-hero/mood` | 6.084 `hero-sub/hero` | 6.394 `signal/hero` | 12.287 `on-signal/signal` | 3.746 `signal/dial-track` |
| Lavender 深 | 9.467 `on-hero/mood` | 9.527 `hero-sub/hero` | 9.151 `signal/hero` | 11.293 `on-signal/signal` | 4.800 `signal/dial-track` |
| 自定义 浅 | 5.482 `on-hero/mood` | 5.572 `hero-sub/hero` | 6.305 `signal/hero` | 7.573 `on-signal/signal` | 3.752 `signal/dial-track` |
| 自定义 深 | 7.327 `on-hero/mood` | 7.465 `hero-sub/hero` | 6.269 `signal/hero` | 7.573 `on-signal/signal` | 3.269 `signal/dial-track` |

## 配对范围与最不利样本

- 基础底色：bg、soft、surface、raised、tint。扩展实体底加 selected 和 chart-track。正文、次字与链接分别对扩展实体底及抽屉合成底；高透明玻璃和导航仅用 ink、on-glass，选中导航独立检查 on-selected / selected。
- 操作：on-primary 对常态及按下态，disabled-ink 对禁用底，primary 对基础底，ink 对悬停底。康复、力量、有氧、减脂、拉伸、AI、成功、警告、错误、停止分别对扩展实体底与同类浅衬。
- 主视觉的标题、次字和信号色分别对 hero，信号文字对 signal。另测身体状态文字对 mood（hero 混入 10% on-hero 后的背景）。进度弧单独检查 signal 对 dial-track。
- 四种图表色及焦点对扩展实体底，输入框边界对基础底。装饰分隔线、半透明图表填充、热图相邻深浅、抗锯齿、实际背景纹理、动态画面及真实设备的显示效果不在这项检查内。

配置依次列主题明暗、效果模式、输入主色、浓度、透明度和模糊。默认设置只标「默认」。

| 角色 | 配置 | 文字或图形 / 合成背景 | 实际色值 | 对比度 |
|---|---|---|---|---:|
| 正文 | 自定义 深 balanced #FFFFFF · 0% · 0% · 0px | `ink/selected` | `#FFFFFF` / `#5C6062` | 6.355 |
| 次字 | Ocean 浅 balanced 默认 | `muted/selected` | `#5C6164` / `#D1DFE6` | 4.601 |
| 链接 | 自定义 深 balanced #2D3047 · 0% · 0% · 0px | `link/selected` | `#A5A5A5` / `#373B3C` | 4.600 |
| 操作 | 自定义 浅 balanced #FFFF00 · 0% · 0% · 0px | `disabled-ink/disabled` | `#636363` / `#E0E0E0` | 4.551 |
| 语义 | Lavender 浅 balanced #645C78 · 130% · 0% · 36px | `stretch/selected` | `#316A70` / `#E0DEE6` | 4.600 |
| 导航 | 自定义 浅 balanced #FF0000 · 0% · 28% · 0px | `on-glass/nav-glass+黑` | `#414141` / `#AFAFAF` | 4.654 |
| 玻璃 | 自定义 深 balanced #FFFFFF · 0% · 28% · 0px | `on-glass/glass+白` | `#F7F7F7` / `#6D7072` | 4.655 |
| 图表 | 自定义 浅 balanced #00FFFF · 100% · 0% · 0px | `chart-2/chart-track` | `#259898` / `#CBFDFB` | 3.151 |
| 输入边界 | 自定义 浅 balanced #FF00FF · 100% · 0% · 0px | `field-border/tint` | `#8D7C8C` / `#FFDAFF` | 3.100 |
| 焦点 | 自定义 深 balanced #FFFF00 · 100% · 0% · 0px | `focus/selected` | `#BDDFC1` / `#5C6034` | 4.559 |
| 主视觉标题 | 自定义 浅 balanced #FFFFFF · 0% · 0% · 0px | `on-hero/mood` | `#FFFFFF` / `#666A69` | 5.482 |
| 主视觉次字 | 自定义 浅 balanced #FFFFFF · 0% · 0% · 0px | `hero-sub/hero` | `#E3E4E3` / `#555958` | 5.572 |
| 信号色 | Sage 浅 balanced #516A3F · 130% · 0% · 36px | `signal/hero` | `#DCE2D7` / `#3C562D` | 6.209 |
| 信号文字 | 自定义 浅 balanced #FFFFFF · 0% · 0% · 0px | `on-signal/signal` | `#545454` / `#FFFFFF` | 7.573 |
| 进度弧 | 自定义 深 balanced #000000 · 0% · 0% · 0px | `signal/dial-track` | `#9F9F9F` / `#494C4E` | 3.269 |
