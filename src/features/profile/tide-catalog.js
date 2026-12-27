import { resolveProfileView } from './tide-route.js';
import { activeHistory, countSessions, parseDay, periodStats } from '../records/index.js';

// Settings Studio indexes controls, not the contents of private forms.
const row = (id, title, caption, icon, route, keywords, tone = '') => ({
    id, title, caption, icon, route, keywords, tone
});

export const PROFILE_GROUPS = [
    { key: 'A', title: '我的健康', hint: '档案、目标与当前康复处方', items: [
        row('health-profile', '健康档案与身体数据', '基础资料、身体测量、检查与过敏偏好', 'clinical_notes', 'home', '身高 体重 BMI 诊断 复诊 jiankang jk', 'rehab'),
        row('goals', '健康目标与体型', '每周训练目标、体型方案与营养预算', 'monitor_weight', 'weightloss', '减脂 增肌 周数 目标日期 mby'),
        row('prescriptions', '康复处方', '自然语言录入、确认剂量、观察与停做', 'shield', 'home', '复诊 周处方 rx r8 r9 kfcf', 'rehab')
    ] },
    { key: 'B', title: '训练资源', hint: '与训练共用动作与方案', items: [
        row('actions', '动作库与历史关联', '普通动作、康复处方动作与 DoseV2', 'exercise', 'library', '剂量 dongzuo dz'),
        row('routines', '训练方案库', '方案维护、完整剂量保存与加载草稿', 'library_books', 'library', '模板 训练计划 fangan'),
        row('equipment', '器材与日程偏好', '可用器材、训练阶段与放松模式', 'tune', 'library', 'qicai qc')
    ] },
    { key: 'C', title: 'AI 与智能服务', hint: '供应商、功能模型与安全凭据', items: [
        row('ai-overview', 'AI 设置总览', '连接、默认模型、覆盖与用量入口', 'auto_awesome', 'ai', '教练'),
        row('ai-providers', '供应商与模型缓存', '配置连接并管理模型，凭据默认遮蔽', 'lock', 'ai', 'openai responses claude gemini acp api 地址 gongyingshang gys'),
        row('ai-tasks', '功能模型与任务路由', '全局默认、独立覆盖、回退与推理档位', 'account_tree', 'ai', '15 深度 timeout 超时 gnmxl'),
        row('ai-search', '联网检索服务', '查看和配置允许使用的搜索服务', 'search', 'ai', 'tavily brave searxng sousuo ss'),
        row('ai-prompts', 'Prompt 模板与回复偏好', '管理模板、导入导出与重试策略', 'edit_note', 'ai', '提示词 moban mb'),
        row('ai-usage', 'AI 用量与费用', '查看近期调用、Token 与用量记录', 'monitoring', 'ai', '次数 yongliang yl')
    ] },
    { key: 'D', title: '外观与体验', hint: '共用主题、语音和动效偏好', items: [
        row('appearance', '主题与外观', '6 套主题、明暗独立 6 色源、材质与命名方案', 'palette', 'home', '颜色 配色 暗色 夜间 zhuti zt'),
        row('voice', '训练语音与偏好', '语速、语音来源、在线缓存与播报', 'record_voice_over', 'home', 'audio web speech legado yuyin yy')
    ] },
    { key: 'E', title: '数据与同步', hint: '数据归属与可核查恢复', items: [
        row('sync', '云端同步与诊断', '仅本地、WebDAV/S3、失败队列与旧空间隔离', 'cloud_sync', 'sync', '离线 tongbu tb'),
        row('backup', '备份、导入导出与加密 AI 同步', '检查备份、导出文件和导出/导入加密配置', 'backup', 'sync', 'json gzip csv 快照 恢复 beifen bf')
    ] },
    { key: 'F', title: '系统', hint: '更新、实验开关与调试', items: [
        row('system', '实验功能与系统', '更新、PWA 安装、蓝牙体重秤与诊断', 'settings', 'experiments', '小米 acp 调试 版本 xitong xt')
    ] }
];

const textKey = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
export const PROFILE_ENTRIES = new Map(PROFILE_GROUPS.flatMap(({ key, title, items }) => {
    const group = title;
    return items.map(item => [item.id, {
        ...item, group, groupKey: key, searchText: textKey([item.title, item.caption, group, item.keywords].join(' '))
    }]);
}));

export function searchProfileSettings(query) {
    const terms = textKey(query).slice(0, 100).split(/\s+/).filter(Boolean);
    return terms.length ? [...PROFILE_ENTRIES.values()]
        .filter(item => terms.every(term => item.searchText.includes(term))) : [];
}

export function sectionForLegacy(data) {
    const route = resolveProfileView(data);
    if (route === 'library') {
        const view = data.getLibraryPreference?.('libraryView') ?? data.db?.libraryView;
        return view === 'routines' ? 'routines' : view === 'prescriptionActions' ? 'prescription-actions' : 'actions';
    }
    return { weightloss: 'goals', ai: 'ai-overview', sync: 'sync', experiments: 'system' }[route] || 'home';
}

const realNumber = value => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
};
const only = value => Array.isArray(value) ? value : [];
const live = (data, value) => data.activeRecords?.(only(value)) || only(value).filter(row => row && !row.deleted);
const listWords = words => only(words).map(word => String(word || '').trim()).filter(Boolean);

