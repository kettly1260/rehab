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
        this.applyColorMode(this.cfg.colorMode || 'auto');
        this.apply(this.cfg.seed);
        this.syncUI();
        this._syncDot();
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                if (this.cfg.colorMode === 'auto') this.apply(this.cfg.seed);
            });
        }
    },

    setMode(colorMode) {
        this.cfg.colorMode = colorMode || 'auto';
        this.persist();
        this.applyColorMode(colorMode);
        this.apply(this.cfg.seed);
        this.syncUI();
        this._syncDot();
    },

    toggleTideColorMode() {
        const mode = this.cfg.colorMode || 'auto';
        const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
        this.setMode(dark ? 'light' : 'dark');
    },

    applyColorMode(colorMode) {
        const root = document.documentElement;
        root.removeAttribute('data-theme-mode');
        if (colorMode === 'auto') {
            root.setAttribute('data-theme-mode', 'auto');
        } else if (colorMode === 'dark') {
            root.setAttribute('data-theme-mode', 'dark');
        } else {
            root.setAttribute('data-theme-mode', 'light');
        }
    },

    setPreset(name) {
        const seed = this.presets[name] || this.presets.blue;
        this.cfg = { ...this.cfg, mode: name, seed };
        this.persist();
        this.apply(seed);
        this.syncUI();
        this._syncDot();
    },

    setCustom(seed) {
        this.cfg = { ...this.cfg, mode: 'custom', seed };
        this.persist();
        this.apply(seed);
        this.syncUI();
        this._syncDot();
    },

    useMonet() {
        const seed = this.pickMonetSeed();
        this.cfg = { ...this.cfg, mode: 'monet', seed };
        this.persist();
        this.apply(seed);
        this.syncUI();
        this._syncDot();
    },

    pickMonetSeed() {
        const hour = new Date().getHours();
        const hues = [207, 261, 145, 28, 330];
        const hue = hues[Math.floor(hour / 5) % hues.length];
        return this.hslToHex(hue, 0.58, 0.40);
    },

    apply(seed) {
        const themeName = this.seedMap?.[this.cfg.mode] || '';
        const rgb = this.hexToRgb(seed);
        const hsl = this.rgbToHsl(rgb.r, rgb.g, rgb.b);
        const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const colorMode = this.cfg.colorMode || 'auto';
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
            const root = document.documentElement;
            if (this.cfg.mode === 'tide') delete root.dataset.tidePreset;
            else root.dataset.tidePreset = 'legacy';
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
        if (document.startViewTransition) {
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

    syncUI() {
        const legacyColor = document.getElementById('themeColor');
        if (legacyColor) legacyColor.value = this.cfg.seed;
        const colorSheet = document.getElementById('themeColorSheet');
        if (colorSheet) colorSheet.value = this.cfg.seed;
        document.querySelectorAll('.theme-swatch').forEach(btn => {
            const active = btn.dataset.theme === this.cfg.mode;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        });
        const colorMode = this.cfg.colorMode || 'auto';
        document.querySelectorAll('.theme-mode-btn').forEach(btn => btn.classList.toggle('active', btn.dataset.colorMode === colorMode));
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

    openSheet() {
        const sheet = document.getElementById('themeSheet');
        if (!sheet) return;
        const computed = getComputedStyle(document.documentElement)
            .getPropertyValue('--md-sys-primary').trim() || '#0061a4';
        const picker = document.getElementById('themeColorSheet');
        if (picker) picker.value = computed.startsWith('#') ? computed : '#0061a4';
        const locale = document.getElementById('localeSelectSheet');
        if (locale && window.i18n) locale.value = i18n.currentLocale || 'auto';
        sheet.classList.remove('hidden');
        sheet.setAttribute('aria-hidden', 'false');
        window.navStack?.open?.('modal', 'themeSheet', () => this.closeSheetInternal());
        // focusTrap (when available) handles Escape via [data-modal-close] and
        // restores focus to the previously active element on release.
        if (window.focusTrap?.trap) {
            window.focusTrap.trap(sheet);
        } else {
            sheet.querySelector('[data-modal-close]')?.focus?.();
            document.addEventListener('keydown', this._onSheetKey);
        }
    },

    closeSheet() {
        return window.navStack?.requestClose?.('modal', 'themeSheet') || this.closeSheetInternal();
    },

    closeSheetInternal() {
        const sheet = document.getElementById('themeSheet');
        if (!sheet) return true;
        sheet.classList.add('hidden');
        sheet.setAttribute('aria-hidden', 'true');
        if (window.focusTrap?.release) {
            window.focusTrap.release();
        } else {
            document.removeEventListener('keydown', this._onSheetKey);
        }
        return true;
    },

    _onSheetKey(e) {
        if (e.key === 'Escape') theme.closeSheet();
    },

    _syncDot() {
        const dot = document.querySelector('.theme-trigger .theme-dot');
        if (!dot) return;
        dot.style.background = 'var(--md-sys-primary)';
    }
};

try { window.theme = theme; } catch {}
