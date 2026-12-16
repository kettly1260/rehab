# Rehab V3.x · 对比度实测记录

[完整明暗映射](TOKENS.md) · [验收脚本](checks.mjs)

已通过：2037 个配置，共 1,163,127 次数值对比。数值为各组最小值（:1），显示到小数点后两位，判定使用未舍入数值。

| 方案 | 配置数 | 画布专用文字 | 实底文字 | 玻璃与叠层文字 | 辅助色 | 按钮文字 | 分类和状态 | 图表与焦点 | 结果 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 门槛 | — | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 3.00 | — |
| Forest 浅 | 1 | 4.70 | 5.02 | 4.67 | 4.78 | 8.23 | 4.66 | 3.13 | 通过 |
| Forest 深 | 1 | 12.07 | 4.64 | 4.83 | 5.47 | 12.69 | 5.12 | 3.12 | 通过 |
| Ocean 浅 | 1 | 6.06 | 4.61 | 4.98 | 4.76 | 7.12 | 4.65 | 3.13 | 通过 |
| Ocean 深 | 1 | 14.32 | 5.38 | 4.66 | 4.93 | 11.34 | 4.85 | 3.13 | 通过 |
| Sage 浅 | 1 | 4.76 | 4.63 | 4.72 | 4.75 | 6.39 | 4.65 | 3.15 | 通过 |
| Sage 深 | 1 | 12.55 | 5.07 | 4.64 | 5.63 | 12.81 | 5.08 | 3.14 | 通过 |
| Graphite 浅 | 1 | 5.26 | 4.81 | 4.64 | 4.76 | 9.80 | 4.64 | 3.12 | 通过 |
| Graphite 深 | 1 | 14.88 | 5.16 | 4.60 | 5.83 | 12.53 | 5.42 | 3.11 | 通过 |
| Amber 浅 | 1 | 6.02 | 4.63 | 5.09 | 4.77 | 6.22 | 4.65 | 3.13 | 通过 |
| Amber 深 | 1 | 11.84 | 5.12 | 4.62 | 6.21 | 11.52 | 5.43 | 3.12 | 通过 |
| Lavender 浅 | 1 | 5.33 | 4.62 | 4.84 | 4.77 | 7.40 | 4.65 | 3.13 | 通过 |
| Lavender 深 | 1 | 12.53 | 5.35 | 4.63 | 5.98 | 11.51 | 5.09 | 3.13 | 通过 |
| 自定义 浅 | 864 | 4.70 | 4.61 | 4.60 | 4.73 | 4.70 | 4.63 | 3.11 | 通过 |
| 自定义 深 | 864 | 8.92 | 4.61 | 4.58 | 4.72 | 4.76 | 4.60 | 3.09 | 通过 |
| 色组覆盖 浅 | 108 | 4.70 | 4.61 | 4.60 | 4.74 | 4.70 | 4.63 | 3.11 | 通过 |
| 色组覆盖 深 | 108 | 6.94 | 4.61 | 4.59 | 4.74 | 4.72 | 4.62 | 3.11 | 通过 |
| 深色渐变压力测试 | 81 | 11.50 | 5.34 | 4.63 | 4.93 | 4.70 | 4.79 | 3.13 | 通过 |

## 每组最低值对应的前景和底色

自定义与整组覆盖的末尾数字为「不透明度 / 色彩浓度」（%）。按单项覆盖时列出色源名与覆盖值。

