// Production implementation of Profile E01–E22. Only the named swatches
// belong to this editor; the active palette is saved by the existing owner.
import { presets, roles, groups, isColor } from './tide-palette.js';

const labels = ['底色', '表面', '内衬', '文字', '主色', '辅色'];
const modes = { light: '浅色模式', dark: '深色模式', auto: '跟随系统' };
const ranges = { opacity: ['玻璃透明度', 6, 52, '%'], blur: ['背景模糊', 0, 40, ' px'], chroma: ['色彩浓度', 0, 150, '%'] };
const equivalent = { green: 'forest', blue: 'ocean', teal: 'ocean', amber: 'amber', orange: 'amber', purple: 'lavender', rose: 'lavender' };
const namedKey = 'rehab.tide.v3x.customThemes';
const darkNow = mode => mode === 'dark' || (mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
const message = text => window.toast?.show?.(text, 'info');

function baseOf(saved) {
    if (saved.mode === 'tide' && Object.hasOwn(presets, saved.tide?.id)) return saved.tide;
    const id = equivalent[saved.mode] || 'sage';
    return { ...presets[id], ...(isColor(saved.seed) && ['custom', 'monet'].includes(saved.mode) ? { seed: saved.seed } : {}) };
}

function named() {
    try {
        const rows = JSON.parse(localStorage.getItem(namedKey) || '[]');
        return Array.isArray(rows) ? rows.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string'
            && Object.hasOwn(presets, item.cfg?.id) && isColor(item.cfg.seed) && Object.hasOwn(modes, item.mode)) : [];
    } catch { return []; }
}

/** @template {keyof HTMLElementTagNameMap} Tag @param {Tag} tag */
function node(tag, part = '', text = '') {
    const el = document.createElement(tag);
    if (part) el.className = 'ta-' + part;
    if (text) el.textContent = text;
    return el;
}
function button(text, run, id = '', kind = 'action') {
    const el = node('button', kind, text);
    el.type = 'button';
    el.onclick = run;
    if (id) el.id = id;
    return el;
}
function field(type, id, label) {
    const el = node('input');
    el.type = type;
    el.id = id;
    el.setAttribute('aria-label', label);
    return el;
}
function group(part, ...children) {
    const el = node('div', part);
    el.append(...children);
    return el;
}
function card(title, help, ...items) {
    const block = node('section', 'card');
    block.append(group('heading', node('strong', '', title), node('small', '', help)), ...items);
    return block;
}
function segment(map, prefix, act) {
    return group('segments', ...Object.entries(map).map(([key, label]) => {
        const el = button(label, () => act(key), prefix + key, 'option');
        el.dataset.option = key;
        return el;
    }));
}

