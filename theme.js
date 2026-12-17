// @ts-nocheck
const theme = {
    KEY: 'rehab_pro_theme_cfg',
    presets: {
        tide: '#43674d',
        blue: '#0061a4',
        purple: '#7B4F9D',
        green: '#386a20',
        amber: '#a4570d',
        rose: '#b71c5c',
        teal: '#006a6a',
        orange: '#9a4600'
    },
    seedMap: { blue: '', purple: 'purple', green: 'green', amber: 'amber', rose: 'rose', teal: 'teal', orange: '' },
    cfg: { mode: 'tide', seed: '#43674d', colorMode: 'auto' },

    init() {
        const saved = localStorage.getItem(this.KEY);
        if (saved) this.cfg = { ...this.cfg, ...JSON.parse(saved) };
        this.paint();
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                const view = this.themeSheet?.draft || this.cfg;
                if (view.colorMode === 'auto') this.paint(view, true);
            });
        }
    },

    change(patch, preview) {
        if (preview) return this.themeSheet?.preview(patch);
        if (this.themeSheet?.draft && !patch.mode) return this.themeSheet.preview(patch);
        this.cfg = { ...this.cfg, ...patch };
        if (patch.mode) {
            delete this.cfg.tide;
            delete this.cfg.activeCustomId;
        }
        this.persist();
        this.paint();
    },

    paint(view = this.cfg, direct = view !== this.cfg) {
        this.applyColorMode(view.colorMode || 'auto');
        this.apply(view.seed, view, direct);
        this.syncUI(view);
    },

    setMode(colorMode, preview) {
        this.change({ colorMode: colorMode || 'auto' }, preview);
    },

    toggleTideColorMode() {
        const mode = (this.themeSheet?.draft || this.cfg).colorMode || 'auto';
        const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
        this.setMode(dark ? 'light' : 'dark');
    },

    applyColorMode(colorMode) {
        document.documentElement.dataset.themeMode = colorMode === 'dark' || colorMode === 'auto' ? colorMode : 'light';
    },

    setPreset(name, preview) {
        this.change({ mode: name, seed: this.presets[name] || this.presets.blue }, preview);
    },

    setCustom(seed, preview) {
        this.change({ mode: 'custom', seed }, preview);
    },

    useMonet(preview) {
        this.change({ mode: 'monet', seed: this.pickMonetSeed() }, preview);
    },

    pickMonetSeed() {
        const hour = new Date().getHours();
        const hues = [207, 261, 145, 28, 330];
        const hue = hues[Math.floor(hour / 5) % hues.length];
        return this.hslToHex(hue, 0.58, 0.40);
    },

    apply(seed, cfg = this.cfg, direct = cfg !== this.cfg) {
        const token = this._applyToken = (this._applyToken || 0) + 1;
        const themeName = this.seedMap?.[cfg.mode] || '';
        const rgb = this.hexToRgb(seed);
        const hsl = this.rgbToHsl(rgb.r, rgb.g, rgb.b);
        const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const colorMode = cfg.colorMode || 'auto';
        const dark = colorMode === 'dark' ? true : colorMode === 'light' ? false : systemDark;
        const primary = this.hslToHex(hsl.h, Math.max(0.48, hsl.s), 0.36);
        const primaryContainer = this.hslToHex(hsl.h, 0.84, 0.88);
        const darkPrimary = this.hslToHex(hsl.h, 0.74, 0.80);
        const darkPrimaryContainer = this.hslToHex(hsl.h, 0.62, 0.26);
        const secondary = this.hslToHex((hsl.h + 16) % 360, 0.24, 0.38);
        const secondaryContainer = this.hslToHex((hsl.h + 16) % 360, 0.42, 0.86);
        const darkSecondary = this.hslToHex((hsl.h + 16) % 360, 0.34, 0.78);
        const darkSecondaryContainer = this.hslToHex((hsl.h + 16) % 360, 0.30, 0.28);
        const tertiary = this.hslToHex((hsl.h + 60) % 360, 0.38, 0.40);
        const tertiaryContainer = this.hslToHex((hsl.h + 60) % 360, 0.76, 0.88);
        const darkTertiary = this.hslToHex((hsl.h + 60) % 360, 0.48, 0.78);
        const darkTertiaryContainer = this.hslToHex((hsl.h + 60) % 360, 0.38, 0.30);
        const surfaceHue = hsl.h;
        const vars = {
            '--md-sys-primary': dark ? darkPrimary : primary,
            '--md-sys-on-primary': dark ? this.hslToHex(hsl.h, 0.78, 0.14) : '#ffffff',
            '--md-sys-primary-container': dark ? darkPrimaryContainer : primaryContainer,
            '--md-sys-on-primary-container': dark ? this.hslToHex(hsl.h, 0.82, 0.90) : this.hslToHex(hsl.h, 0.70, 0.12),
            '--md-sys-secondary': dark ? darkSecondary : secondary,
            '--md-sys-on-secondary': dark ? this.hslToHex((hsl.h + 16) % 360, 0.36, 0.14) : '#ffffff',
            '--md-sys-secondary-container': dark ? darkSecondaryContainer : secondaryContainer,
            '--md-sys-on-secondary-container': dark ? this.hslToHex((hsl.h + 16) % 360, 0.42, 0.88) : this.hslToHex((hsl.h + 16) % 360, 0.36, 0.14),
            '--md-sys-tertiary': dark ? darkTertiary : tertiary,
            '--md-sys-on-tertiary': dark ? this.hslToHex((hsl.h + 60) % 360, 0.48, 0.14) : '#ffffff',
            '--md-sys-tertiary-container': dark ? darkTertiaryContainer : tertiaryContainer,
            '--md-sys-on-tertiary-container': dark ? this.hslToHex((hsl.h + 60) % 360, 0.58, 0.88) : this.hslToHex((hsl.h + 60) % 360, 0.48, 0.14),
            '--md-sys-surface': dark ? this.hslToHex(surfaceHue, 0.18, 0.08) : this.hslToHex(surfaceHue, 0.38, 0.98),
            '--md-sys-surface-container-lowest': dark ? this.hslToHex(surfaceHue, 0.18, 0.05) : '#ffffff',
            '--md-sys-surface-container-low': dark ? this.hslToHex(surfaceHue, 0.16, 0.12) : this.hslToHex(surfaceHue, 0.30, 0.95),
            '--md-sys-surface-container': dark ? this.hslToHex(surfaceHue, 0.15, 0.14) : this.hslToHex(surfaceHue, 0.28, 0.92),
            '--md-sys-surface-container-high': dark ? this.hslToHex(surfaceHue, 0.14, 0.18) : this.hslToHex(surfaceHue, 0.24, 0.89),
            '--md-sys-surface-container-highest': dark ? this.hslToHex(surfaceHue, 0.13, 0.22) : this.hslToHex(surfaceHue, 0.22, 0.86),
            '--md-sys-outline-variant': dark ? this.hslToHex(surfaceHue, 0.12, 0.30) : this.hslToHex(surfaceHue, 0.16, 0.76),
            '--timer-gradient-start': this.hslToHex(hsl.h, 0.82, dark ? 0.10 : 0.16),
            '--timer-gradient-mid': dark ? darkPrimaryContainer : primary,
            '--timer-gradient-end': this.hslToHex(hsl.h, 0.58, dark ? 0.32 : 0.46),
            '--timer-time-color': this.hslToHex(hsl.h, 0.88, dark ? 0.84 : 0.84),
            '--timer-orb': this.hexToRgba(dark ? darkPrimary : primaryContainer, dark ? 0.10 : 0.15),
            '--theme-seed': seed
        };
        const run = () => {
            if (this._applyToken !== token) return;
            const root = document.documentElement;
            if (cfg.mode === 'tide') delete root.dataset.tidePreset;
            else root.dataset.tidePreset = 'legacy';
            const paint = palette => {
                if (this._applyToken !== token) return;
                this.palette = palette;
                this.clearPalette = palette.paint(root, cfg.tide, dark);
                root.dataset.tidePreset = cfg.tide.id;
            };
            if (cfg.mode === 'tide' && cfg.tide?.id) {
                if (this.palette) paint(this.palette);
                else import('./src/features/profile/tide-palette.js').then(paint, () => {
                    window.toast?.show?.('已暂用默认配色，重新打开主题可重试。', 'info');
                });
            } else {
                this.clearPalette?.();
                this.clearPalette = null;
            }
            document.querySelector('.tide-chrome__mode')?.setAttribute('aria-label', dark ? '切换浅色主题' : '切换深色主题');
            if (themeName) {
                document.documentElement.setAttribute('data-theme', themeName);
            } else {
                document.documentElement.removeAttribute('data-theme');
            }
            document.documentElement.classList.add('theme-transitioning');
            clearTimeout(this._tT);
            this._tT = setTimeout(() => document.documentElement.classList.remove('theme-transitioning'), 400);
            this.setVars(vars);
            document.querySelector('meta[name="theme-color"]')?.setAttribute('content', primary);
            try { data?.applyPickerThemeFromCache?.(); } catch {}
        };
        if (document.startViewTransition && !direct) {
            const transition = document.startViewTransition(run);
            // Rotation can cancel the animation without cancelling the theme
            // update. Leave callback failures on updateCallbackDone/finished.
            void transition?.ready?.catch(() => {});
        } else {
            run();
        }
    },

    setVars(vars) {
        Object.entries(vars).forEach(([key, value]) => document.documentElement.style.setProperty(key, value));
    },

    syncUI(view = this.cfg) {
        const legacyColor = document.getElementById('themeColor');
        if (legacyColor) legacyColor.value = view.seed;
        this.themeSheet?.sync?.(view);
        this._syncDot();
    },

    persist() { localStorage.setItem(this.KEY, JSON.stringify(this.cfg)); },

    hexToRgb(hex) {
        const clean = hex.replace('#', '');
        const value = parseInt(clean.length === 3 ? clean.split('').map(x => x + x).join('') : clean, 16);
        return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
    },

    rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                case g: h = (b - r) / d + 2; break;
                default: h = (r - g) / d + 4;
            }
            h *= 60;
        }
        return { h, s, l };
    },

    hslToHex(h, s, l) {
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const x = c * (1 - Math.abs((h / 60) % 2 - 1));
        const m = l - c / 2;
        let r = 0, g = 0, b = 0;
        if (h < 60) [r, g, b] = [c, x, 0];
        else if (h < 120) [r, g, b] = [x, c, 0];
        else if (h < 180) [r, g, b] = [0, c, x];
        else if (h < 240) [r, g, b] = [0, x, c];
        else if (h < 300) [r, g, b] = [x, 0, c];
        else [r, g, b] = [c, 0, x];
        const toHex = v => Math.round((v + m) * 255).toString(16).padStart(2, '0');
        return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    },

    hexToRgba(hex, alpha) {
        const rgb = this.hexToRgb(hex);
        return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
    },

    async loadAppearance() {
        try {
            return this.themeSheetRetry ? await import('./src/features/profile/theme-sheet.js?retry=1')
                : await import('./src/features/profile/theme-sheet.js');
        } catch (error) {
            this.themeSheetRetry = true;
            throw error;
        }
    },

    async openSheet(from) {
        const href = location.href;
        const owner = document.documentElement.dataset.activePage;
        const trigger = from instanceof HTMLElement ? from : document.activeElement;
        try {
            const { createThemeSheet } = await this.loadAppearance();
            if (location.href !== href || document.documentElement.dataset.activePage !== owner
                || (trigger && !trigger.isConnected)) return;
            this.themeSheet ||= createThemeSheet(this);
            this.themeSheet.open(trigger);
        } catch {
            this.themeSheetRetry = true;
            if (location.href === href) window.toast?.show?.('主题设置未能打开，请重试。', 'error');
        }
    },

    closeSheet() { return this.themeSheet?.close(); },
    saveSheet() { return this.themeSheet?.save(); },

    _syncDot() {
        const dot = document.querySelector('.theme-trigger .theme-dot');
        if (!dot) return;
        dot.style.background = 'var(--md-sys-primary)';
    }
};

try { window.theme = theme; } catch {}
