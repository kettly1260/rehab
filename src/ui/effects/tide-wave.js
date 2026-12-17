// Frozen Tide artwork. Rasterize the independent cubic folds only when the
// size/palette changes; scrolling moves the existing bitmap.
const back = [-100, 353, 285, 514, 440, 359, 577, 300, 719, 238, 765, 75, 963, 201, 1074, 270, 1150, 303, 1200, 315];
const rear = [-100, 405, 218, 386, 389, 499, 613, 330, 738, 236, 843, 455, 993, 253, 1062, 160, 1139, 134, 1200, 140];
const top = [-100, 317, 226, 478, 399, 437, 560, 260, 708, 98, 709, 47, 861, 215, 1000, 369, 1110, 321, 1200, 287];
const low = [-100, 403, 313, 321, 420, 290, 568, 312, 739, 337, 698, 449, 941, 238, 1022, 168, 1110, 139, 1200, 207];
const front = [-100, 433, 239, 208, 395, 414, 563, 387, 728, 360, 820, 152, 972, 178, 1089, 198, 1137, 270, 1200, 267];
const edge = [-100, 375, 243, 505, 380, 288, 576, 325, 783, 364, 876, 339, 982, 248, 1056, 184, 1144, 205, 1200, 234];
const shine = [[0, '#ffffff00'], [.4, '#edffff'], [.8, '#f6ffff'], [1, '#e6faff']];

function alphaHex(color, alpha) {
    return /^#[a-f0-9]{6}$/i.test(color) ? color + alpha : 'transparent';
}