export function createAppearance(theme, inDialog, close) {
    const win = /** @type {any} */ (window);
    const body = node('div', 'studio');
    body.dataset.tideAppearance = '';
    let draft, prompt, failed = false;
    const view = () => draft || theme.cfg;
    const current = () => baseOf(view());
    const customId = () => view().activeCustomId || null;
    const media = () => darkNow(view().colorMode) ? 'dark' : 'light';
    const variants = () => view().tideLibrary || {};
    const variant = id => variants()[id]?.id === id ? variants()[id] : presets[id];
    const activeName = () => named().find(item => item.id === customId())?.name || current().name;
    const focus = element => element?.focus({ preventScroll: true });
    const project = (cfg, colorMode = view().colorMode, id = customId()) => ({
        ...theme.cfg, mode: 'tide', seed: cfg.seed, colorMode, tide: cfg, activeCustomId: id,
        tideLibrary: id ? variants() : { ...variants(), [cfg.id]: cfg }
    });
    function apply(cfg, mode = view().colorMode, id = customId()) {
        failed = false;
        draft = project(cfg, mode, id);
        theme.paint(draft, true);
    }
    function cancel() {
        if (!draft) return;
        draft = null;
        failed = false;
        theme.paint(theme.cfg, true);
    }
    /** @param {any[]|null} library */
    function commit(next, library = null) {
        const before = theme.cfg;
        let old;
        try {
            if (library) {
                old = localStorage.getItem(namedKey);
                localStorage.setItem(namedKey, JSON.stringify(library));
            }
            if (next) {
                theme.cfg = next;
                theme.persist();
            }
        } catch {
            theme.cfg = before;
            if (library && old !== undefined) {
                try {
                    if (old === null) localStorage.removeItem(namedKey);
                    else localStorage.setItem(namedKey, old);
                } catch { /* Preserve the preview for a retry. */ }
            }
            failed = true;
            refresh();
            message('主题未能保存，请检查本机可用空间后重试。');
            return false;
        }
        failed = false;
        if (next) {
            draft = null;
            theme.paint(next, true);
        } else refresh();
        return true;
    }
    function save() {
        if (!draft) return;
        const id = customId(), cfg = current();
        const updated = id && named().map(row => row.id === id
            ? { ...row, cfg, mode: draft.colorMode, basePresetId: cfg.id, updatedAt: Date.now() } : row);
        if (id && !updated.some(item => item.id === id)) return message('命名主题已被删除，请另存为新的主题。');
        if (!commit(draft, updated)) return;
        if (inDialog()) close();
        else focus(globalEditor);
        message('已保存主题「' + activeName() + '」');
    }
    function ask(title, ...controls) {
        if (prompt) return;
        const p = node('dialog', 'prompt');
        p.setAttribute('aria-label', title);
        p.append(node('strong', '', title), ...controls);
        document.body.append(p);
        const dismiss = () => {
            p.close();
            p.remove();
            prompt = null;
            refresh();
            return true;
        };
        const exit = () => window.navStack?.requestClose?.('modal', 'tideAppearanceGuard') || dismiss();
        prompt = { dismiss, exit };
        p.oncancel = e => { e.preventDefault(); exit(); };
        p.showModal();
        window.navStack?.open?.('modal', 'tideAppearanceGuard', dismiss);
    }

    const state = node('strong');
    state.setAttribute('role', 'status');
    const notice = node('small');
    const globalEditor = button('打开全局调色悬浮窗', event => theme.openSheet(event.currentTarget), 'pfThemeOpenDialogBtn', 'outline');
    const undo = button('取消预览并还原', () => {
        cancel();
        if (inDialog()) close();
        else focus(globalEditor);
    }, 'pfThemeCancelBtn');
    const submit = button('保存主题', save, 'pfThemeSaveBtn', 'primary');
    const tx = group('card', group('heading', state, notice), group('actions', globalEditor, undo, submit));
    const modeBar = segment(modes, 'pfThemeMode_', key => apply(current(), key));
    const tiles = group('swatches');
    for (const [id, preset] of Object.entries(presets)) {
        const swatch = button('', () => apply(variant(id), view().colorMode, null), 'pfThemePreset_' + id, 'swatch');
        swatch.dataset.preset = id;
        const stripes = node('i', 'stripes');
        stripes.setAttribute('aria-hidden', 'true');
        stripes.append(...roles.map(() => node('b')));
        swatch.append(stripes, node('span', '', preset.name));
        tiles.append(swatch);
    }
    body.append(tx, card('主题预设与明暗模式', '切换预设时保留各自曾经保存的个性化覆盖；浅/深模式各自独立调色', modeBar, tiles));

    const wells = group('wells');
    const colors = roles.map((key, index) => {
        const input = field('color', 'pfThemeWell_' + key, labels[index]);
        input.onchange = () => {
            const mode = media(), cfg = current();
            apply({ ...cfg, [mode]: { ...cfg[mode], [key]: input.value } });
        };
        const label = node('label', 'well');
        label.append(input, node('span', '', labels[index]));
        wells.append(label);
        return input;
    });
    function changeSeed(value) {
        const cfg = current();
        const seed = value.toLowerCase();
        if (!isColor(seed)) { message('请输入 6 位十六进制颜色。'); refresh(); return; }
        const replace = keep => {
            const next = { ...cfg, seed };
            if (keep) next[media()] = { ...cfg[media()], seed };
            else { delete next.light; delete next.dark; }
            prompt?.exit();
            apply(next);
        };
        if (!cfg.light && !cfg.dark) return replace(false);
        ask('保护手工色板确认',
            node('small', '', '已微调独立色源。按主色重算将替换明暗两套色板。'),
            group('actions',
                button('仅改主色并保留手工 6 色', () => replace(true), '', 'outline'),
                button('重新生成完整协调色板', () => replace(false), '', 'primary'),
                button('取消不修改', () => prompt.exit())));
    }
    const seed = field('color', 'pfThemeSeedPicker', '选择主色种子');
    seed.onchange = () => changeSeed(seed.value);
    const hex = field('text', 'pfThemeSeedHex', '主色十六进制');
    hex.maxLength = 7;
    hex.spellcheck = false;
    const requestSeed = () => changeSeed('#' + hex.value.trim().replace(/^#/, ''));
    hex.onchange = requestSeed;
    const row = group('seed', '主色自动配色', seed, hex, button('按主色协调重算', requestSeed, 'pfThemeApplySeedBtn'));
    const tuning = group('tuning');
    const sliders = Object.entries(ranges).map(([key, [name, min, max, unit]]) => {
        const label = node('label', 'range');
        const control = field('range', 'pfThemeRange_' + key, name);
        control.min = String(min);
        control.max = String(max);
        const out = node('output');
        const update = () => { out.textContent = control.value + unit; };
        control.oninput = update;
        control.onchange = () => apply({ ...current(), [key]: key === 'opacity' ? 100 - Number(control.value) : Number(control.value) });
        label.append(node('span', '', String(name)), control, out);
        tuning.append(label);
        return cfg => {
            control.value = String(key === 'opacity' ? 100 - cfg.opacity : cfg[key]);
            update();
        };
    });
    const reset = button('', () => apply(presets[current().id], view().colorMode, null), 'pfThemeResetPresetBtn');
    const editor = card('', '点击下方任意色块仅调整当前明暗模式；修改主色如存在手工微调会弹窗保护', wells, row, tuning, reset);
    body.append(editor);
    // Local design samples, never queries into the user's records.
    const grid = group('samples');
    const sampleName = node('small');
    for (const [title, sample, label] of [
        ['今日 Today', '剩余 18 分钟', '开始训练'], ['训练 Workout', '3 组 × 12 次', '下一项'],
        ['记录 Records', '69.9 kg · 趋势稳定', '记一笔'], ['AI Coach', '已参照 R8 与记录', '发送问题'],
        ['我的 Profile', '', '已保存'], ['周计划预览', '多目标周排程样本', '排程预览']
    ]) grid.append(group('sample', group('sampleBody', node('strong', '', title),
        sample ? node('small', '', sample) : sampleName), node('span', 'cta', label)));
    const semantics = group('actions');
    for (const [key, name] of Object.entries({ rehab: '康复', strength: '力量', cardio: '有氧', fatloss: '减脂',
        success: '正常/通过', warning: '观察/提示', error: '错误', stop: '明确停做' })) {
        const mark = node('span', 'badge', name);
        mark.style.color = 'var(--tide-' + key + ')';
        semantics.append(mark);
    }
    body.append(card('六模块联动预览与业务语义色保护', '以下为配色样例，不读取真实训练与健康资料。业务语义色独立校准。',
        grid, semantics, button('打开全屏 6 模块矩阵预览 ↗', () => ask('六模块配色预览', grid.cloneNode(true),
            semantics.cloneNode(true), button('返回编辑', () => prompt.exit())), '', 'outline')));

    const nameInput = field('text', 'pfCustomThemeNameInp', '自定义主题名称');
    nameInput.maxLength = 32;
    nameInput.placeholder = '输入主题名称（如：我的低饱和海洋）';
    function add(name, cfg, mode) {
        if (!name.trim()) { message('请输入主题名称'); return false; }
        return commit(null, [{ id: 'ct-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
            name: name.trim().slice(0, 32), cfg, mode, basePresetId: cfg.id, updatedAt: Date.now() }, ...named()]);
    }
    const list = group('list');
    let signature;
    function updateList() {
        const rows = named();
        const next = JSON.stringify([customId(), rows]);
        if (signature === next) return;
        signature = next;
        list.replaceChildren();
        if (!rows.length) list.append(node('small', '', '暂无已保存的独立命名主题。'));
        for (const row of rows) {
            const { id, name, cfg, mode } = row;
            const active = customId() === id;
            const applyNamed = button(active ? '已激活' : '应用', () => {
                commit({ ...project(cfg, mode, id), tideLibrary: theme.cfg.tideLibrary || {} });
            }, 'pfCustomThemeApply_' + id, 'outline');
            applyNamed.disabled = active;
            const rename = button('重命名', () => {
                const input = field('text', 'pfRenameThemeInp', '主题名称');
                input.value = name;
                input.maxLength = 32;
                ask('重命名自定义主题：' + name, input, group('actions',
                    button('取消', () => prompt.exit()), button('保存名称', () => {
                        if (!input.value.trim()) { message('名称不能为空'); return; }
                        if (commit(null, named().map(item => item.id === id
                            ? { ...item, name: input.value.trim(), updatedAt: Date.now() } : item))) prompt.exit();
                    }, 'pfRenameThemeSaveBtn', 'primary')));
            }, 'pfCustomThemeRename_' + id);
            const duplicate = button('复制', () => add(name + ' 副本', cfg, mode), 'pfCustomThemeDup_' + id);
            const remove = button('删除', () => {
                const saved = theme.cfg;
                const fallback = saved.tideLibrary?.[cfg.id] || presets[cfg.id];
                const restore = saved.activeCustomId === id
                    ? { ...saved, tide: fallback, activeCustomId: null, seed: fallback.seed } : null;
                commit(restore, named().filter(item => item.id !== id));
            }, 'pfCustomThemeDel_' + id, 'danger');
            list.append(group('saved', group('heading', node('strong', '', name), node('small', '',
                '基底预设：' + presets[cfg.id].name + ' · ' + (active ? '当前使用' : modes[mode]))),
            group('actions', applyNamed, rename, duplicate, remove)));
        }
    }
    body.append(card('我的自定义命名主题', '仅保存在此设备，不改写原预设。', group('actions', nameInput,
        button('保存为我的主题', () => {
            if (add(nameInput.value, current(), view().colorMode)) nameInput.value = '';
        }, 'pfSaveCustomThemeBtn', 'primary')), list));

    const extras = node('details', 'card');
    const effects = segment({ full: '完整', balanced: '平衡', economy: '节能' }, 'pfEffects_', mode => {
        win.rehabV7?.effects?.setMode(mode);
        refresh();
    });
    for (const child of effects.querySelectorAll('button')) child.dataset.v7EffectsMode = child.dataset.option;
    const haptics = field('checkbox', 'hapticsEnabled', 'Android 振动反馈');
    const hapticLabel = node('label', 'actions');
    hapticLabel.append(haptics, 'Android 振动反馈');
    const locale = node('select');
    locale.id = 'localeSelectSheet';
    locale.setAttribute('aria-label', '语言');
    for (const [id, name] of [['auto', 'Auto'], ['zh-CN', '中文'], ['en-US', 'en-US']]) locale.add(new Option(name, id));
    locale.value = win.i18n?.currentLocale || 'auto';
    locale.onchange = () => win.i18n?.setLocale(locale.value);
    extras.append(node('summary', '', '经典主色与设备偏好'), button('按时段取色', () => changeSeed(theme.pickMonetSeed()), 'pfThemeMonet'),
        group('actions', ...Object.entries({ blue: '蓝', purple: '紫', green: '绿', amber: '琥珀', rose: '玫瑰', teal: '青绿', orange: '橙' })
            .map(([key, name]) => button(name, () => changeSeed(theme.presets[key])))),
        node('small', '', '以下设备偏好独立生效，不随配色预览撤销。'), effects, hapticLabel, locale);
    body.append(extras);
    function refresh() {
        const cfg = current(), mode = view().colorMode, dark = darkNow(mode);
        const name = activeName(), target = customId() ? '自定义主题' : '预设';
        tx.dataset.draft = String(!!draft);
        state.textContent = failed ? '主题未能保存，预览仍保留。'
            : draft ? '正在预览' + target + '：' + name + '（未保存）'
                : view().mode !== 'tide' ? '当前沿用经典配色 · 适配预设：' + name : '当前启用' + target + '：' + name;
        notice.textContent = draft ? '当前画面变化仅作实时预览，尚未写入持久化配置。取消可无损恢复原主题。'
            : '所有变更均通过预览草稿隔离，支持 6 套预设与自定义命名主题相互独立保存。';
        undo.hidden = submit.hidden = !draft;
        globalEditor.hidden = !!draft || inDialog();
        for (const tile of tiles.querySelectorAll('button')) {
            const id = tile.dataset.preset || '';
            const selected = !customId() && cfg.id === id;
            tile.setAttribute('aria-pressed', String(selected));
            const swatch = groups(selected ? cfg : variant(id), dark);
            tile.querySelectorAll('b').forEach((stripe, i) => { stripe.style.backgroundColor = swatch[roles[i]]; });
        }
        for (const bar of [modeBar, effects]) {
            const selected = bar === modeBar ? mode : document.documentElement.dataset.v7Effects;
            for (const option of bar.querySelectorAll('button')) option.setAttribute('aria-pressed', String(option.dataset.option === selected));
        }
        const displayed = groups(cfg, dark);
        const caption = dark ? '深色' : '浅色';
        colors.forEach((input, i) => {
            input.value = displayed[roles[i]];
            input.setAttribute('aria-label', caption + labels[i] + '颜色');
            input.title = labels[i] + ' ' + input.value.toUpperCase();
        });
        seed.value = cfg.seed;
        hex.value = cfg.seed.toUpperCase();
        sliders.forEach(update => update(cfg));
        const title = editor.querySelector('strong');
        if (title) title.textContent = '六色源独立编辑（当前：' + caption + '色组）';
        reset.textContent = '恢复「' + cfg.name + '」出厂预设';
        sampleName.textContent = name + ' · 实底列表';
        updateList();
        win.haptics?.syncToggle?.();
    }
    return {
        body, refresh, cancel, save,
        get draft() { return draft; },
        preview(patch) {
            if (patch.mode && isColor(patch.seed)) changeSeed(patch.seed);
            else apply(current(), patch.colorMode || view().colorMode);
        },
        sync(next) {
            if (next === theme.cfg) draft = null;
            refresh();
        },
        dispose() {
            if (prompt) {
                prompt.dismiss();
                window.navStack?.popType?.('modal', 'tideAppearanceGuard');
            }
            cancel();
            body.remove();
        }
    };
}
