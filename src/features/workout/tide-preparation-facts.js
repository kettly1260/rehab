const paths = {
    screen: 'M3 5h18v11H3zM6 4v2m12-2v2M9 20h6',
    pip: 'M3 6h18v12H3zM13 12h6v4h-6z',
    volume: 'M4 10v4h3l4 3V7L7 10H4Zm11-1a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11',
    cloud: 'M7 18H6a4.6 4.6 0 0 1-.7-9.2A7 7 0 0 1 19 10a4.3 4.3 0 0 1-1 8h-1m-8-5 2.2 2.2 4-4.3',
    close: 'm5 5 14 14M19 5 5 19', right: 'm9 5 7 7-7 7', check: 'm4.5 12 5 5 10-10'
};

export function preparationIcon(doc, name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('d', paths[name]);
    svg.append(path);
    return svg;
}

function recordedPain(plans) {
    let result = null;
    let latest = -Infinity;
    for (const plan of plans || []) for (const item of plan?.items || []) {
        const value = item?.feedback?.painScore;
        if (item?.deleted || item?.deletedAt || value == null || value === '') continue;
        const time = Number(item.feedback.doneAt || item.updatedAt || plan.updatedAt || 0);
        const number = Number(value);
        if (Number.isFinite(number) && number >= 0 && number <= 10 && time >= latest) {
            latest = time;
            result = number;
        }
    }
    return result;
}

const state = (value, yes, no) => value === true ? yes : value === false ? no : '尚未检测';

export function preparationFacts(view, getRows) {
    const host = view.host;
    const equipment = new Set();
    if (view.model?.source !== 'cardio') for (const item of getRows()) {
        if (['done', 'skipped'].includes(item.status)) continue;
        for (const label of [item.gear, item.equipment, item.spec?.gear, item.spec?.equipment].flat()) {
            if (typeof label !== 'string' || !label.trim()) continue;
            equipment.add(['none', 'bodyweight', '无'].includes(label) ? '自重／无需额外器械' : label.trim());
        }
        if (equipment.size >= 8) break;
    }
    const caps = host.workoutReadiness?.available?.() || {};
    const voice = host.workoutVoice;
    const rate = host.data?.db?.rate;
    return {
        pain: recordedPain(view.model?.todayPlans),
        gear: [...equipment].slice(0, 8).join(' · '),
        voice,
        statuses: [
            ['screen', '屏幕常亮（WakeLock）', state(caps.wakeLock, '设备支持', '设备不支持')],
            ['pip', '画中画（PiP）', state(caps.pip, '设备支持', '设备不支持')],
            ['volume', '语音播报（TTS）', voice ? (Number.isFinite(rate) ? '语速 ' + rate + '× · 点击配置' : '点击配置') : '未加载'],
            ['cloud', '离线缓存', state(caps.serviceWorker, '缓存已接管', '缓存尚未接管')]
        ]
    };
}
