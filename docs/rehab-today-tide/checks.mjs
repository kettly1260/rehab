/* eslint-env node */
// Run: node docs/rehab-today-tide/checks.mjs [--write]
(async () => {
    await import('./palette.js');
    const { writeFile } = await import('node:fs/promises');
    const { default: assert } = await import('node:assert/strict');
    const { dirname, join } = await import('node:path');
    const { presets, groups, tokens } = globalThis.RehabPalette;
    const sources = {
        canvas: '画布',
        paper: '表面',
        inlay: '内衬',
        ink: '文字',
        seed: '主色',
        companion: '辅助色',
    };
    const roles = Object.keys(sources);
    const example = {
        canvas: '#97aaa0',
        paper: '#fff8e7',
        inlay: '#ebd7b6',
        ink: '#372619',
        seed: '#28624f',
        companion: '#884d32',
    };
    const labels = {
        canvas: '大面积画布',
        'on-canvas': '画布专用文字',
        base: '可排字的页面底色',
        sky: '次级背景',
        light: '环境光',
        sea: '环境色',
        surface: '基础表面',
        inlay: '内衬底色',
        elevated: '抬升表面',
        'glass-tint': '玻璃色',
        mist: '半透明玻璃',
        panel: '玻璃内层',
        veil: '滚动遮罩',
        sheet: '抽屉',
        'nav-bg': '导航底',
        'nav-active': '导航选中底',
        rim: '玻璃边缘高光',
        shade: '投影',
        line: '边框与分隔线',
        fade: '柔和底',
        hover: '悬停叠色',
        pressed: '按压叠色',
        blur: '背景模糊',
        ink: '主文字',
        dim: '次级文字',
        mute: '辅助文字',
        accent: '链接、选中及强调色',
        companion: '辅助色及第二数据序列',
        on: '强调色上文字',
        focus: '焦点轮廓',
        cta: '主按钮渐变首端',
        'cta-end': '主按钮渐变末端',
        'cta-ink': '主按钮文字',
        'chart-1': '图表色阶 1',
        'chart-2': '图表色阶 2',
        'chart-3': '图表色阶 3',
        'chart-4': '图表色阶 4',
        'wave-1': '波面色 1',
        'wave-2': '波面色 2',
        'wave-3': '波面色 3',
        'wave-4': '波面色 4',
        'wave-5': '波面色 5',
        rehab: '康复',
        strength: '力量',
        cardio: '有氧',
        fatloss: '减脂',
        success: '成功',
        warning: '警告',
        error: '错误',
        stop: '停止',
        teal: '康复图标别名',
        blue: '力量图标别名',
        food: '暖色图标别名',
        violet: '紫色图标别名',
    };
    const keys = Object.keys(labels);
    const channels = (color) =>
        color
            .slice(1)
            .match(/../g)
            .map((v) => parseInt(v, 16) / 255);
    const blend = (bg, [r, g, b, a = 1]) => [r, g, b].map((x, i) => x * a + bg[i] * (1 - a));
    function luminance(rgb) {
        const [r, g, b] = rgb.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    function ratio(fg, bg) {
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    }
    const targets = {
        canvas: 4.5,
        text: 4.5,
        glass: 4.5,
        companion: 4.5,
        action: 4.5,
        semantic: 4.5,
        chart: 3,
    };
    function fresh() {
        return {
            cases: 0,
            pairs: 0,
            min: Object.fromEntries(Object.keys(targets).map((k) => [k, { ratio: Infinity }])),
        };
    }
    function measure(cfg, dark, result) {
        const raw = groups(cfg, dark);
        assert.deepEqual(Object.keys(raw).sort(), [...roles].sort());
        for (const source of roles) assert.match(raw[source], /^#[\da-f]{6}$/i);
        const t = tokens(cfg, dark),
            v = {};
        assert.deepEqual(Object.keys(t).sort(), keys.map((k) => '--' + k).sort());
        for (const key of keys) {
            if (key === 'blur') {
                assert.equal(t['--blur'], `${cfg.blur}px`);
                continue;
            }
            assert.match(t['--' + key], /^#[\da-f]{6}([\da-f]{2})?$/);
            v[key] = channels(t['--' + key]);
        }
        const backgrounds = {
            'mist/canvas': blend(v.canvas, v.mist),
            'panel/canvas': blend(v.canvas, v.panel),
            ...Object.fromEntries(
                ['base', 'sky', 'light', 'sea', 'surface', 'inlay', 'elevated', 'nav-active'].map(
                    (k) => [k, v[k]],
                ),
            ),
            ...Object.fromEntries(
                ['mist', 'panel', 'fade', 'hover', 'pressed'].map((k) => [
                    `${k}/base`,
                    blend(v.base, v[k]),
                ]),
            ),
        };
        for (const k of ['nav-bg', 'sheet', 'veil']) {
            for (const value of [0, 1])
                backgrounds[`${k}/${value ? '白' : '黑'}`] = blend([value, value, value], v[k]);
        }
        for (let i = 1; i <= 5; i++) {
            const wave = blend(v.sky, [...v['wave-' + i], 0.4]);
            backgrounds[`mist/波面${i}`] = blend(wave, v.mist);
        }
        function check(group, name, fg, bg) {
            const value = ratio(fg, bg);
            const current = result.min[group];
            if (value < current.ratio) result.min[group] = { name, ratio: value, cfg, dark };
            result.pairs++;
        }
        for (const k of [
            'ink',
            'dim',
            'mute',
            'accent',
            'companion',
            'rehab',
            'strength',
            'cardio',
            'fatloss',
            'success',
            'warning',
            'error',
            'stop',
            'chart-1',
            'chart-2',
            'chart-3',
            'chart-4',
            'focus',
        ]) {
            const fg = luminance(v[k]);
            for (const [bg, color] of Object.entries(backgrounds)) {
                const group =
                    k === 'companion'
                        ? 'companion'
                        : ['ink', 'dim', 'mute', 'accent'].includes(k)
                          ? bg.includes('/')
                              ? 'glass'
                              : 'text'
                          : k.startsWith('chart') || k === 'focus'
                            ? 'chart'
                            : 'semantic';
                check(group, `${k} ↔ ${bg}`, fg, luminance(color));
            }
        }
        check('canvas', 'on-canvas ↔ canvas', luminance(v['on-canvas']), luminance(v.canvas));
        check('action', 'on ↔ accent', luminance(v.on), luminance(v.accent));
        for (let i = 0; i <= 100; i++) {
            const gradient = blend(v.cta, [...v['cta-end'], i / 100]);
            check('action', `cta-ink ↔ CTA ${i}%`, luminance(v['cta-ink']), luminance(gradient));
        }
        result.cases++;
    }
    const results = [];
    const neighbors = ['#808081', '#818080', '#808180'];
    for (const [name, p] of Object.entries(presets)) {
        assert.equal(p.id, name);
        assert.notDeepEqual(groups(p, false), groups(p, true));
        for (const dark of [false, true]) {
            const stats = fresh();
            measure(p, dark, stats);
            results.push([`${name} ${dark ? '深' : '浅'}`, stats]);
            // Primary hue must not swing a surface or companion across the color wheel
            // when the native color picker drifts one RGB level away from neutral.
            const neutral = groups({ ...p, seed: '#808080' }, dark);
            for (const seed of neighbors) {
                const edited = groups({ ...p, seed }, dark);
                for (const key of roles) {
                    const reference = channels(neutral[key]);
                    const delta = Math.max(
                        ...channels(edited[key]).map((c, i) => Math.abs(c - reference[i]) * 255),
                    );
                    assert(delta <= 1.001, `${p.id}/${key}：近灰主色 ${seed} 使通道突变 ${delta}`);
                }
            }
        }
    }
    const seeds = [
        '#000000',
        '#ffffff',
        '#808080',
        '#ff0000',
        '#00ff00',
        '#0000ff',
        '#00ffff',
        '#ff00ff',
        '#ffff00',
        '#fffefa',
        '#010305',
        '#b10055',
    ];
    for (const dark of [false, true]) {
        const stats = fresh();
        for (const p of Object.values(presets))
            for (const seed of seeds)
                for (const opacity of [48, 94])
                    for (const blur of [0, 40])
                        for (const chroma of [0, 100, 150]) {
                            measure({ ...p, seed, opacity, blur, chroma }, dark, stats);
                        }
        results.push([`自定义 ${dark ? '深' : '浅'}`, stats]);
    }
    for (const dark of [false, true]) {
        const mode = dark ? 'dark' : 'light';
        const stats = fresh();
        for (const p of Object.values(presets)) {
            for (const key of roles) {
                for (const color of ['#000000', '#ffffff']) {
                    const config = { ...p, [mode]: { [key]: color } };
                    assert.deepEqual(
                        groups(config, dark),
                        { ...groups(p, dark), [key]: color },
                        `${p.id}：${mode}.${key} 单独覆盖必须保留其他色源`,
                    );
                    assert.deepEqual(
                        groups(config, !dark),
                        groups(p, !dark),
                        `${p.id}：编辑 ${mode}.${key} 不应改变另一模式`,
                    );
                    measure(config, dark, stats);
                }
            }
            for (const chroma of [0, 100, 150]) {
                for (const opacity of [48, 94]) {
                    const config = { ...p, [mode]: example, chroma, opacity };
                    assert.deepEqual(groups(config, dark), example, '完整色组应保留编辑器原值');
                    measure(config, dark, stats);
                }
            }
        }
        results.push([`色组覆盖 ${dark ? '深' : '浅'}`, stats]);
    }
    // A magenta start and a green-mixed end once passed at both endpoints
    // but failed over the center. Test opposing channels together.
    const extremes = [
        '#cc00cc',
        '#ff0000',
        '#00ff00',
        '#0000ff',
        '#ffff00',
        '#00ffff',
        '#ff00ff',
        '#000000',
        '#ffffff',
    ];
    const darkGradients = fresh();
    for (const seed of extremes)
        for (const ink of extremes) {
            measure({ ...presets.ocean, dark: { seed, ink } }, true, darkGradients);
        }
    results.push(['深色渐变压力测试', darkGradients]);
    const regression = tokens(
        { ...presets.ocean, dark: { seed: '#cc00cc', ink: '#00ff00' } },
        true,
    );
    const middle = blend(channels(regression['--cta']), [
        ...channels(regression['--cta-end']),
        0.5,
    ]);
    const centerRatio = ratio(luminance(channels(regression['--cta-ink'])), luminance(middle));
    assert(centerRatio >= 4.7, '深色 CTA 中段未达到内部保护目标');
    const status = (s) => Object.entries(s.min).every(([k, m]) => m.ratio >= targets[k]);
    for (const [name, s] of results) {
        console.log(
            name,
            s.cases,
            s.pairs,
            Object.values(s.min)
                .map((m) => m.ratio.toFixed(2))
                .join(' / '),
            status(s) ? 'PASS' : 'FAIL',
        );
        if (!status(s)) console.error(s.min);
    }
    assert(
        results.every(([, s]) => status(s)),
        '对比度未达标',
    );

    const heading = (name) => name.slice(0, 1).toUpperCase() + name.slice(1);
    const row = (values) => '| ' + values.join(' | ') + ' |';
    const code = (value) => '`' + value + '`';
    const sample = (m) => {
        const c = m.cfg;
        const edit = c[m.dark ? 'dark' : 'light'];
        if (!edit) return `${c.id} ${c.seed} ${c.opacity}/${c.chroma}`;
        if (Object.keys(edit).length === 2) return `主色 ${edit.seed} 墨色 ${edit.ink}`;
        const [name, color] = Object.entries(edit)[0];
        return (
            `${c.id} ` +
            (Object.keys(edit).length === 1 ? `${name}:${color}` : `整组 ${c.opacity}/${c.chroma}`)
        );
    };
    const docs = [
        '# Rehab V3.x · 完整主题映射',
        '',
        '[今日原型](index.html) · [对比度记录](CONTRAST.md) · [色彩引擎](palette.js) · [复算脚本](checks.mjs)',
        '',
        `六个独立色源决定一套主题，浅色、深色各有一份。它们经浓度调整、材质混合和对比度校准后，生成每个模式 ${keys.length} 个可直接复用的 CSS 变量。今日、训练、记录、AI 教练、我的与 Plan Studio 共用同一份映射。`,
        '',
        '| 主题 | 中文名 | 主色种子 | 玻璃不透明度 | 背景模糊 | 色彩浓度 |',
        '|---|---|---|---:|---:|---:|',
        ...Object.entries(presets).map(([name, p]) =>
            row([
                heading(name),
                p.name,
                code(p.seed),
                p.opacity + '%',
                p.blur + ' px',
                p.chroma + '%',
            ]),
        ),
        '',
        '## 手工色组',
        '',
        '这些是编辑器中的基础色源。文字、画布与内衬可以有完全不同的色相。同一主题的深色方案独立选色，不反相套用浅色。最终呈现请查下方逐项映射。',
        '',
        row(['主题', '模式', ...roles.map((k) => sources[k] + ' ' + code(k))]),
        row(Array(roles.length + 2).fill('---')),
        ...Object.entries(presets).flatMap(([name, p]) =>
            [false, true].map((dark) => {
                const values = groups({ ...p, chroma: 100 }, dark);
                return row([
                    heading(name),
                    dark ? '深' : '浅',
                    ...roles.map((k) => code(values[k])),
                ]);
            }),
        ),
        '',
        '## 自定义算法',
        '',
        '1. 从 `RehabPalette.presets[id]` 取得基准色组，保留 `id`，无效标识回退到 Sage。主色不变时保留手工色组。修改 `cfg.seed` 时，浅色主色采用输入值，其他角色从各自的日间或夜间色源出发，分别控制色相跟随、近灰保色和亮度响应。',
        '',
        '| 角色 | 色相跟随 F | 近灰保色 N | 亮度响应 B |',
        '|---|---:|---:|---:|',
        '| 画布 | 78% | 35% | 11% |',
        '| 表面 | 13% | 82% | 2% |',
        '| 内衬 | 32% | 69% | 6% |',
        '| 文字 | 24% | 55% | 4% |',
        '| 夜间主色 | 100% | 0% | 13% |',
        '| 辅助色 | 91% | 46% | 8% |',
        '',
        '以 8 位 RGB 最大与最小通道之差 D 判断新主色色相是否稳定。D ≤ 3 时忽略色相，D ≥ 35 时完全启用；中间以 x = (D − 3) / 32、w = x²(3 − 2x) 平滑过渡。设 q 为新旧主色 HSL 饱和度之比的平方根，限制到 0.55–1.28。每个角色的原饱和度乘以 N(1 − w) + [1 + (q − 1)F]w，原明度加上主色明度变化量的 B 倍（限制到 3–98.5%）。按该明度与饱和度生成原色相版和偏移版，偏移量为新旧主色色相差，最后在 sRGB 中按 wF 比例混合。这样纸面保留原白点倾向，画布跟随主调，辅助色保留独立的色相关系。',
        '',
        '2. 在 `cfg.light` 或 `cfg.dark` 中单独覆盖任意角色，未设置的角色仍随预设变化。`RehabPalette.groups(cfg, dark)` 读取六个编辑色源；`RehabPalette.tokens(cfg, dark)` 生成界面变量。`dark` 为布尔值。',
        '',
        '3. 色彩浓度范围 0–150%，每个通道按「灰值 + (原通道 − 灰值) × 浓度」重算，其中灰值按 R/G/B 的 0.2126、0.7152、0.0722 加权。100% 保持原色，0% 去色。`--canvas` 用于大面积铺底，直接排字只搭配 `--on-canvas`；常规文字与图表使用提亮或压暗过的 `--base`、`--surface` 或 `--inlay`。',
        '',
        '4. 玻璃色由 79% 表面与 21% 内衬混合。设玻璃不透明度小数为 a（0.48–0.94），普通玻璃直接使用 a，内层用 0.43 + 0.54a，导航用 0.79 + 0.17a，抽屉用 0.86 + 0.135a。边缘高光来自内衬，阴影来自画布，背景模糊单独控制（0–40 px）。',
        '',
        '5. 主色与辅助色分别输出 `--accent`、`--companion`，后者可用于文字或图表第二序列。图表四个角色 `--chart-1` 至 `--chart-4` 分别为柔和主色、辅助色、主色和强化主色，不能按明暗作顺序量尺；波面取 `--wave-1` 至 `--wave-5`。数据仍需保留长度或标签。',
        '',
        '6. 先限制画布、表面等背景的相对亮度，再计算实底与透明层合成后的亮度。浅色取最暗测试底，深色取最亮测试底，将不足的前景朝黑或白做 10 轮二分混色校准。画布与按钮分开计算。深色按钮使用黑字，渐变中段可能比两端都暗。将 sRGB 渐变等分 16 段，各取段内 R、G、B 的最小值并向下取整，组合得到每段的保守亮度下界。若任一段低于 0.185（对黑字 4.7:1），同步向白色混合两端，二分求足够的小幅提亮量。验收文字和状态目标 4.5:1，图表与焦点 3:1。',
        '',
        '7. 康复、力量、有氧、减脂及四种状态使用独立的明暗语义色，仅混入 6% 强调色，再校准对比度。降低品牌浓度时仍保留类别和风险区分。错误与停止还需保留文字或图标。',
        '',
        '### 示例：在浅色模式单独指定灰绿画布、奶油表面、沙色内衬与深棕文字',
        '',
        '```js',
        'const { presets, tokens } = RehabPalette;',
        'const cfg = { ...presets.forest, chroma: 100, light: {',
        ...roles.map((key) => `  ${key}: '${example[key]}',`),
        '} };',
        'const lightTokens = tokens(cfg, false);',
        'const darkTokens = tokens(cfg, true); // 保持 Forest 深色色组',
        '```',
        '',
        '## 逐项映射',
        '',
        '每列一套主题，每行一个角色。`#RRGGBB` 为实色，`#RRGGBBAA` 的末两位为 alpha（00 透明、ff 不透明）。导航选中使用 `--nav-active` 底和 `--accent` 字；`--on` 只配 `--accent` 实底，渐变按钮配 `--cta-ink`。',
        '',
    ];
    for (const dark of [false, true]) {
        const configs = Object.values(presets).map((p) => tokens(p, dark));
        docs.push(
            '### ' + (dark ? '深色' : '浅色'),
            '',
            row(['Token', '作用', ...Object.keys(presets).map(heading)]),
            row(Array(8).fill('---')),
            ...keys.map((key) =>
                row([code('--' + key), labels[key], ...configs.map((t) => code(t['--' + key]))]),
            ),
            '',
        );
    }
    const report = [
        '# Rehab V3.x · 对比度实测记录',
        '',
        '[完整明暗映射](TOKENS.md) · [验收脚本](checks.mjs)',
        '',
        `已通过：${results.reduce((s, [, r]) => s + r.cases, 0)} 个配置，共 ${results.reduce((s, [, r]) => s + r.pairs, 0).toLocaleString('en-US')} 次数值对比。数值为各组最小值（:1），显示到小数点后两位，判定使用未舍入数值。`,
        '',
        '| 方案 | 配置数 | 画布专用文字 | 实底文字 | 玻璃与叠层文字 | 辅助色 | 按钮文字 | 分类和状态 | 图表与焦点 | 结果 |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---|',
        '| 门槛 | — | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 3.00 | — |',
        ...results.map(([name, s]) =>
            row([
                heading(name),
                s.cases,
                ...Object.values(s.min).map((m) => m.ratio.toFixed(2)),
                status(s) ? '通过' : '未通过',
            ]),
        ),
        '',
        '## 每组最低值对应的前景和底色',
        '',
        '自定义与整组覆盖的末尾数字为「不透明度 / 色彩浓度」（%）。按单项覆盖时列出色源名与覆盖值。',
        '',
        '| 方案 | 画布 | 实底文字 | 玻璃与叠层 | 辅助色 | 按钮 | 分类和状态 | 图表与焦点 |',
        '|---|---|---|---|---|---|---|---|',
        ...results.map(([name, s]) =>
            row([
                heading(name),
                ...Object.values(s.min).map(
                    (m) => code(m.name) + (s.cases > 1 ? ' ' + code(sample(m)) : ''),
                ),
            ]),
        ),
        '',
        '## 检查口径',
        '',
        '- 直接调用原型同一份 `palette.js`。单独解析十六进制数值、按 sRGB 做 alpha 合成，再将通道转为线性光，取 L = 0.2126R + 0.7152G + 0.0722B。比值为 (亮 L + 0.05) / (暗 L + 0.05)。',
        '',
        '- 每个配置测试 26 个常规背景：8 个实底（含内衬）；普通玻璃与内层分别覆盖原始画布；普通玻璃、内层、柔和底、悬停及按压分别覆盖页面；导航、抽屉和滚动遮罩各覆盖黑白两极；五色波面各按 40% 覆盖次背景，再叠普通玻璃。',
        '',
        '- 每个背景核对 4 种文字、独立辅助色、8 种语义色、4 级图表及焦点色。另单独验证画布专用前景、1 组实色按钮、101 个渐变按钮采样点（间隔 1%）。每个配置合计 26 × 18 + 1 + 1 + 101 = 571 对。',
        '',
        `- 六个预设分别试用自定义主色：${seeds.map(code).join('、')}。各取玻璃不透明度 48% / 94%、模糊 0 / 40 px、浓度 0% / 100% / 150%，全部交叉组合，分别检查浅色和深色。模糊半径不参与色值合成，极值用于核对令牌输出的一致性。`,
        '',
        '- 色组覆盖适用于所有六个预设与两种模式。逐一将画布、表面、内衬、文字、主色和辅助色改为纯黑或纯白，确认另一模式不受影响；再用完整灰绿与奶油色组（见映射示例）交叉测试 0% / 100% / 150% 浓度和 48% / 94% 不透明度。把浅色组放进深色模式用于验证极端输入。',
        '',
        `- 深色按钮：Ocean 模式下分别对主色与墨色采用 ${extremes.map(code).join('、')}，共 81 组。特例：主色 \`#cc00cc\`、墨色 \`#00ff00\`，校准后的 ${code(regression['--cta'])} → ${code(regression['--cta-end'])} 渐变中点对黑字为 ${centerRatio.toFixed(2)}:1，达到内部保护目标 4.7:1。`,
        '',
        `- 近灰连续性（另计）：从主色 \`#808080\` 分别改为 ${neighbors.map(code).join('、')}，六套预设的两种模式均通过，所有编辑色源的单通道变化不超过 1 个八位色阶。`,
        '',
        '- 此表是令牌的对比度验收。它不覆盖动画中间帧、波面每个像素、系统合成差异或色觉差异；装饰性波纹与细边缘不作为信息图元。具体界面需配合浏览器截图检查。',
        '',
        '## 复算',
        '',
        '在仓库根目录运行 `node docs/rehab-today-tide/checks.mjs`。如需根据新令牌更新两份表格，追加 `--write`；任一组合未通过时脚本退出且不更新表格。',
        '',
    ];
    if (process.argv.includes('--write')) {
        const here = dirname(process.argv[1]);
        await writeFile(join(here, 'TOKENS.md'), docs.join('\n'));
        await writeFile(join(here, 'CONTRAST.md'), report.join('\n'));
    }
})();
