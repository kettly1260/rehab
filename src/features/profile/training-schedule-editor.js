import {
    LOCAL_SCHEDULE_GOALS, readTrainingScheduleSettings, saveTrainingScheduleSettings
} from './training-schedule-settings.js';

/** @param {Window & typeof globalThis} [host] */
export async function openTrainingScheduleEditor(data, host = window) {
    const toast = /** @type {any} */ (host).toast;
    const load = () => {
        try { return readTrainingScheduleSettings(host.localStorage); }
        catch { return { state: 'invalid', revision: null, settings: null }; }
    };
    const snapshot = load();
    if (snapshot.state === 'invalid' || snapshot.revision == null) {
        toast?.show?.('无法读取此设备的训练设置，未覆盖原设置。', 'error');
        return;
    }
    const day = data.logicalDateKey?.() || '';
    const modal = await data._openModal?.({
        title: '训练目标与可用时间',
        bodyHtml: `<form data-sol-settings>
            <p>只保存在此浏览器，不会同步。康复处方和原有周目标不变。</p>
            ${LOCAL_SCHEDULE_GOALS.map(({ id, label }) => `<label class="md-field">${label}
                <select name="${id}"><option value="">未设置</option>
                <option value="active">启用</option><option value="paused">暂停</option></select>
            </label>`).join('')}
            <label class="md-field">安排日期 <input name="date" type="date" required></label>
            <label class="md-field">可用分钟 <input name="minutes" type="number" min="0" max="1440" step="1" placeholder="留空为未设置"></label>
            <label><input name="rest" type="checkbox"> 休息日</label>
            <p role="status" data-sol-settings-status></p>
        </form>`,
        actionsHtml: '<button class="md-btn" type="button" data-modal-close>取消</button><button class="md-btn md-btn-filled" type="submit" form="solLocalScheduleForm">保存此设备设置</button>'
    });
    const form = modal?.querySelector('[data-sol-settings]');
    if (!(form instanceof HTMLFormElement)) return;
    form.id = 'solLocalScheduleForm';
    const dateInput = /** @type {HTMLInputElement} */ (form.elements.namedItem('date'));
    const minutesInput = /** @type {HTMLInputElement} */ (form.elements.namedItem('minutes'));
    const restInput = /** @type {HTMLInputElement} */ (form.elements.namedItem('rest'));
    const status = form.querySelector('[data-sol-settings-status]');
    for (const { id } of LOCAL_SCHEDULE_GOALS) {
        const input = /** @type {HTMLSelectElement} */ (form.elements.namedItem(id));
        input.value = snapshot.settings?.goals.find((goal) => goal.id === id)?.state || '';
    }
    const loadDay = () => {
        const current = snapshot.settings?.availability.find((entry) => entry.date === dateInput.value);
        minutesInput.value = current?.minutes === undefined ? '' : String(current.minutes);
        restInput.checked = current?.rest === true;
    };
    dateInput.value = day;
    loadDay();
    dateInput.addEventListener('change', loadDay);
    let saving = false;
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (saving || !form.reportValidity() || !status) return;
        saving = true;
        const goals = LOCAL_SCHEDULE_GOALS.flatMap(({ id }) => {
            const state = /** @type {HTMLSelectElement} */ (form.elements.namedItem(id)).value;
            return state === 'active' || state === 'paused' ? [{ id, state: /** @type {'active' | 'paused'} */ (state) }] : [];
        });
        const date = dateInput.value;
        const availability = (snapshot.settings?.availability || []).filter((entry) => entry.date !== date);
        if (minutesInput.value !== '' || restInput.checked) availability.push({
            date, ...(minutesInput.value === '' ? {} : { minutes: minutesInput.valueAsNumber }),
            ...(restInput.checked ? { rest: true } : {})
        });
        const result = await saveTrainingScheduleSettings(host.localStorage, host.navigator.locks, snapshot.revision, { goals, availability });
        saving = false;
        if (!form.isConnected) return;
        if (result.ok) {
            data._closeActiveModal?.();
            toast?.show?.('已保存到此设备', 'success');
        } else {
            status.textContent = result.reason === 'stale_revision'
                ? '其他标签页已修改设置。请关闭后重新打开再编辑。'
                : '保存失败，原设置未更改。';
        }
    });
}
