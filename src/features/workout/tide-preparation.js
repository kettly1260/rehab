import { preparationFacts, preparationIcon } from './tide-preparation-facts.js';
import { paintPreparationSummary } from './tide-context.js';

const opening = new WeakSet();

/** @param {{view:any, trigger:HTMLButtonElement, current:()=>boolean, getRows:()=>any[]}} options */
export async function openWorkoutPreparation({ view, trigger, current, getRows }) {
    const { host, root } = view;
    const nav = host.navStack;
    const doc = root.ownerDocument;
    const key = 'tide-workout-preparation';
    const canOpen = () => current() && nav?.top()?.type !== 'modal' && !doc.querySelector('dialog[open]');
    if (opening.has(root) || !canOpen()) return false;
    opening.add(root);
    try {
        await host.loadAppCss('65-tide-preparation');
        if (!canOpen()) return false;
        const node = (tag, cls = '', text = '') => {
            const el = doc.createElement(tag);
            if (cls) el.className = cls;
            if (text) el.textContent = text;
            return el;
        };
        const button = (text, cls, click) => {
            const el = node('button', cls, text);
            el.type = 'button';
            el.onclick = click;
            return el;
        };
        const svgIcon = (name) => preparationIcon(doc, name);
        const { pain: recordedPain, gear, statuses, voice } = preparationFacts(view, getRows);
        paintPreparationSummary(view);
        const draft = view.preparationDraft;
        const initialPain = draft.pain ?? recordedPain;

        const sheet = node('dialog', 'tide-workout-preparation');
        const grip = node('div', 'twp-grip');
        grip.append(node('span'));
        const head = node('header');
        const title = node('h2', '', '训练准备与体感');
        title.id = key + '-title';
        sheet.setAttribute('aria-labelledby', title.id);
        const dismiss = () => {
            sheet.close();
            sheet.remove();
            trigger.focus({ preventScroll: true });
            return true;
        };
        const close = () => nav?.requestClose('modal', key) || (nav ? false : dismiss());
        const afterClose = (fn) => {
            if (!close()) return;
            const proceed = () => { if (current()) fn(); };
            if (!nav?._suppress) proceed();
            else host.setTimeout(proceed, 130);
        };
        const x = button('', 'twp-close', close);
        x.setAttribute('aria-label', '关闭');
        x.append(svgIcon('close'));
        head.append(title, x);

        const body = node('div', 'twp-content');
        const label = node('label', 'twp-pain');
        const range = node('input');
        range.type = 'range';
        range.min = '0';
        range.max = '10';
        range.value = String(initialPain ?? 0);
        const value = node('span');
        const hint = node('small');
        const pain = (next) => {
            value.textContent = '疼痛反馈 · ' + (next == null ? '未记录' : next + ' / 10');
            hint.textContent = next == null ? '可先自评，不填则保持未记录。' : '仅用于本次准备，不写入历史。';
            range.setAttribute('aria-valuetext', next == null ? '未记录' : next + ' / 10');
        };
        pain(initialPain);
        range.oninput = () => {
            draft.pain = Number(range.value);
            pain(draft.pain);
            paintPreparationSummary(view);
        };
        label.append(value, range, hint);

        const chips = (names, multi) => {
            const group = node('div', 'twp-chips');
            for (const name of names) {
                const chip = button(name, '', () => {
                    const on = chip.getAttribute('aria-pressed') !== 'true';
                    if (!multi) for (const b of group.children) b.setAttribute('aria-pressed', 'false');
                    chip.setAttribute('aria-pressed', String(on));
                    if (multi) draft.notes = Array.from(group.children).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent);
                    else draft.feel = on ? name : '';
                    paintPreparationSummary(view);
                });
                chip.setAttribute('aria-pressed', String(multi ? draft.notes?.includes(name) === true : draft.feel === name));
                group.append(chip);
            }
            return group;
        };
        const checks = node('ul', 'twp-checks');
        for (const [glyph, name, copy] of statuses) {
            const li = node('li');
            const voiceRow = glyph === 'volume' && typeof voice?.openSettings === 'function';
            const row = voiceRow ? button('', 'twp-row', () => afterClose(() => voice.openSettings())) : node('div', 'twp-row');
            const text = node('div');
            text.append(node('strong', '', name), node('small', '', copy));
            row.append(svgIcon(glyph), text);
            if (voiceRow) row.append(svgIcon('right'));
            else if (copy === '设备支持' || copy === '缓存已接管') row.append(svgIcon('check'));
            li.append(row);
            checks.append(li);
        }
        const play = root.querySelector('#playBtn');
        const start = button('开始训练', 'twp-start', () => afterClose(() => play?.click()));
        start.disabled = !play || play.disabled || play.hidden;
        const form = node('div', 'twp-form');
        form.append(label, node('span', 'twp-feel', '今日体感'), chips(['轻松', '微疲劳', '有不适'], false),
            chips(['睡眠正常', '晨僵', '轻微肿胀', '心情不错'], true),
            node('p', 'twp-gear', '当前范围所需器械：' + (gear || '未记录')));
        body.append(form, checks, start);
        sheet.append(grip, head, body);
        grip.onpointerdown = (event) => {
            const origin = event.clientY;
            grip.setPointerCapture(event.pointerId);
            grip.onpointermove = (move) => { sheet.style.translate = '0 ' + Math.max(0, move.clientY - origin) + 'px'; };
            grip.onlostpointercapture = (end) => {
                grip.onpointermove = null;
                sheet.style.translate = '';
                if (end.clientY - origin > 72) close();
            };
        };
        sheet.oncancel = (event) => { event.preventDefault(); close(); };
        sheet.onclick = (event) => {
            if (event.target !== sheet) return;
            const box = sheet.getBoundingClientRect();
            if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
        };
        doc.body.append(sheet);
        sheet.showModal();
        nav?.open('modal', key, dismiss);
        x.focus({ preventScroll: true });
        return true;
    } finally {
        opening.delete(root);
    }
}
