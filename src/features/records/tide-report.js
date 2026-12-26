// The Records studio owns this page; report-panel.js remains the business owner
// for periods, normalization, generation, history, and version operations.
import { shiftRecordsDay } from './snapshot.js';

export async function prepareReportRoom(host, data, current) {
    if (!current()) return false;
    try {
        await Promise.all([host.loadAppCss('66-tide-report'), host.loadAppScript('report-panel')]);
        if (!current()) return false;
        data.refreshModules?.();
        if (typeof data.generateReport !== 'function' || !host.reportMetricsPure) throw new Error('Report runtime missing');
        return true;
    } catch (error) {
        if (current()) throw error;
        return false;
    }
}

export function mountReportRoom({ outlet, host, data, onClose, kind, reportId }) {
    const doc = outlet.ownerDocument;
    const el = (tag, cls = '', text = '') => {
        const node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (text !== '') node.textContent = text;
        return node;
    };
    const btn = (label, cls, onClick) => {
        const node = el('button', cls, label);
        node.type = 'button';
        node.addEventListener('click', onClick);
        return node;
    };
    const stack = (tag, cls, ...children) => {
        const node = el(tag, cls);
        node.append(...children);
        return node;
    };
    const room = el('section', 'tr-report-room');
    const heading = el('h1', '', '阶段报告');
    heading.id = 'tr-report-title';
    heading.tabIndex = -1;
    room.setAttribute('aria-labelledby', heading.id);
    const body = el('div', 'tr-report-inner');
    const notice = el('p', 'tr-report-notice');
    notice.setAttribute('role', 'status');
    room.append(stack('header', 'tr-report-head', heading, btn('返回记录', 'tr-text', onClose)), notice, body);
    const list = () => data.activeRecords(data.db.health.reports || []);
    const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    const periodLabel = value => value === 'monthly' ? '月报' : '周报';
    let pending = false;
    let readingArchive = Boolean(reportId && data.selectWeightReportArchive(reportId));
    if (reportId && !readingArchive) {
        host.toast?.show?.('该归档无法打开，报告没有改动。', 'warn');
        return null;
    }
    if (!readingArchive) data.switchWeightReportKind(kind || 'weekly');

    function showArchive(id) {
        readingArchive = data.selectWeightReportArchive(id);
        if (!readingArchive) return;
        render();
        body.querySelector('h2')?.focus({ preventScroll: true });
    }

    function actionGroup(hasVersion, activeKind, record) {
        const actions = el('div', 'tr-actions tr-report-actions');
        const picker = el('div', 'tr-report-picker');
        picker.dataset.aiTaskPicker = activeKind === 'monthly' ? 'report.weight.monthly' : 'report.weight.weekly';
        const generate = useAi => async () => {
            if (pending) return;
            pending = true;
            notice.textContent = '正在生成阶段报告…';
            const anchor = record?.periodStart && readingArchive && activeKind === 'weekly'
                ? record.periodStart : data.weightReportMetricAnchor(activeKind);
            for (const node of actions.querySelectorAll('button')) node.disabled = true;
            try {
                await data.generateReport(activeKind, anchor, { useAi });
            } catch (error) {
                host.errorBus?.report?.('records.tide.report', error);
                host.toast?.show?.('报告未能生成，原报告保持不变。', 'warn');
            } finally {
                pending = false;
                if (room.isConnected) {
                    notice.textContent = '';
                    render();
                    body.querySelector('.tr-report-actions button')?.focus({ preventScroll: true });
                }
            }
        };
        const aiGenerate = btn(hasVersion ? '重新生成 AI 新版本' : '生成 AI 复盘', 'tr-quick tr-primary', generate(true));
        const offline = btn('生成离线复盘', 'tr-quick', generate(false));
        aiGenerate.disabled = offline.disabled = pending;
        actions.append(aiGenerate, offline);
        return [picker, actions];
    }

    function buildExisting(record, activeKind) {
        const version = host.reportVersionPure.activeVersion(record) || {};
        const ai = version.ai || record.ai || {};
        const m = version.metrics || record.metrics || {};
        const w = m.weight || {}, t = m.training || {}, d = m.diet || {}, c = m.cardio || {};
        const hasTraining = number(t.totalMinutes) && (Number(t.sessions) > 0 || Number(t.totalMinutes) > 0);
        const hasDiet = number(d.avgKcal) && (Number(d.daysLogged) > 0 || (d.daysLogged == null && Number(d.avgKcal) > 0));
        const hasWeight = [w.start, w.end, w.delta].every(number);
        const hasCardio = number(c.totalMinutes) && (Number(c.sessions) > 0 || Number(c.totalMinutes) > 0);
        const weight = hasWeight ? (Number(w.delta) > 0 ? '+' : '') + Number(w.delta).toFixed(2) + ' kg' : '未记录';
        const item = (label, value, description) => stack('div', '', el('dt', '', label), el('dd', '', value), el('small', '', description));
        const ledger = stack('dl', 'tr-report-ledger',
            item('体重变化（统计）', weight, hasWeight ? w.start + ' → ' + w.end + ' kg' : '少于两次测量'),
            item('训练时长', hasTraining ? Math.round(t.totalMinutes) + ' 分' : '未记录', (t.sessions || 0) + ' 次去重会话'),
            item('日均摄入', hasDiet ? Math.round(d.avgKcal) + ' kcal' : '未记录', '有记录 ' + (d.daysLogged || 0) + ' 天'),
            item('有氧时长', hasCardio ? Math.round(c.totalMinutes) + ' 分' : '未记录', (c.sessions || 0) + ' 条有氧记录'));
        const block = (name, badge, content) => stack('section', 'tr-report-block',
            stack('div', 'tr-card-head', el('h3', '', name), el('small', '', badge)), content);
        const source = ai.model === 'offline' ? '离线规则' : ai.model || 'AI';
        const highlight = (Array.isArray(ai.highlights) ? ai.highlights : []).slice(0, 3).map(line =>
            ai.model === 'offline' && !hasDiet && String(line).startsWith('日均摄入') ? '未记录饮食，无法计算日均摄入与蛋白质。' : line);
        const suggestions = (Array.isArray(ai.suggestions) ? ai.suggestions : []).slice(0, 3);
        const bullets = values => stack('ul', '', ...values.map(value => el('li', '', value)));
        const versionIndex = Math.max(0, (record.versions || []).findIndex(v => v.id === record.activeVersionId));
        const versionCount = (record.versions || []).length;
        const again = fn => () => { if (!pending) { fn(); render(); } };
        const prev = btn('‹', 'tr-step', again(() => data.cycleWeightReportVersion(record.id, -1)));
        prev.setAttribute('aria-label', '上一个版本');
        prev.disabled = pending || versionIndex === 0;
        const next = btn('›', 'tr-step', again(() => data.cycleWeightReportVersion(record.id, 1)));
        next.setAttribute('aria-label', '下一个版本');
        next.disabled = pending || versionIndex >= versionCount - 1;
        const remove = btn('删除当前版本', 'tr-text', again(() => data.deleteWeightReportVersion(record.id)));
        remove.disabled = pending || !versionCount;
        const mgmt = stack('section', 'tr-report-management', el('h3', '', '版本与报告管理'),
            stack('div', 'tr-report-versions', prev, el('span', '', (versionCount ? versionIndex + 1 : 0) + '/' + versionCount), next, remove),
            el('small', '', source + (version.createdAt ? ' · ' + new Date(version.createdAt).toLocaleString() : '')),
            ...actionGroup(true, activeKind, record));
        const article = stack('article', 'tr-report-current', ledger,
            block('阶段变化与总结', source, el('p', '', ai.summary || '暂无总结')),
            ...(highlight.length ? [block('重要发现与训练饮食回顾', '客观记录', bullets(highlight))] : []),
            ...(suggestions.length ? [block('后续建议（不自动生效）', '需人工审阅', bullets(suggestions))] : []),
            mgmt);
        // Preserve genuine model evidence without introducing another HTML sink.
        const links = version.searchEvidence;
        if (Array.isArray(links) && links.length) {
            const sources = el('ul', 'tr-report-sources');
            for (const source of links.slice(0, 10)) {
                const safe = host.searchEvidenceSchemaPure?.safeFetchUrl?.(source?.url);
                if (!safe) continue;
                const url = new URL(safe);
                const link = el('a', '', source.title || url.hostname);
                link.href = url.href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                sources.append(stack('li', '', link));
            }
            if (sources.childElementCount) mgmt.prepend(block('参考来源', '随报告保存', sources));
        }
        return article;
    }

    function render() {
        const priorFocus = doc.activeElement;
        const restoreFocus = body.contains(priorFocus);
        const focusLabel = restoreFocus && (priorFocus?.getAttribute('aria-label') || priorFocus?.textContent);
        const activeKind = data._weightReportKind || 'weekly';
        const anchor = data.currentWeightReportAnchor(activeKind);
        const period = data.currentReportPeriod(activeKind);
        const all = list();
        const raw = (readingArchive && all.find(row => row.id === data._viewedWeightReportId)) ||
            all.find(row => row.kind === activeKind && row.periodStart === period.start && row.periodEnd === period.end);
        const record = raw ? host.reportVersionPure.normalizeRecord(raw) : null;
        const switchKind = newKind => {
            if (pending) return;
            readingArchive = false;
            data.switchWeightReportKind(newKind);
            render();
            body.querySelector('.tr-report-period button[aria-pressed=true]')?.focus({ preventScroll: true });
        };
        const labeledPeriod = stack('div', 'tr-report-period',
            ...['weekly', 'monthly'].map(key => {
                const button = btn(periodLabel(key), 'tr-step', () => switchKind(key));
                button.setAttribute('aria-pressed', String(activeKind === key));
                button.disabled = pending;
                return button;
            }));
        const hr = el('h2', '', anchor);
        hr.tabIndex = -1;
        const title = stack('div', 'tr-report-period-top', stack('div', '',
            el('span', 'tr-kicker', '阶段报告 · ' + periodLabel(activeKind)), hr,
            el('p', '', period.start + ' 至 ' + period.end)), labeledPeriod);
        const date = el('input');
        date.id = 'tideReportPeriodInput';
        date.type = activeKind === 'monthly' ? 'month' : 'week';
        date.value = anchor;
        date.disabled = pending;
        date.setAttribute('aria-label', '选择' + periodLabel(activeKind) + '周期');
        const setAnchor = value => {
            if (!value || pending) return;
            readingArchive = false;
            data.setWeightReportAnchor(value);
            render();
            body.querySelector('#tideReportPeriodInput')?.focus({ preventScroll: true });
        };
        date.addEventListener('change', () => setAnchor(date.value));
        const previous = activeKind === 'weekly' ? shiftRecordsDay(period.start, -7) : '';
        const picker = stack('div', 'tr-report-choose', date, btn('查看', 'tr-quick', () => setAnchor(date.value)));
        if (previous) picker.prepend(btn('上周', 'tr-quick', () => {
            // Find the previous ISO week from its civil Thursday.
            const thursday = new Date(shiftRecordsDay(previous, 3) + 'T00:00:00Z');
            const year = thursday.getUTCFullYear();
            const week = Math.ceil((((thursday.getTime() - Date.UTC(year, 0, 1)) / 86400000) + 1) / 7);
            setAnchor(year + '-W' + String(week).padStart(2, '0'));
        }));
        const content = record ? buildExisting(record, activeKind) : stack('div', 'tr-report-empty',
            el('strong', '', anchor + ' 尚未生成复盘报告'),
            el('p', '', '仅汇总本周期已记录的数据。报告生成不会影响其他周期。'),
            ...actionGroup(false, activeKind, null));
        const archiveHeading = el('h3', '', '历史报告归档');
        const archive = stack('aside', 'tr-report-archive', archiveHeading);
        const copies = [...all].sort((a, b) => String(b.periodEnd).localeCompare(String(a.periodEnd))).slice(0, 12);
        if (!copies.length) archive.append(el('p', 'tide-records-empty', '暂无历史归档报告。'));
        for (const row of copies) {
            const button = btn('', 'tr-report-archive-row', () => showArchive(row.id));
            button.disabled = pending;
            button.setAttribute('aria-current', String(record?.id === row.id));
            button.append(el('strong', '', periodLabel(row.kind)), el('span', '', row.periodStart + ' 至 ' + row.periodEnd));
            archive.append(button);
        }
        body.replaceChildren(title, picker, stack('div', 'tr-content tr-report-paper', content, archive));
        if (restoreFocus) {
            const next = Array.from(body.querySelectorAll('button:not([disabled]),input:not([disabled])'))
                .find(item => (item.getAttribute('aria-label') || item.textContent) === focusLabel);
            (next || date).focus({ preventScroll: true });
        }
    }

    outlet.append(room);
    render();
    return { focus: () => heading.focus({ preventScroll: true }), close: () => room.remove() };
}
