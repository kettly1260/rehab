const opening = new WeakSet();
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function recordedPain(plans) {
    let last = null;
    let at = -Infinity;
    for (const plan of plans || []) for (const item of plan?.items || []) {
        const value = item?.feedback?.painScore;
        if (item?.deleted || item?.deletedAt || value == null || value === '') continue;
        const number = Number(value);
        const time = Number(item.feedback.doneAt || item.updatedAt || plan.updatedAt || 0);
        if (Number.isFinite(number) && number >= 0 && number <= 10 && time >= at) {
            at = time;
            last = number;
        }
    }
    return last;
}

function machineState(value, yes, no) {
    return value === true ? yes : value === false ? no : '未能检测';
}

/**
 * Read-only preparation owned by Workout. Current data is read after the
 * shared focus trap is ready; no draft, training state or exercise log is written.
 * @param {{view:any, trigger:HTMLButtonElement, current:()=>boolean, getRows:()=>any[]}} options
 */
export async function openWorkoutPreparation({ view, trigger, current, getRows }) {
    const { host, root } = view;
    const data = host.data;
    const canOpen = () => current() && !data?._activeModalEl && host.navStack?.top?.()?.type !== 'modal';
    if (opening.has(root) || !canOpen() || typeof data?._openModal !== 'function') return false;
    opening.add(root);
    try {
        if (!host.focusTrap?.trap && typeof data.ensureFocusTrapReady === 'function') {
            const ready = await data.ensureFocusTrapReady();
            if (!ready || !canOpen()) return false;
        }
        if (!canOpen()) return false;
        const model = view.model || {};
        const cardio = model.source === 'cardio' ? host.cardio?.currentPlan?.() : null;
        const rows = cardio ? [] : getRows().filter((item) => !['done', 'skipped'].includes(item.status));
        const title = cardio ? cardio.name : model.source === 'plan' ? model.selectedPlanTitle : '自由训练';
        const count = cardio ? (cardio.target > 0 ? `目标 ${cardio.target} 分钟` : '未设时间目标') : `${rows.length} 项待执行`;
        const equipment = new Set();
        for (const item of rows) {
            const values = [item.gear, item.equipment, item.spec?.gear, item.spec?.equipment].flat();
            for (const entry of values) {
                if (typeof entry === 'string' && entry.trim()) {
                    const label = entry.trim();
                    equipment.add(['none', 'bodyweight', '无'].includes(label) ? '自重／无需额外器械' : label);
                }
            }
            if (equipment.size >= 8) break;
        }
        const pain = recordedPain(model.todayPlans);
        let recovery;
        try {
            recovery = typeof data.recoveryIndex === 'function' ? data.recoveryIndex(data.db)
                : host.planAnalytics?.recoveryIndex?.(data.db);
        } catch {}
        const capabilities = host.workoutReadiness?.available?.() || {};
        const info = [
            ['恢复指数', Number.isFinite(recovery) ? `${Math.round(recovery)} / 100` : '暂无可计算记录'],
            ['今日已记疼痛', pain === null ? '未记录' : `${pain} / 10`],
            ['所需器械（已填）', [...equipment].slice(0, 8).join(' · ') || '未记录']
        ].map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('');
        const checks = [
            ['屏幕常亮', machineState(capabilities.wakeLock, '设备支持', '设备不支持')],
            ['画中画', machineState(capabilities.pip, '设备支持', '设备不支持')],
            ['通知栏控制', machineState(capabilities.mediaSession, '设备支持', '设备不支持')],
            ['离线缓存', machineState(capabilities.serviceWorker, '缓存已接管', '缓存尚未接管')]
        ].map(([label, value]) => `<li><span>${esc(label)}</span><strong>${esc(value)}</strong></li>`).join('');
        trigger.focus({ preventScroll: true });
        return await data._openModal({
            title: '训练准备与体感',
            icon: 'shield',
            bodyHtml: `<div class="tw-prepare-sheet">
                <section class="tw-prepare-overview" aria-label="当前训练">
                    <span>当前训练</span><strong>${esc(title || '训练清单')}</strong><span>${esc(count)}</span>
                </section>
                <dl class="tw-prepare-metrics">${info}</dl>
                <h3>设备与离线能力</h3><ul class="tw-prepare-checks">${checks}</ul>
                <p class="tw-prepare-note">这里只核对已有记录。开始训练仍使用当前剂量与有效处方校验。</p>
            </div>`,
            actionsHtml: '<button type="button" class="md-btn md-btn-tonal" data-modal-close>返回训练</button>',
            onMount: (modal) => {
                modal.classList.add('tw-prepare-overlay');
                modal.setAttribute('aria-label', '训练准备与体感');
            }
        });
    } finally {
        opening.delete(root);
    }
}