export function mountTideWave(canvas, scroller, scope) {
    const doc = canvas.ownerDocument;
    const host = doc.defaultView;
    const ctx = canvas.getContext('2d');
    if (!host) return;
    const root = doc.documentElement;
    const reduced = host.matchMedia('(prefers-reduced-motion: reduce)');
    const systemDark = host.matchMedia('(prefers-color-scheme: dark)');
    let paintFrame = 0;
    let scrollFrame = 0;
    let signature = '';

    function applyTone() {
        const dark = root.dataset.themeMode === 'dark' ||
            (root.dataset.themeMode !== 'light' && systemDark.matches);
        const tone = dark ? 'dark' : 'light';
        if (scroller.dataset.tideTodayTone !== tone) scroller.dataset.tideTodayTone = tone;
        return dark;
    }

    function draw() {
        paintFrame = 0;
        if (scope.disposed) return;
        const dark = applyTone();
        if (!ctx) return;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (!w || !h) return;
        const scale = Math.min(2.5, host.devicePixelRatio || 1);
        const style = host.getComputedStyle(canvas);
        const ink = [1, 2, 3, 4, 5].map(i => style.getPropertyValue('--td-wave-' + i).trim());
        if (ink.some(color => !color || !host.CSS.supports('color', color))) return;
        const next = [w, h, scale, dark, ...ink].join('|');
        if (next === signature) return;
        signature = next;
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const small = w <= 640;
        const compact = Math.min(1, Math.max(0, (950 - w) / 310));
        const size = small ? w * 1.23 : Math.max(1020, Math.min(1880, w * 1.04));
        const x = small ? w - size * .865 : (w - size) / 2;
        const y = small ? h * (w < 370 ? .286 : .245) : 9 + compact * 49;
        const height = small ? h * .71 : h * (.94 - .13 * compact);
        ctx.setTransform(size * scale / 1000, 0, 0, height * scale / 500, x * scale, y * scale);

        function gradient(x1, y1, x2, y2, colors) {
            const grad = ctx.createLinearGradient(x1, y1, x2, y2);
            for (const [stop, color] of colors) grad.addColorStop(Number(stop), String(color));
            return grad;
        }
        function lines(a, b, colors, opacity, count, width) {
            ctx.strokeStyle = gradient(285, 0, 1000, 0, colors);
            ctx.lineWidth = width;
            for (let i = 0; i <= count; i++) {
                const t = i / count;
                const p = a.map((value, k) => value * (1 - t) + b[k] * t);
                ctx.globalAlpha = opacity * (.65 + .35 * Math.cos(t * 6.28));
                ctx.beginPath();
                ctx.moveTo(p[0], p[1]);
                for (let k = 2; k < p.length; k += 6) ctx.bezierCurveTo(p[k], p[k + 1], p[k + 2], p[k + 3], p[k + 4], p[k + 5]);
                ctx.stroke();
            }
        }
        function silk(a, b, color, opacity) {
            ctx.fillStyle = gradient(430, 360, 890, 180,
                [[0, alphaHex(color, '00')], [.52, color], [.81, ink[3]], [1, alphaHex(ink[4], '33')]]);
            ctx.globalAlpha = opacity;
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            for (let k = 2; k < a.length; k += 6) ctx.bezierCurveTo(a[k], a[k + 1], a[k + 2], a[k + 3], a[k + 4], a[k + 5]);
            ctx.lineTo(b[b.length - 2], b[b.length - 1]);
            for (let k = b.length - 4; k > 0; k -= 6) ctx.bezierCurveTo(b[k], b[k + 1], b[k - 2], b[k - 1], b[k - 4], b[k - 3]);
            ctx.fill();
        }
        const blue = [[0, alphaHex(ink[0], '00')], [.28, ink[0]], [.55, ink[2]], [.8, ink[3]], [1, ink[4]]];
        const green = [[0, alphaHex(ink[0], '00')], [.27, ink[0]], [.46, ink[1]], [.66, ink[2]], [1, ink[3]]];
        silk(back, rear, ink[2], .13);
        lines(back, rear, blue, dark ? .16 : .21, 69, 1);
        lines(back, rear, shine, dark ? .13 : .38, 31, .8);
        silk(top, low, ink[1], dark ? .22 : .32);
        lines(top, low, green, dark ? .49 : .61, 100, 1.2);
        lines(top, low, shine, dark ? .28 : .55, 49, .68);
        lines(top, top, shine, dark ? .48 : .8, 1, 1.7);
        silk(front, edge, ink[2], .23);
        lines(front, edge, blue, dark ? .29 : .38, 60, 1.1);
        lines(front, edge, shine, dark ? .3 : .54, 29, .8);
        lines(front, front, shine, .73, 1, 1.5);
    }

    function scheduleDraw() {
        if (!scope.disposed && !paintFrame) paintFrame = host.requestAnimationFrame(draw);
    }
    function updateScroll() {
        scrollFrame = 0;
        const fixed = reduced.matches || root.dataset.v7Effects === 'economy';
        const distance = Math.min(Math.max(scroller.scrollTop, host.scrollY), 540) * .17;
        canvas.style.transform = fixed ? '' : 'translateY(' + distance + 'px)';
    }
    function scheduleScroll() {
        if (!scope.disposed && !scrollFrame) scrollFrame = host.requestAnimationFrame(updateScroll);
    }

    if (typeof host.ResizeObserver === 'function') scope.observe(new host.ResizeObserver(scheduleDraw), canvas);
    else scope.listen(host, 'resize', scheduleDraw, { passive: true });
    if (typeof host.MutationObserver === 'function') scope.observe(new host.MutationObserver(() => {
        scheduleDraw();
        scheduleScroll();
    }), root, { attributes: true, attributeFilter: ['style', 'data-theme', 'data-theme-mode', 'data-tide-preset', 'data-v7-effects'] });
    scope.listen(scroller, 'scroll', scheduleScroll, { passive: true });
    scope.listen(host, 'scroll', scheduleScroll, { passive: true });
    scope.listen(systemDark, 'change', scheduleDraw);
    scope.listen(reduced, 'change', scheduleScroll);
    scope.add(() => {
        if (paintFrame) host.cancelAnimationFrame(paintFrame);
        if (scrollFrame) host.cancelAnimationFrame(scrollFrame);
        delete scroller.dataset.tideTodayTone;
    });
    applyTone();
    scheduleDraw();
    updateScroll();
}
