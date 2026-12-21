import { createTrainingSheet, nodes } from './tide-training-sheet.js';

export function openWorkoutInfo({ view, button, type, content, allowed }) {
    const { host, root } = view;
    if (!allowed() || root.ownerDocument.querySelector('dialog[open]')) return;
    const make = nodes(root.ownerDocument);
    const id = 'tide-workout-info';
    const onHub = type === 'options' || type === 'source' || type === 'history';
    const nav = host.navStack;
    let open = true;
    const remove = () => {
        if (!open) return true;
        open = false;
        sheet.destroy();
        if (view.closeInfo === close) view.closeInfo = undefined;
        if (view.dismissInfo === dismiss) {
            view.dismissInfo = undefined;
            view.infoOnHub = undefined;
        }
        if (allowed() && button?.isConnected) button.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const dismiss = () => {
        remove();
        const top = nav?.top?.();
        if (top?.type === 'modal' && top.id === id) nav.popType?.('modal', id);
    };
    const sheet = createTrainingSheet(root.ownerDocument, 'tw-info-sheet', close);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    if (type === 'queue' || type === 'detail') sheet.dialog.dataset.workoutRunDetail = 'true';
    const note = make('p', 'tw-info-note', content.note || (onHub ? '' : '只读，不改变本次训练。'));
    note.id = 'tideTrainingScope';
    note.hidden = !note.textContent && type === 'options';
    const items = type === 'queue' ? content.items : [];
    sheet.show({
        title: onHub ? content.title : type === 'queue' ? '训练队列 · ' + items.length + ' 项' : '动作要点',
        render(body) {
            body.append(note);
            if (type === 'history') {
                const list = make('ul', 'tw-info-list');
                for (const record of content.records) {
                    const row = make('li', 'tw-info-row');
                    row.append(make('strong', '', record.name), make('small', '', [record.day, record.duration].filter(Boolean).join(' · ')));
                    list.append(row);
                }
                if (list.childElementCount) body.append(list);
            }
            if (type === 'options' || type === 'history') {
                const box = make('div', 'tw-info-options');
                for (const option of content.options) {
                    const pick = make('button', 'tw-info-option');
                    pick.type = 'button';
                    pick.disabled = Boolean(option.disabled);
                    if (option.current) pick.setAttribute('aria-current', 'true');
                    const copy = make('span', 'tw-info-copy');
                    copy.append(make('strong', '', option.title));
                    if (option.caption) copy.append(make('small', '', option.caption));
                    const symbol = word => {
                        const glyph = make('span', 'material-symbols-rounded', word);
                        glyph.setAttribute('aria-hidden', 'true');
                        return glyph;
                    };
                    if (option.glyph) pick.append(symbol(option.glyph));
                    pick.append(copy, symbol('chevron_right'));
                    pick.onclick = () => {
                        const origin = host.location?.hash;
                        close();
                        const run = () => { if (allowed() && origin === host.location?.hash) option.run(); };
                        if (nav?._suppress) host.setTimeout(run, 140);
                        else run();
                    };
                    box.append(pick);
                }
                body.append(box);
                return;
            }
            if (type === 'source') {
                note.textContent = '训练清单不回写处方；开始训练仍以系统最新有效处方校验为准。';
                if (content.date) body.append(make('p', 'tw-info-note', '生效日期：' + content.date));
                body.append(make('p', 'tw-info-excerpt', content.note || '当前未保存处方原文。'));
                return;
            }
            if (type !== 'queue') {
                if (content.name) body.append(make('h3', 'tw-info-title', content.name));
                body.append(make('p', 'tw-info-excerpt', content.note || '暂无保存的动作备注。'));
                return;
            }
            const list = make('ol', 'tw-info-list');
            for (const [index, item] of items.entries()) {
                const row = make('li', 'tw-info-row');
                const badge = index === content.current ? '当前执行' : '';
                if (badge) row.setAttribute('aria-current', 'step');
                const count = make('span', 'tw-info-num', String(index + 1));
                count.setAttribute('aria-hidden', 'true');
                if (!badge && item.canJump && content.onJump) {
                    const button = make('button', 'tw-info-option');
                    button.type = 'button';
                    button.dataset.twJump = item.itemId;
                    button.append(count, make('strong', '', item.name));
                    button.setAttribute('aria-label', '跳转至 ' + item.name);
                    button.onclick = async () => {
                        if (list.getAttribute('aria-busy') === 'true' || !open || !allowed()) return;
                        list.setAttribute('aria-busy', 'true');
                        try {
                            const result = await content.onJump(item.itemId, () => open && allowed());
                            if (!open) return;
                            if (result?.ok) close();
                            else {
                                note.textContent = result?.message || '未跳转，请重新打开训练队列。';
                                note.setAttribute('role', 'status');
                            }
                        } catch (error) {
                            host.errorBus?.report?.('workout.tide.queue-jump', error);
                            if (open) {
                                note.textContent = '未跳转，请重新打开训练队列。';
                                note.setAttribute('role', 'status');
                            }
                        } finally {
                            list.removeAttribute('aria-busy');
                        }
                    };
                    row.append(button);
                } else {
                    row.append(count, make('strong', '', item.name));
                    if (badge) row.append(make('small', '', badge));
                }
                list.append(row);
            }
            if (items.length) body.append(list);
            else body.append(make('p', 'tw-info-excerpt', '当前没有可显示的动作列表。'));
        }
    });
    nav?.open?.('modal', id, remove);
    view.closeInfo = close;
    view.dismissInfo = dismiss;
    view.infoOnHub = onHub;
}
