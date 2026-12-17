// Real weight form DOM, constructed in the native Tide dialog in index.html.
/** @param {any} data @param {HTMLDialogElement} modal @param {string|undefined} initialDate */
export function prepareWeightSheet(data, modal, initialDate) {
    const document = modal.ownerDocument;
    const input = id => /** @type {HTMLInputElement} */ (document.getElementById(id));
    const date = input('modalWeightDate'), weight = input('modalWeightValue'), height = input('modalHeight');
    date.value = initialDate || data.logicalDateKey();
    if (!date.value) date.value = data.logicalDateKey();
    weight.value = '';
    input('modalWeightNote').value = '';
    height.value = data.db.health.height || '';
    data._miScaleReading = null;
    data._weightModalGeneration = (data._weightModalGeneration || 0) + 1;
    const expanded = /** @type {HTMLDetailsElement|null} */ (modal.querySelector('#tideWeightDetails'));
    if (expanded) expanded.open = false;
    const enabled = !!data.isMiScaleExperimentEnabled?.();
    const scanBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('miScaleScanBtn'));
    if (scanBtn) {
        scanBtn.hidden = !enabled;
        scanBtn.disabled = false;
    }
    const status = modal.querySelector('#tideWeightScaleStatus');
    if (status) status.textContent = enabled ? '实验已启用。连接后请核对读数再保存。' : '蓝牙读取实验未启用。仍可手动保存体重。';
    const updateBmi = () => {
        const note = modal.querySelector('#tideWeightBmi');
        if (!note) return;
        const cm = Number(height.value), kg = Number(weight.value);
        note.textContent = cm > 0 ? (kg > 0 ? '预计 BMI：' + (kg / ((cm / 100) ** 2)).toFixed(1)
            : '当前身高 ' + cm + ' cm · 填入体重后将显示 BMI')
            : '未设置身高 · 仅保存体重，暂不计算 BMI。';
    };
    const controller = new AbortController();
    const signal = controller.signal;
    modal.querySelector('form')?.addEventListener('submit', event => {
        event.preventDefault();
        if (modal.open) data.addWeight?.();
    }, { signal });
    modal.addEventListener('cancel', event => { event.preventDefault(); data.closeWeightModal(); }, { signal });
    modal.addEventListener('click', event => { if (event.target === modal) data.closeWeightModal(); }, { signal });
    weight.addEventListener('input', () => { data._miScaleReading = null; updateBmi(); }, { signal });
    height.addEventListener('input', updateBmi, { signal });
    updateBmi();
    return controller;
}
