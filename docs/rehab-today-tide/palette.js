// Rehab V3.x • independent day/night art direction for each material and role.
(() => {
    'use strict';
    // Fields: environment, paper, inlay, ink, primary, companion.
    const roles = ['canvas', 'paper', 'inlay', 'ink', 'seed', 'companion'];
    const colors = (line) => Object.fromEntries(line.split(' ').map((c, i) => [roles[i], '#' + c]));
    const recipes = {
        forest: [
            '森林绿',
            80,
            24,
            '77978a f7f6e7 e4eacb 1c322e 185944 ac562e',
            '0e3028 1a2927 384332 f2edcd 90d9aa f1ae71',
        ],
        ocean: [
            '海洋蓝',
            74,
            22,
            '8cb1c6 f6fbfa c7e7db 162e49 155d87 b15446',
            '0a2239 152e3b 193f42 e6f3ff 7bc8ee f3a296',
        ],
        sage: [
            '鼠尾草绿',
            83,
            27,
            '89a58d fbf6e9 f0e2cb 3a3125 43674d a25233',
            '172b21 2c2c24 443927 f6ead2 b3d3a9 efb28f',
        ],
        graphite: [
            '石墨灰',
            86,
            18,
            '949ba6 f5f4f0 ddd9ed 29272f 37445c 945b20',
            '191b22 27282e 363249 f1eeeb b4c9ee e7b473',
        ],
        amber: [
            '暖琥珀',
            81,
            26,
            'd4aa74 fff7e6 f1d3bd 452b28 964d1b 236967',
            '38251b 30231e 4b2d2c fae5cd f5b366 7cd1c5',
        ],
        lavender: [
            '灰调薰衣草',
            77,
            30,
            'ada1c7 fbf7f5 efdae2 372d48 604a89 246958',
            '29243c 2d2635 492f3d f6e8ee cdb5f4 89d3c3',
        ],
    };
    const presets = Object.fromEntries(
        Object.entries(recipes).map(([id, [name, opacity, blur, day]]) => [
            id,
            { name, id, opacity, blur, chroma: 100, seed: colors(day).seed },
        ]),
    );
    const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const byte = (n) =>
        Math.round(clamp(n, 0, 255))
            .toString(16)
            .padStart(2, '0');
    const hex = (values) => '#' + values.map(byte).join('');
    const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const alpha = (color, a) => color + byte(a * 255);
    function mix(a, b, t) {
        const end = rgb(b);
        return hex(rgb(a).map((x, i) => x + (end[i] - x) * t));
    }
    function over(fg, bg) {
        return fg.length === 7 ? fg : mix(bg, fg, parseInt(fg.slice(7), 16) / 255);
    }
    function luminance(c) {
        const [r, g, b] = rgb(c)
            .map((x) => x / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    function hsl(h, s, l) {
        const a = clamp(s, 0, 1) * Math.min(l, 1 - l);
        return hex(
            [0, 8, 4].map((n) => {
                const k = (n + (h + 360) / 30) % 12;
                return 255 * (l - a * clamp(Math.min(k - 3, 9 - k), -1, 1));
            }),
        );
    }
    function describe(seed) {
        const [r, g, b] = rgb(seed).map((x) => x / 255);
        const lo = Math.min(r, g, b),
            hi = Math.max(r, g, b),
            d = hi - lo;
        const h = !d ? 0 : hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d;
        const l = (hi + lo) / 2;
        return {
            h: (h * 60 + 360) % 360,
            s: d ? d / (1 - Math.abs(2 * l - 1)) : 0,
            l,
            spread: d * 255,
        };
    }
    // Per-role response to a new seed: hue following, tint retained at neutral,
    // lightness response. Paper stays close to its original white point.
    const response = {
        canvas: [0.78, 0.35, 0.11],
        paper: [0.13, 0.82, 0.02],
        inlay: [0.32, 0.69, 0.06],
        ink: [0.24, 0.55, 0.04],
        seed: [1, 0, 0.13],
        companion: [0.91, 0.46, 0.08],
    };
    function harmonize(authored, original, custom, dark) {
        const ref = describe(original),
            target = describe(custom);
        const x = clamp((target.spread - 3) / 32, 0, 1);
        const confidence = x * x * (3 - 2 * x);
        const satScale = clamp(Math.sqrt(target.s / ref.s), 0.55, 1.28);
        for (const k of roles) {
            if (k === 'seed' && !dark) {
                authored[k] = custom;
                continue;
            }
            const { h, s, l } = describe(authored[k]);
            const [follow, neutral, lift] = response[k];
            const level = clamp(l + (target.l - ref.l) * lift, 0.03, 0.985);
            const sat =
                s * (neutral * (1 - confidence) + (1 + (satScale - 1) * follow) * confidence);
            const anchor = hsl(h, sat, level);
            const shifted = hsl(h + target.h - ref.h, sat, level);
            // Mixing the endpoints, rather than angles, keeps hue wrap continuous.
            authored[k] = mix(anchor, shifted, confidence * follow);
        }
    }
    function groups(cfg = {}, dark = false) {
        const id = Object.hasOwn(presets, cfg.id) ? cfg.id : 'sage';
        const authored = colors(recipes[id][dark ? 4 : 3]);
        const original = presets[id].seed;
        const custom = isColor(cfg.seed) ? cfg.seed.toLowerCase() : original;
        const independent = cfg[dark ? 'dark' : 'light'] || {};
        if (custom !== original) harmonize(authored, original, custom, dark);
        for (const k of roles) {
            if (isColor(independent[k])) authored[k] = independent[k].toLowerCase();
        }
        return authored;
    }
    // For black text, a mixed-channel gradient can be darker than both ends.
    // In each subinterval, the darker value per sRGB channel gives a lower
    // bound on luminance across that whole interval, not just at sample points.
    function darkButton(start, end) {
        function safe([left, right]) {
            const a = rgb(left),
                b = rgb(right);
            const floor = (i) =>
                a.map((v, j) => Math.floor(v + ((b[j] - v) * (b[j] < v ? i + 1 : i)) / 16));
            for (let i = 0; i < 16; i++) {
                if (luminance(hex(floor(i))) < 0.185) return false;
            }
            return true;
        }
        const pair = [start, end];
        if (safe(pair)) return pair;
        const lift = (t) => pair.map((color) => mix(color, '#ffffff', t));
        let low = 0,
            high = 1;
        for (let i = 0; i < 10; i++) {
            const mid = (low + high) / 2;
            if (safe(lift(mid))) high = mid;
            else low = mid;
        }
        return lift(high);
    }
    function tokens(cfg = {}, dark = false) {
        const d = presets.sage;
        const value = (k, a, b) => clamp(Number.isFinite(cfg[k]) ? cfg[k] : d[k], a, b);
        const a = value('opacity', 48, 94) / 100;
        const density = value('chroma', 0, 150) / 100;
        const mode = (light, night) => (dark ? night : light);
        const reverse = mode('#000000', '#ffffff');
        const lightest = mode('#ffffff', '#000000');
        const sources = groups(cfg, dark);
        for (const key of roles) {
            const color = sources[key];
            const grey = rgb(color).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
            sources[key] = hex(rgb(color).map((x) => grey + (x - grey) * density));
        }
        const { canvas, paper, inlay, ink, seed, companion } = sources;
        // Each light and night material has a different safe luminance range.
        function clampLayer(c, day, night) {
            const valid = (color) => (dark ? luminance(color) <= night : luminance(color) >= day);
            if (valid(c)) return c;
            let lo = 0,
                hi = 1;
            for (let i = 0; i < 10; i++) {
                const mid = (lo + hi) / 2;
                if (valid(mix(c, lightest, mid))) hi = mid;
                else lo = mid;
            }
            return mix(c, lightest, hi);
        }
        const v = {};
        const put = (key, color) => (v['--' + key] = color);
        const wall = put('canvas', clampLayer(canvas, 0.25, 0.073));
        const base = put('base', clampLayer(mix(wall, paper, mode(0.58, 0.25)), 0.59, 0.053));
        const sky = put('sky', clampLayer(mix(wall, paper, mode(0.42, 0.12)), 0.54, 0.06));
        const surface = put('surface', clampLayer(paper, 0.82, 0.046));
        const pad = put('inlay', clampLayer(inlay, 0.62, 0.063));
        const light = put('light', mix(surface, pad, 0.25));
        const sea = put('sea', clampLayer(mix(wall, pad, 0.38), 0.53, 0.066));
        const raised = put('elevated', mix(surface, lightest, mode(0.32, 0.18)));
        const tint = put('glass-tint', mix(surface, pad, 0.21));
        const glass = put('mist', alpha(tint, a));
        put('blur', Math.round(value('blur', 0, 40)) + 'px');
        const panel = put('panel', alpha(pad, 0.43 + 0.54 * a));
        const veil = put('veil', alpha(surface, 0.76 + 0.17 * a));
        const sheet = put('sheet', alpha(surface, 0.86 + 0.135 * a));
        const nav = put('nav-bg', alpha(surface, 0.79 + 0.17 * a));
        const active = put('nav-active', clampLayer(mix(pad, wall, 0.32), 0.55, 0.068));
        put(
            'rim',
            alpha(mix(pad, '#ffffff', dark ? 0.61 : 0.79), mode(0.66 + 0.29 * a, 0.11 + 0.12 * a)),
        );
        put(
            'shade',
            alpha(
                mix(wall, '#000000', dark ? 0.8 : 0.59),
                mode(0.075 + 0.069 * a, 0.15 + 0.13 * a),
            ),
        );
        put('line', alpha(mix(ink, reverse, 0.22), mode(0.14, 0.16)));
        const fade = put('fade', alpha(pad, mode(0.86, 0.73)));
        const hover = put('hover', alpha(seed, 0.074));
        const pressed = put('pressed', alpha(seed, 0.125));
        const wave = [
            mix(wall, surface, 0.3),
            mix(seed, wall, 0.4),
            seed,
            mix(companion, pad, 0.34),
            companion,
        ];
        wave.forEach((w, i) => put('wave-' + (i + 1), w));
        const samples = [
            base,
            sky,
            light,
            sea,
            surface,
            raised,
            pad,
            active,
            ...[hover, pressed, fade, glass, panel].map((x) => over(x, base)),
            ...[glass, panel].map((x) => over(x, wall)),
            ...[veil, sheet, nav].map((x) => over(x, reverse)),
            ...wave.map((x) => over(glass, mix(sky, x, 0.4))),
        ];
        const limiting = (dark ? Math.max : Math.min)(...samples.map(luminance));
        function balance(color, threshold, background = limiting) {
            const valid = (col) =>
                dark
                    ? (luminance(col) + 0.05) / (background + 0.05) >= threshold
                    : (background + 0.05) / (luminance(col) + 0.05) >= threshold;
            if (valid(color)) return color;
            let low = 0,
                high = 1;
            for (let i = 0; i < 10; i++) {
                const t = (low + high) / 2;
                if (valid(mix(color, reverse, t))) high = t;
                else low = t;
            }
            return mix(color, reverse, high);
        }
        const fg = put('ink', balance(ink, 7.05));
        put('dim', balance(mix(fg, surface, 0.28), 4.91));
        put('mute', balance(mix(fg, pad, 0.42), 4.61));
        const accent = put('accent', balance(seed, 4.82));
        const second = put('companion', balance(companion, 4.75));
        put('focus', balance(companion, 3.25));
        put('on-canvas', balance(fg, 4.7, luminance(wall)));
        const on = put('on', lightest);
        put('cta-ink', on);
        const start = balance(seed, 4.7, luminance(on));
        const end = balance(mix(seed, ink, 0.28), 4.7, luminance(on));
        const gradient = dark ? darkButton(start, end) : [start, end];
        put('cta', gradient[0]);
        put('cta-end', gradient[1]);
        const soft = balance(mix(seed, surface, 0.41), 3.12);
        const strong = balance(mix(seed, ink, 0.42), 6.4);
        [soft, second, accent, strong].forEach((c, i) => put('chart-' + (i + 1), balance(c, 3.08)));
        // Semantic families survive zero chroma and changes of the user's seed.
        const semanticRoles = {
            rehab: ['#006f60', '#73dcc2'],
            strength: ['#355fa9', '#99bff9'],
            cardio: ['#9b4924', '#f9ad7d'],
            fatloss: ['#74529d', '#d1acf9'],
            success: ['#28713b', '#89d999'],
            warning: ['#8b5800', '#ffcc70'],
            error: ['#af2850', '#ff9db8'],
            stop: ['#ae3020', '#ff9b89'],
        };
        for (const [role, pair] of Object.entries(semanticRoles)) {
            put(role, balance(mix(mode(...pair), accent, 0.06), 4.65));
        }
        for (const [key, role] of Object.entries({
            teal: 'rehab',
            blue: 'strength',
            food: 'cardio',
            violet: 'fatloss',
        })) {
            put(key, v['--' + role]);
        }
        return v;
    }
    globalThis.RehabPalette = { presets, tokens, groups };
})();