| 方案 | 画布 | 实底文字 | 玻璃与叠层 | 辅助色 | 按钮 | 分类和状态 | 图表与焦点 |
|---|---|---|---|---|---|---|---|
| Forest 浅 | `on-canvas ↔ canvas` | `mute ↔ sea` | `mute ↔ pressed/base` | `companion ↔ pressed/base` | `cta-ink ↔ CTA 0%` | `rehab ↔ pressed/base` | `chart-1 ↔ pressed/base` |
| Forest 深 | `on-canvas ↔ canvas` | `mute ↔ inlay` | `mute ↔ pressed/base` | `companion ↔ inlay` | `on ↔ accent` | `stop ↔ inlay` | `chart-1 ↔ inlay` |
| Ocean 浅 | `on-canvas ↔ canvas` | `mute ↔ sea` | `mute ↔ pressed/base` | `companion ↔ sea` | `cta-ink ↔ CTA 0%` | `cardio ↔ sea` | `chart-1 ↔ sea` |
| Ocean 深 | `on-canvas ↔ canvas` | `mute ↔ inlay` | `mute ↔ veil/白` | `companion ↔ veil/白` | `on ↔ accent` | `stop ↔ veil/白` | `chart-1 ↔ veil/白` |
| Sage 浅 | `on-canvas ↔ canvas` | `mute ↔ sea` | `mute ↔ pressed/base` | `companion ↔ sea` | `cta-ink ↔ CTA 0%` | `fatloss ↔ sea` | `chart-1 ↔ sea` |
| Sage 深 | `on-canvas ↔ canvas` | `mute ↔ inlay` | `mute ↔ veil/白` | `companion ↔ veil/白` | `on ↔ accent` | `stop ↔ veil/白` | `chart-1 ↔ veil/白` |
| Graphite 浅 | `on-canvas ↔ canvas` | `mute ↔ sea` | `mute ↔ pressed/base` | `companion ↔ pressed/base` | `on ↔ accent` | `cardio ↔ pressed/base` | `chart-1 ↔ pressed/base` |
| Graphite 深 | `on-canvas ↔ canvas` | `mute ↔ inlay` | `mute ↔ veil/白` | `companion ↔ veil/白` | `on ↔ accent` | `stop ↔ veil/白` | `chart-1 ↔ veil/白` |
| Amber 浅 | `on-canvas ↔ canvas` | `mute ↔ sea` | `mute ↔ pressed/base` | `companion ↔ sea` | `cta-ink ↔ CTA 0%` | `rehab ↔ sea` | `chart-1 ↔ sea` |
| Amber 深 | `on-canvas ↔ canvas` | `mute ↔ inlay` | `mute ↔ veil/白` | `companion ↔ veil/白` | `on ↔ accent` | `stop ↔ veil/白` | `chart-1 ↔ veil/白` |
| Lavender 浅 | `on-canvas ↔ canvas` | `mute ↔ sea` | `mute ↔ pressed/base` | `companion ↔ sea` | `cta-ink ↔ CTA 0%` | `stop ↔ sea` | `chart-1 ↔ sea` |
| Lavender 深 | `on-canvas ↔ canvas` | `mute ↔ inlay` | `mute ↔ veil/白` | `companion ↔ veil/白` | `on ↔ accent` | `stop ↔ veil/白` | `chart-1 ↔ veil/白` |
| 自定义 浅 | `on-canvas ↔ canvas` `sage #ff00ff 48/150` | `mute ↔ sea` `sage #ffff00 48/100` | `mute ↔ pressed/base` `forest #000000 94/0` | `companion ↔ pressed/base` `sage #000000 94/100` | `cta-ink ↔ CTA 100%` `amber #00ffff 48/100` | `strength ↔ pressed/base` `graphite #000000 94/150` | `chart-1 ↔ mist/波面3` `sage #0000ff 48/150` |
| 自定义 深 | `on-canvas ↔ canvas` `forest #ffff00 94/150` | `mute ↔ inlay` `forest #0000ff 94/100` | `mute ↔ mist/波面5` `sage #0000ff 48/100` | `companion ↔ mist/波面3` `amber #fffefa 48/100` | `cta-ink ↔ CTA 0%` `amber #0000ff 48/0` | `fatloss ↔ mist/波面3` `graphite #00ff00 48/0` | `chart-1 ↔ mist/波面3` `sage #00ff00 48/0` |
| 色组覆盖 浅 | `on-canvas ↔ canvas` `forest paper:#000000` | `mute ↔ sea` `ocean ink:#ffffff` | `mute ↔ pressed/base` `graphite ink:#ffffff` | `companion ↔ pressed/base` `forest paper:#ffffff` | `cta-ink ↔ CTA 100%` `graphite ink:#ffffff` | `error ↔ pressed/base` `lavender seed:#000000` | `chart-1 ↔ pressed/base` `lavender seed:#000000` |
| 色组覆盖 深 | `on-canvas ↔ canvas` `forest 整组 94/150` | `mute ↔ inlay` `graphite inlay:#ffffff` | `mute ↔ pressed/base` `amber canvas:#ffffff` | `companion ↔ pressed/base` `amber canvas:#ffffff` | `cta-ink ↔ CTA 100%` `lavender seed:#000000` | `error ↔ veil/白` `lavender paper:#ffffff` | `chart-1 ↔ veil/白` `amber canvas:#000000` |
| 深色渐变压力测试 | `on-canvas ↔ canvas` `主色 #cc00cc 墨色 #ff00ff` | `mute ↔ inlay` `主色 #cc00cc 墨色 #00ffff` | `mute ↔ veil/白` `主色 #cc00cc 墨色 #00ffff` | `companion ↔ veil/白` `主色 #cc00cc 墨色 #cc00cc` | `cta-ink ↔ CTA 0%` `主色 #cc00cc 墨色 #cc00cc` | `stop ↔ veil/白` `主色 #00ff00 墨色 #cc00cc` | `chart-1 ↔ veil/白` `主色 #ff0000 墨色 #cc00cc` |

