// @ts-nocheck
(function () {
    function esc(value) {
        return window.data?.escapeHtml ? data.escapeHtml(value) : String(value ?? '').replace(/[&<>'"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
    }

    function dateKey(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function startOfIsoWeek(date = new Date()) {
        const d = new Date(date);
        d.setHours(0,0,0,0);
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        return d;
    }

    function isoWeekKey(date = new Date()) {
        const monday = startOfIsoWeek(date);
        const thursday = new Date(monday);
        thursday.setDate(monday.getDate() + 3);
        const year = thursday.getFullYear();
        const weekOne = startOfIsoWeek(new Date(year, 0, 4));
        const civilDay = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
        const week = Math.floor((civilDay(monday) - civilDay(weekOne)) / 604800000) + 1;
        return `${year}-W${String(week).padStart(2, '0')}`;
    }

    function weekStartFromKey(weekKey) {
        const match = String(weekKey || '').match(/^(\d{4})-W(\d{2})$/);
        if (!match) return startOfIsoWeek(new Date());
        const year = Number(match[1]);
        const week = Number(match[2]);
        const start = startOfIsoWeek(new Date(year, 0, 4));
        start.setDate(start.getDate() + (week - 1) * 7);
        return start;
    }

    function reportAnchorForDate(kind, value) {
        const key = String(value || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
        const day = new Date(key + 'T12:00:00');
        if (Number.isNaN(day.getTime()) || dateKey(day) !== key) return '';
        return kind === 'monthly' ? key.slice(0, 7) : isoWeekKey(day);
    }

    function hasNumber(value) {
        return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    }

    window.dataReport = {
        openWeightReport(kind = 'weekly', options = {}) {
            this.db.health.reports = this.db.health.reports || [];
            if (options.reportId) {
                if (!this.selectWeightReportArchive(options.reportId)) {
                    window.toast?.show?.('该归档无法打开，报告没有改动。', 'warn');
                    return false;
                }
            } else {
                this._viewedWeightReportId = null;
                this._weightReportKind = kind === 'monthly' ? 'monthly' : 'weekly';
                this.currentWeightReportAnchor(this._weightReportKind);
            }
            let sheet = document.getElementById('weightReportSheet');
            if (!sheet) {
                sheet = document.createElement('div');
                sheet.id = 'weightReportSheet';
                sheet.className = 'md-modal md-modal-sheet weight-report-sheet hidden';
                sheet.setAttribute('role', 'dialog');
                sheet.setAttribute('aria-modal', 'true');
                sheet.setAttribute('aria-hidden', 'true');
                sheet.setAttribute('aria-labelledby', 'weightReportTitle');
                sheet.innerHTML = `
                    <div class="md-modal-backdrop" data-report-close></div>
                    <div class="md-modal-card md-modal-sheet-card weight-report-card">
                        <div class="md-modal-head">
                            <strong id="weightReportTitle">阶段报告</strong>
                            <button class="icon-btn" type="button" data-report-close data-modal-close aria-label="关闭"><span class="material-symbols-rounded">close</span></button>
                        </div>
                        <div id="weightReportContent" class="weight-report-content"></div>
                    </div>`;
                sheet.querySelectorAll('[data-report-close]').forEach(btn => btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    this.closeWeightReport();
                }));
                document.body.appendChild(sheet);
            }
            const opening = sheet.classList.contains('hidden');
            this.renderWeightReportSheet();
            sheet.classList.remove('hidden');
            sheet.setAttribute('aria-hidden', 'false');
            if (opening) {
                window.navStack?.open?.('sheet', 'weightReport', () => this.closeWeightReportInternal());
                window.focusTrap?.trap?.(sheet);
            }
            return true;
        },

        closeWeightReport() {
            if (!window.navStack?.requestClose?.('sheet', 'weightReport')) this.closeWeightReportInternal();
        },

        closeWeightReportInternal() {
            const sheet = document.getElementById('weightReportSheet');
            if (!sheet) return true;
            sheet.classList.add('hidden');
            sheet.setAttribute('aria-hidden', 'true');
            window.focusTrap?.release?.();
            return true;
        },

        defaultWeightReportAnchor(kind = this._weightReportKind || 'weekly') {
            const today = this.logicalDateKey?.() || dateKey(new Date());
            return reportAnchorForDate(kind, today) || reportAnchorForDate(kind, dateKey(new Date()));
        },

        currentWeightReportAnchor(kind = this._weightReportKind || 'weekly') {
            this._weightReportAnchors = this._weightReportAnchors || {};
            const raw = String(this._weightReportAnchors[kind] || '').trim();
            const normalized = kind === 'monthly'
                ? (/^\d{4}-\d{2}$/.test(raw) ? raw : this.defaultWeightReportAnchor(kind))
                : (/^\d{4}-W\d{2}$/.test(raw) ? raw : this.defaultWeightReportAnchor(kind));
            this._weightReportAnchors[kind] = normalized;
            return normalized;
        },

        weightReportMetricAnchor(kind = this._weightReportKind || 'weekly') {
            const anchor = this.currentWeightReportAnchor(kind);
            return kind === 'monthly' ? anchor : dateKey(weekStartFromKey(anchor));
        },

        currentReportPeriod(kind = this._weightReportKind || 'weekly') {
            const metrics = kind === 'monthly'
                ? window.reportMetricsPure.buildMonthlyMetrics(this.db, this.weightReportMetricAnchor(kind))
                : window.reportMetricsPure.buildWeeklyMetrics(this.db, this.weightReportMetricAnchor(kind));
            return { start: metrics.periodStart, end: metrics.periodEnd };
        },

        findWeightReport(kind, start, end) {
            const report = this.activeRecords(this.db.health.reports || [])
                .find(r => r.kind === kind && r.periodStart === start && r.periodEnd === end) || null;
            if (report) Object.assign(report, window.reportVersionPure.normalizeRecord(report));
            return report;
        },

        hasNewWeightReport() {
            const p = this.currentReportPeriod?.('weekly');
            if (!p) return false;
            return !this.findWeightReport?.('weekly', p.start, p.end);
        },

        async generateReport(kind = this._weightReportKind || 'weekly', anchor = '', opts = {}) {
            const useAi = !!opts.useAi;
            const metricAnchor = anchor || this.weightReportMetricAnchor(kind);
            const metrics = kind === 'monthly'
                ? window.reportMetricsPure.buildMonthlyMetrics(this.db, metricAnchor)
                : window.reportMetricsPure.buildWeeklyMetrics(this.db, metricAnchor);
            let ai = window.reportMetricsPure.summarizeReportPlain(metrics);
            ai.model = 'offline';
            ai.prompt_id = `${kind}_report_offline`;
            if (useAi) {
                try {
                    const taskId = kind === 'monthly' ? 'report.weight.monthly' : 'report.weight.weekly';
                    const client = await this.ensureAiRuntime?.() || window.ai;
                    const picked = window.aiRoutingPure?.manualFallbackTarget?.(opts.routeOverride) || null;
                    if (opts.routeOverride && !picked) throw new Error('所选模型引用已无效，请重新选择');
                    const routeOverride = picked ? { primary: picked, fallbackMode: 'manual', fallbacks: [] } : null;
                    const ready = client?.getTaskReadiness?.(taskId, routeOverride);
                    if (!ready || typeof client?.runJson !== 'function') {
                        const err = new Error('AI JSON 运行时不可用，请刷新后重试。');
                        err.code = 'AI_JSON_RUNTIME_UNAVAILABLE';
                        throw err;
                    }
                    if (!ready.ready) throw new Error(client.taskUnavailableMessage?.(ready.primary) || '请先为此功能选择可用的供应商和模型');
                    const context = this.buildPeriodReportContext?.(metrics.periodStart, metrics.periodEnd) || '';
                    const messages = [
                        { role: 'system', content: '你是严谨的体重、饮食和训练复盘助手。必须只依据用户提供的周期数据。返回严格 JSON：{"summary":"≤100字","highlights":["≤3条"],"suggestions":["≤3条"]}。不要编造不存在的数据。' },
                        { role: 'user', content: `请生成${kind === 'monthly' ? '月' : '周'}体重复盘。\n\n【聚合指标】\n${JSON.stringify(metrics.metrics, null, 2)}\n\n${context}` }
                    ];
                    const parseOptions = {
                        expected: 'object',
                        requiredKeys: ['summary', 'highlights', 'suggestions'],
                        fieldTypes: {
                            summary: 'string',
                            highlights: 'array',
                            suggestions: 'array'
                        }
                    };
                    const result = await client.runJson({
                        taskId,
                        messages,
                        maxTokens: 1800,
                        returnMeta: true,
                        routeOverride,
                        parseOptions
                    });
                    const parsed = result?.value || null;
                    if (!parsed || typeof parsed !== 'object') {
                        const err = new Error('AI 返回不完整，请切换后重试。');
                        err.code = 'AI_JSON_SHAPE_MISMATCH';
                        throw err;
                    }
                    const resultMeta = window.reportVersionPure.metaFromResult(
                        { text: JSON.stringify(parsed), meta: result?.meta || {} },
                        ready.candidate
                    );
                    ai = {
                        ...ai,
                        summary: String(parsed.summary || '').trim(),
                        highlights: Array.isArray(parsed.highlights) ? parsed.highlights.map(String).filter(Boolean).slice(0, 3) : [],
                        suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.map(String).filter(Boolean).slice(0, 3) : []
                    };
                    if (!ai.summary) {
                        const err = new Error('AI 返回不完整，请切换后重试。');
                        err.code = 'AI_JSON_SHAPE_MISMATCH';
                        throw err;
                    }
                    ai.model = resultMeta.model || ai.model || 'ai';
                    ai.profileId = resultMeta.profileId || '';
                    ai.reasoningEffort = resultMeta.reasoningEffort || '';
                    ai.fallback = resultMeta.fallback || null;
                    ai.searchEvidence = resultMeta.searchEvidence;
                    ai.prompt_id = kind === 'monthly' ? 'monthly_report' : 'weekly_report';
                } catch (err) {
                    const message = String(err?.message || err || 'AI 复盘失败');
                    const target = window.aiRoutingPure?.manualFallbackTarget?.(err?.aiFallback?.target);
                    let retryPromise;
                    const action = target ? { timeout: 6000, action: '使用备用模型重试', onAction: () => retryPromise ||= this.generateReport(kind, metricAnchor, { useAi: true, routeOverride: target }) } : 4000;
                    window.toast?.show?.(message, 'error', action);
                    return;
                }
            }
            this.db.health.reports = this.db.health.reports || [];
            const now = Date.now();
            const existing = this.findWeightReport(kind, metrics.periodStart, metrics.periodEnd);
            let record = {
                ...(existing || {}),
                id: existing?.id || this.generateRecordId(`weight-${kind}-report`),
                kind,
                periodStart: metrics.periodStart,
                periodEnd: metrics.periodEnd,
                generatedAt: existing?.generatedAt || new Date(now).toISOString(),
                updatedAt: now,
                deleted: false,
                metrics: metrics.metrics
            };
            record = window.reportVersionPure.appendVersion(record, {
                content: ai.summary || '', ai, metrics: metrics.metrics
            }, now);
            if (existing) Object.assign(existing, record);
            else this.db.health.reports.push(record);
            this.saveAndBackup?.();
            this.renderWeightReportSheet();
            this.renderHistory?.();
        },

        renderWeightReportSheet() {
            const el = document.getElementById('weightReportContent');
            if (!el) return;
            const kind = this._weightReportKind || 'weekly';
            const period = this.currentReportPeriod(kind);
            const archive = this._viewedWeightReportId ? this.activeRecords(this.db.health.reports || [])
                .find(row => row.id === this._viewedWeightReportId && row.kind === kind) : null;
            const current = archive || this.findWeightReport(kind, period.start, period.end);
            el.innerHTML = `
                <div class="weight-report-tabs">
                    <button class="${kind === 'weekly' ? 'active' : ''}" onclick="data.switchWeightReportKind('weekly')" type="button">周报</button>
                    <button class="${kind === 'monthly' ? 'active' : ''}" onclick="data.switchWeightReportKind('monthly')" type="button">月报</button>
                </div>
                ${this.renderWeightReportPeriodPicker(kind)}
                <div class="weight-report-body">
                    ${current ? this.renderWeightReport(current) : this.renderWeightReportEmpty(kind, period)}
                </div>
                ${this.renderReportArchive()}`;
        },

        renderWeightReportPeriodPicker(kind) {
            const inputType = kind === 'monthly' ? 'month' : 'week';
            const icon = kind === 'monthly' ? 'calendar_month' : 'event';
            const value = this.currentWeightReportAnchor(kind);
            return `<div class="weight-report-period-controls">
                <label class="weight-report-period-field" for="weightReportPeriodInput"><span class="material-symbols-rounded">${icon}</span><input id="weightReportPeriodInput" type="${inputType}" value="${esc(value)}" onchange="data.setWeightReportAnchor(this.value)" aria-label="选择${kind === 'monthly' ? '月报月份' : '周报周次'}"></label>
                <button class="weight-report-period-apply" onclick="data.setWeightReportAnchor(document.getElementById('weightReportPeriodInput')?.value)" type="button">查看</button>
            </div>`;
        },

        setWeightReportAnchor(value) {
            const kind = this._weightReportKind || 'weekly';
        this._viewedWeightReportId = null;
            this._weightReportAnchors = this._weightReportAnchors || {};
            this._weightReportAnchors[kind] = String(value || '').trim() || this.defaultWeightReportAnchor(kind);
            this.renderWeightReportSheet();
        },

        switchWeightReportKind(kind) {
            this._viewedWeightReportId = null;
            this._weightReportKind = kind === 'monthly' ? 'monthly' : 'weekly';
            this._weightReportAnchors = this._weightReportAnchors || {};
            this._weightReportAnchors[this._weightReportKind] = this._weightReportAnchors[this._weightReportKind] || this.defaultWeightReportAnchor(this._weightReportKind);
            this.renderWeightReportSheet();
        },

        renderWeightReportEmpty(kind, period) {
            const label = kind === 'monthly' ? '本月复盘' : '本周复盘';
            return `<div class="weight-report-empty">
                <span class="material-symbols-rounded">assignment</span>
                <b>尚未生成 ${esc(label)}</b>
                <small>${esc(period.start)} 至 ${esc(period.end)}</small>
                <div data-ai-task-picker="${kind === 'monthly' ? 'report.weight.monthly' : 'report.weight.weekly'}"></div>
                <div class="weight-report-actions">
                    <button class="md-btn md-btn-filled" onclick="data.generateReport('${kind}', data.weightReportMetricAnchor('${kind}'), { useAi: false })" type="button">生成离线复盘</button>
                    <button class="md-btn md-btn-tonal" onclick="data.generateReport('${kind}', data.weightReportMetricAnchor('${kind}'), { useAi: true })" type="button">尝试 AI 复盘</button>
                </div>
            </div>`;
        },

        renderWeightReport(report) {
            Object.assign(report, window.reportVersionPure.normalizeRecord(report));
            const version = window.reportVersionPure.activeVersion(report) || {};
            const ai = version.ai || report.ai || {};
            const m = version.metrics || report.metrics || {};
            const w = m.weight || {};
            const t = m.training || {};
            const d = m.diet || {};
            const c = m.cardio || {};
            const hasWeight = hasNumber(w.start) && hasNumber(w.end) && hasNumber(w.delta);
            const hasDiet = hasNumber(d.avgKcal) && (Number(d.daysLogged) > 0 || (d.daysLogged == null && Number(d.avgKcal) > 0));
            const hasTraining = hasNumber(t.totalMinutes) && (Number(t.sessions) > 0 || Number(t.totalMinutes) > 0);
            const hasCardio = hasNumber(c.totalMinutes) && (Number(c.sessions) > 0 || Number(c.totalMinutes) > 0);
            const weight = hasWeight ? (w.delta > 0 ? '+' : '') + Number(w.delta).toFixed(2) + ' kg' : '未记录';
            const textOrMissing = (present, value, unit) => present ? Math.round(value) + unit : '未记录';
            const highlights = Array.isArray(ai.highlights) ? ai.highlights.map(line =>
                ai.model === 'offline' && !hasDiet && String(line).startsWith('日均摄入') ? '未记录饮食，无法计算日均摄入与蛋白质。' : line) : [];
            const suggestions = Array.isArray(ai.suggestions) ? ai.suggestions : [];
            const index = Math.max(0, report.versions.findIndex(v => v.id === report.activeVersionId));
            return `<article class="weight-report-current">
                <div class="weight-report-period"><b>${esc(report.periodStart)} 至 ${esc(report.periodEnd)}</b><small>${esc(report.kind === 'monthly' ? '月报' : '周报')}</small></div>
                <div class="weight-report-version-row">
                    ${this.renderReportVersionSwitcher(report, index)}
                    <small>${esc(ai.model === 'offline' ? '离线规则' : ai.model || 'AI')}${ai.reasoningEffort ? ` · ${esc(ai.reasoningEffort)}` : ''} · ${esc(version.createdAt ? new Date(version.createdAt).toLocaleString() : '')}</small>
                </div>
                <div class="weight-report-metrics">
                    <div><b>${weight}</b><small>体重变化</small></div>
                    <div><b>${textOrMissing(hasTraining, t.totalMinutes, ' 分')}</b><small>训练时长</small></div>
                    <div><b>${textOrMissing(hasDiet, d.avgKcal, ' kcal')}</b><small>日均摄入</small></div>
                    <div><b>${textOrMissing(hasCardio, c.totalMinutes, ' 分')}</b><small>有氧</small></div>
                </div>
                <section class="weight-report-ai"><h4>总结</h4><p>${esc(ai.summary || '暂无总结')}</p></section>
                ${highlights.length ? `<section class="weight-report-ai"><h4>亮点</h4>${highlights.slice(0, 3).map(x => `<p>${esc(x)}</p>`).join('')}</section>` : ''}
                ${suggestions.length ? `<section class="weight-report-ai"><h4>建议</h4>${suggestions.slice(0, 3).map(x => `<p>${esc(x)}</p>`).join('')}</section>` : ''}
                ${window.searchEvidenceUi.trail(version.searchEvidence, esc)}
                <div data-ai-task-picker="${report.kind === 'monthly' ? 'report.weight.monthly' : 'report.weight.weekly'}"></div>
                <div class="weight-report-actions">
                    <button class="md-btn md-btn-tonal" onclick="data.generateReport('${esc(report.kind)}', '${esc(report.periodStart)}', { useAi: true })" type="button">用当前模型重新生成</button>
                    <button class="md-btn md-btn-text" onclick="data.generateReport('${esc(report.kind)}', '${esc(report.periodStart)}', { useAi: false })" type="button">生成离线复盘</button>
                </div>
            </article>`;
        },

        renderReportVersionSwitcher(report, index) {
            const count = report.versions?.length || 0;
            return `<div class="advice-version-switcher" aria-label="报告版本">
                <button class="advice-version-btn" type="button" ${index <= 0 ? 'disabled' : ''} onclick="data.cycleWeightReportVersion('${esc(report.id)}', -1)" aria-label="上一个版本"><span class="material-symbols-rounded">chevron_left</span></button>
                <span>${count ? index + 1 : 0}/${count}</span>
                <button class="advice-version-btn" type="button" ${index >= count - 1 ? 'disabled' : ''} onclick="data.cycleWeightReportVersion('${esc(report.id)}', 1)" aria-label="下一个版本"><span class="material-symbols-rounded">chevron_right</span></button>
                <button class="advice-version-btn" type="button" onclick="data.deleteWeightReportVersion('${esc(report.id)}')" aria-label="删除当前版本"><span class="material-symbols-rounded">delete</span></button>
            </div>`;
        },

        cycleWeightReportVersion(id, delta) {
            const report = this.activeRecords(this.db.health.reports || []).find(r => r.id === id);
            if (!report) return;
            Object.assign(report, window.reportVersionPure.cycle(report, delta), { updatedAt: Date.now() });
            this.saveAndBackup?.();
            const body = document.querySelector('#weightReportContent .weight-report-body');
            if (body) body.innerHTML = this.renderWeightReport(report);
        },

        deleteWeightReportVersion(id) {
            const report = this.activeRecords(this.db.health.reports || []).find(r => r.id === id);
            if (!report) return;
            const next = window.reportVersionPure.removeVersion(report, report.activeVersionId);
            if (!next.versions.length) report.deleted = true;
            else Object.assign(report, next, { updatedAt: Date.now() });
            this.saveAndBackup?.();
            this.renderWeightReportSheet();
        },

        renderReportArchive() {
            const reports = this.activeRecords(this.db.health.reports || [])
                .slice()
                .sort((a, b) => String(b.periodEnd).localeCompare(String(a.periodEnd)))
                .slice(0, 12);
            return `<details class="weight-report-archive" ${reports.length ? '' : 'open'}>
                <summary>历史归档 <small>${reports.length} 条</small></summary>
                <div class="weight-report-archive-list">
                    ${reports.length ? reports.map(r => `<button type="button" onclick="data.openArchivedWeightReport('${esc(r.id)}')"><b>${esc(r.kind === 'monthly' ? '月报' : '周报')}</b><span>${esc(r.periodStart)} 至 ${esc(r.periodEnd)}</span></button>`).join('') : '<small>暂无归档</small>'}
                </div>
            </details>`;
        },

        selectWeightReportArchive(id) {
            const report = this.activeRecords(this.db.health.reports || []).find(r => r.id === id);
            if (!report || !['weekly', 'monthly'].includes(report.kind)) return false;
            const anchor = reportAnchorForDate(report.kind, report.periodStart);
            if (!anchor) return false;
            this._weightReportKind = report.kind;
            this._weightReportAnchors = this._weightReportAnchors || {};
            this._weightReportAnchors[report.kind] = anchor;
            this._viewedWeightReportId = report.id;
            return true;
        },

        openArchivedWeightReport(id) {
            if (!this.selectWeightReportArchive(id)) {
                window.toast?.show?.('该归档无法打开，报告没有改动。', 'warn');
                return false;
            }
            this.renderWeightReportSheet();
            document.querySelector('#weightReportContent .weight-report-tabs .active')?.focus({ preventScroll: true });
            return true;
        }
    };
})();