// Compute the old dashboard's history summary only in health detail.
export function profileTrainingSummary(data, host) {
    const today = data.logicalDateKey?.() || '';
    const history = activeHistory(data);
    let plan = null;
    let pain = null;
    let latestAt = -Infinity;
    for (const row of live(data, data.db?.dailyPlans)) {
        if (row.date && (!today || row.date <= today) && (!plan || row.date > plan.date)) plan = row;
        for (const action of only(row.items)) {
            const score = Number(action?.feedback?.painScore);
            const stamp = Number(action?.feedback?.doneAt || action?.updatedAt || row.updatedAt || 0);
            if (action?.feedback?.painScore != null && Number.isFinite(score) && stamp >= latestAt) {
                pain = score;
                latestAt = stamp;
            }
        }
    }
    const goalLabel = {
        rehab: '恢复训练', bulk: '力量增强', cut: '减脂训练', maintenance: '维持训练',
        custom: plan?.title || '自定义训练'
    }[plan?.type];
    let raw;
    try { raw = data.recoveryIndex?.(data.db) ?? host.planAnalytics?.recoveryIndex?.(data.db); } catch {}
    const recovery = raw == null || !Number.isFinite(Number(raw)) ? '数据不足' : raw >= 80 ? '良好' : raw >= 60 ? '稳定' : '需调整';
    return {
        goalLabel, recovery, pain,
        total: countSessions(history),
        weekDone: periodStats(history, parseDay(today) || new Date(), 'week').count,
        weekGoal: Number(data.db?.health?.weeklyGoalSessions) || 5
    };
}

export function profileIdentity(data, host) {
    const db = data.db || {};
    const health = db.health || {};
    const profile = health.profile || {};
    const old = db.profile || {};
    const today = data.logicalDateKey?.() || '';
    const weights = live(data, health.weights).filter(item => realNumber(item.weight)).sort((a, b) =>
        String(b.date || '').localeCompare(String(a.date || '')) ||
        Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)
    );
    const latest = weights[0];
    const height = realNumber(health.height ?? profile.heightCm ?? old.height ?? old.heightCm);
    const weight = realNumber(latest?.weight);
    const prescriptions = live(data, health.rehabWeekly).filter(week => typeof week.weekStart === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(week.weekStart) && (!today || week.weekStart <= today)).sort((a, b) =>
        b.weekStart.localeCompare(a.weekStart) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
    );
    const rx = prescriptions[0] || null;
    const cfg = data.cfg || {};
    const peers = only(host.ai?.cfg?.profiles || db.aiProfiles).filter(item => item && !item.archived);
    const activePeers = peers.filter(item => item.enabled !== false);
    const goals = only(health.trainingGoals).filter(item => item?.enabled && !item.paused);
    const intent = (Array.isArray(health.bodyGoalDrafts) ? health.bodyGoalDrafts : [])
        .find(row => row?.id === (health.goalType || 'loss') && !row.deleted)?.intent;
    const draftGoal = health.dietGoal?.goalType;
    const goalLabel = goals.map(item => item.label || item.title).filter(Boolean).join(' · ') ||
        ({ gain: '已设增肌营养目标', loss: '已设减脂营养目标', maintain: '已设维持营养目标' })[draftGoal] ||
        (health.dietGoal?.dailyCal ? '已设营养预算' : intent ? '已保存个人期望目标' : '尚未设置健康目标');
    const stage = ({
        acute: '急性', recovery: '恢复', maintenance: '维持',
        rehab: '康复', progression: '进阶', adapt: '适应'
    })[db.planPrefs?.stage];
    const themeMode = ({ light: '浅色', dark: '深色', auto: '跟随系统' })[host.theme?.cfg?.colorMode] || '跟随系统';
    const syncMode = cfg.mode === 's3' ? 'S3' : cfg.mode === 'webdav' ? 'WebDAV' : '';
    const syncLabel = syncMode ? syncMode + (cfg.solSyncSpace==='append-only-v3'&&cfg.mode==='s3'?' · 兼容同步（预览）':cfg.solSyncSpace === 'isolated-v2' ? ' · 独立同步空间' : ' · 旧空间只读') : '仅本地保存';
    const name = String(profile.name || old.name || '').trim();
    return {
        name: name || '未命名档案', initial: [...name][0] || '我',
        weight, weightDate: latest?.date || '', height, bmi: height && weight ? (weight / (height / 100) ** 2).toFixed(1) : '',
        weightLabel: weight ? weight.toFixed(1) + ' kg' : '', heightLabel: height ? height + ' cm' : '',
        rx, prescriptions, week: rx?.weekStart || '', rxVersion: String(rx?.rxVersion || rx?.prescriptionVersion || ''),
        conditions: live(data, profile.conditions), exams: live(data, profile.examResults), allergies: listWords(profile.allergies),
        equipment: listWords(profile.preferences?.equipment), sports: listWords(profile.preferences?.sports),
        age: realNumber(profile.age), pulse: realNumber(profile.vitals?.restingHR),
        actions: live(data, db.actions).filter(item => !item.archived).length,
        routines: live(data, db.routines).filter(item => !item.archived).length,
        goalCount: goals.length,
        goalLabel: goalLabel + (stage ? ' · 阶段：' + stage + '期' : ''),
        peers: peers.length, activePeers: activePeers.length,
        overrides: Object.keys(db.aiTaskRoutes || host.ai?.cfg?.taskRoutes || {}).length,
        themeMode, syncLabel, offline: host.navigator?.onLine === false, syncMode: syncMode || '仅本地'
    };
}