## 检查口径

- 直接调用原型同一份 `palette.js`。单独解析十六进制数值、按 sRGB 做 alpha 合成，再将通道转为线性光，取 L = 0.2126R + 0.7152G + 0.0722B。比值为 (亮 L + 0.05) / (暗 L + 0.05)。

- 每个配置测试 26 个常规背景：8 个实底（含内衬）；普通玻璃与内层分别覆盖原始画布；普通玻璃、内层、柔和底、悬停及按压分别覆盖页面；导航、抽屉和滚动遮罩各覆盖黑白两极；五色波面各按 40% 覆盖次背景，再叠普通玻璃。

- 每个背景核对 4 种文字、独立辅助色、8 种语义色、4 级图表及焦点色。另单独验证画布专用前景、1 组实色按钮、101 个渐变按钮采样点（间隔 1%）。每个配置合计 26 × 18 + 1 + 1 + 101 = 571 对。

- 六个预设分别试用自定义主色：`#000000`、`#ffffff`、`#808080`、`#ff0000`、`#00ff00`、`#0000ff`、`#00ffff`、`#ff00ff`、`#ffff00`、`#fffefa`、`#010305`、`#b10055`。各取玻璃不透明度 48% / 94%、模糊 0 / 40 px、浓度 0% / 100% / 150%，全部交叉组合，分别检查浅色和深色。模糊半径不参与色值合成，极值用于核对令牌输出的一致性。

- 色组覆盖适用于所有六个预设与两种模式。逐一将画布、表面、内衬、文字、主色和辅助色改为纯黑或纯白，确认另一模式不受影响；再用完整灰绿与奶油色组（见映射示例）交叉测试 0% / 100% / 150% 浓度和 48% / 94% 不透明度。把浅色组放进深色模式用于验证极端输入。

- 深色按钮：Ocean 模式下分别对主色与墨色采用 `#cc00cc`、`#ff0000`、`#00ff00`、`#0000ff`、`#ffff00`、`#00ffff`、`#ff00ff`、`#000000`、`#ffffff`，共 81 组。特例：主色 `#cc00cc`、墨色 `#00ff00`，校准后的 `#d427d4` → `#a86ca8` 渐变中点对黑字为 4.90:1，达到内部保护目标 4.7:1。

- 近灰连续性（另计）：从主色 `#808080` 分别改为 `#808081`、`#818080`、`#808180`，六套预设的两种模式均通过，所有编辑色源的单通道变化不超过 1 个八位色阶。

- 此表是令牌的对比度验收。它不覆盖动画中间帧、波面每个像素、系统合成差异或色觉差异；装饰性波纹与细边缘不作为信息图元。具体界面需配合浏览器截图检查。

## 复算

在仓库根目录运行 `node docs/rehab-today-tide/checks.mjs`。如需根据新令牌更新两份表格，追加 `--write`；任一组合未通过时脚本退出且不更新表格。

## Phase 02 Records 浏览器渲染实测（6 预设 × 浅/深色）

在 Chromium 实机渲染环境中针对 Records 新增头区、图表内衬（`--inlay`）、主折线与 Liquid Glass 选点读数浮层执行计算样式对比度核验，运行 `node docs/rehab-today-tide/verify-records.mjs` 全部通过（文字门槛 ≥ 4.50:1，图表线条 ≥ 3.00:1；详细逐项数值见 [RECORDS_ACCEPTANCE.md](RECORDS_ACCEPTANCE.md)）：

- **头区大字与副标题（`--ink` / `--sky` & `--base`）**：浅色最低 `7.22:1`（Sage），深色最低 `11.89:1`（Amber）。
- **图表说明与刻度（`--dim` / `--inlay`）**：浅色最低 `6.25:1`（Amber），深色最低 `5.05:1`（Forest）。
- **主数据折线（`--chart-4` / `--inlay`）**：浅色最低 `8.15:1`（Amber），深色最低 `7.21:1`（Forest）。
- **选点 Glass 读数浮层（`--ink` / `--sheet` 叠合成）**：全模式最低 `11.74:1`（Sage 深）。

## Phase 04 Profile 浏览器渲染实测（6 预设 × 浅/深色 = 12 组合）

在 Chromium 实机渲染环境中运行 `node docs/rehab-today-tide/verify-profile.mjs`（`J07` / `J21`），针对 Profile 实底表面（`--surface`）与内衬槽（`--inlay`）执行计算样式对比度核验（文字门槛 ≥ 4.50:1）：

- **主文本与表面（`--ink` / `--surface`）**：12 种模式实测最低 **`11.80:1`**。
- **次级说明与内衬底（`--dim` / `--inlay`）**：12 种模式实测最低 **`5.05:1`**。
