// One editable plan feeds both start controls, the live timer, and final calibration.
function activeWeek(data) {
    const today = data.logicalDateKey?.();
    if (!today) return;
    return (data.db.health?.rehabWeekly || []).filter(w => w && !w.deleted && !w.deletedAt &&
        /^\d{4}-\d{2}-\d{2}$/.test(w.weekStart) && w.weekStart <= today)
        .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.updatedAt - a.updatedAt)[0];
}

function prescription(view, name) {
    const { host, root } = view;
    const week = activeWeek(host.data);
    const link = root.querySelector('[data-tw="rx"]');
    link.hidden = !week;
    if (week) link.querySelector('span').textContent = '康复处方 ' + (week.rxVersion || week.prescriptionVersion || week.weekStart);
    // A name match alone is not authority to give new medical advice.
    const matches = (week?.actions || []).filter(row => row && !row.deleted && !row.deletedAt && row.name === name);
    const item = matches.length === 1 && matches[0];
    const panel = root.querySelector('.tw-cardio-rx');
    panel.replaceChildren();
    panel.hidden = !item || item.needsReview || !['continued', 'progressed', 'new'].includes(item.status)
        || !(item.note || item.dosage);
    if (!panel.hidden) {
        const title = root.ownerDocument.createElement('strong');
        title.textContent = '康复处方 · ' + name;
        const note = root.ownerDocument.createElement('small');
        note.textContent = [item.dosage, item.note].filter(Boolean).join(' · ');
        panel.append(title, note);
    }
}

function metrics(view) {
    const { root, host } = view;
    const box = root.querySelector('#twCardio');
    const valid = !box.querySelector('input:invalid');
    const plan = host.cardio.currentPlan();
    const kcal = valid ? Math.round(host.cardioPure.calcCalories(plan.met, plan.weight, plan.target)) + ' kcal' : '—';
    view.text('duration', valid ? '目标 ' + plan.target + ' 分钟' : '请核对参数');
    root.querySelector('[data-tw="progress"] span').textContent = plan.name + ' · ' + kcal;
    const values = box.querySelectorAll('.tw-cardio-metrics strong');
    values[0].textContent = Number(plan.met.toFixed(1)) === plan.met ? plan.met.toFixed(1) : String(plan.met);
    values[1].textContent = kcal;
    const start = box.querySelector('.tw-start-cardio');
    start.hidden = view.active || view.state.status === 'resume';
    start.disabled = !valid;
    start.lastElementChild.textContent = '开始 ' + plan.name;
    return valid;
}

function connect(view, box) {
    const { host } = view;
    const source = box.querySelector('#cardioType');
    box.addEventListener('click', event => {
        if (view.active || host.cardio._isStarting) return;
        if (event.target.closest('.tw-start-cardio')) {
            view.old.play.click();
            return;
        }
        const chip = event.target.closest('[data-tw-cardio]');
        if (!chip || chip.dataset.twCardio === source.value) return;
        source.value = chip.dataset.twCardio;
        if (!source.value) return renderCardio(view);
        if (metrics(view)) host.cardio.updatePlan();
        renderCardio(view);
    });
    box.addEventListener('input', event => {
        if (view.active || !event.target.matches('input')) return;
        if (metrics(view)) host.cardio.updatePlan();
    });
}

export function renderCardio(view) {
    const { root, host } = view;
    const box = root.querySelector('#twCardio');
    if (!view.cardioBound) {
        connect(view, box);
        view.cardioBound = true;
    }
    host.loadAppCss('65-tide-cardio').catch(error => host.errorBus?.report?.('workout.cardio.css', error));
    const chips = box.querySelector('.tw-chips');
    const source = box.querySelector('#cardioType');
    const entries = Object.entries(host.cardio.typeCatalog());
    const signature = JSON.stringify(entries);
    if (view.cardioSignature !== signature) {
        view.cardioSignature = signature;
        host.cardio.syncTypeSelect(source, source.value);
        chips.replaceChildren(...entries.map(([key, info]) => {
            const chip = root.ownerDocument.createElement('button');
            chip.type = 'button';
            chip.dataset.twCardio = key;
            chip.textContent = info.name;
            return chip;
        }));
    }
    for (const chip of chips.children) {
        chip.setAttribute('aria-pressed', String(chip.dataset.twCardio === source.value));
        chip.disabled = view.active;
    }
    for (const input of box.querySelectorAll('input')) input.disabled = view.active;
    view.text('queueTitle', '低冲击有氧 · ' + entries.length + ' 项 MET');
    metrics(view);
    prescription(view, host.cardio.currentPlan().name);
}
