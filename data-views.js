(function () {
    const TODAY_SLOT_IDS = [
        'todayOverview',
        'todayPlanStatus',
        'todayTimeline',
        'todayAiCard'
    ];

    function isBlank(value) {
        return !String(value || '').trim();
    }

    function slotMeta(el) {
        if (!el) return null;
        if (!el.dataset || typeof el.dataset !== 'object') el.dataset = {};
        return el.dataset;
    }

    function staticTodaySkeleton(slotId) {
        if (slotId === 'todayOverview') {
            return `<div class="hero today-shell-skeleton" aria-busy="true">
                <div class="hero-label">今日恢复</div><div class="today-readiness-main"><strong class="today-readiness-score">--</strong><span class="today-readiness-status">加载中</span></div>
                <div class="today-readiness-meta"><span><small>连续训练</small><b>--</b></span><span><small>疼痛反馈</small><b>--</b></span><span><small>计划完成</small><b>--</b></span></div>
            </div>`;
        }
        if (slotId === 'todayPlanStatus') {
            return `<div class="sect-head"><span class="t">当前训练计划</span></div>
                <div class="glass-card plan-card today-shell-skeleton" aria-busy="true">
                    <div class="plan-head"><div><div class="pt">准备中</div><div class="pn">训练区加载中</div></div></div>
                    <div class="plan-meta"><span>计划模块到达后显示任务</span></div>
                </div>`;
        }
        if (slotId === 'todayTimeline') {
            return `<div class="glass-card today-trend-card today-shell-skeleton" aria-busy="true"><div class="today-trend-head"><b>训练完成趋势</b><span>加载中</span></div><div class="today-trend-empty">准备趋势数据</div></div>`;
        }
        if (slotId === 'todayAiCard') {
            return `<div class="md-card today-shell-skeleton" aria-busy="true" style="padding:16px">
                <div class="plan-meta"><span>AI 提醒加载中</span></div>
            </div>`;
        }
        return '';
    }

    function isV7TodayShell() {
        const root = document.documentElement;
        // The HTML selects V7 before first paint, so healthy startup never builds the fallback.
        return root?.classList?.contains('rehab-v7-shell') && root.dataset?.todayLegacyFallback !== 'true';
    }

    function enableTodayLegacyFallback() {
        const root = document.documentElement;
        if (root?.dataset) root.dataset.todayLegacyFallback = 'true';
        if (document.querySelector('.page.active')?.id === 'today') window.data?.renderTodayLegacyPanels?.(fillTodaySlot);
    }

    function ensureTodayShellSkeleton() {
        TODAY_SLOT_IDS.forEach((id) => {
            const el = document.getElementById(id);
            if (!el || !isBlank(el.innerHTML)) return;
            el.innerHTML = staticTodaySkeleton(id);
            slotMeta(el).todayShell = 'skeleton';
        });
    }

    function fillTodaySlot(el, html, slotId) {
        if (!el) return;
        const meta = slotMeta(el);
        const next = String(html || '');
        if (isBlank(next) && slotId !== 'todayActivityLog') {
            if (isBlank(el.innerHTML) || meta.todayShell === 'skeleton') {
                el.innerHTML = staticTodaySkeleton(slotId);
                meta.todayShell = 'skeleton';
            }
            return;
        }
        el.innerHTML = next;
        meta.todayShell = 'ready';
        if (typeof el.removeAttribute === 'function') el.removeAttribute('aria-busy');
    }

    window.dataViews = {
        render(pageId) {
            const safe = (label, fn) => {
                try { fn(); } catch (e) { console.error('[render] ' + label + ' failed', e); }
            };
            const activePage = pageId || document.querySelector('.page.active')?.id || 'today';
            if (activePage === 'workout') {
                safe('renderActions', () => this.renderActions?.());
                safe('renderWorkoutPlanCard', () => this.renderWorkoutPlanCard?.());
                return;
            }
            if (activePage === 'today') return safe('renderTodayPage', () => this.renderTodayPage?.());
            if (activePage === 'records') {
                safe('renderRecordsPage', () => this.renderRecordsPage?.());
                return;
            }
            if (activePage === 'ai-coach') {
                safe('renderAiCoachPage', () => this.renderAiCoachPage?.());
                return;
            }
            if (activePage === 'profile') {
                safe('renderProfilePage', () => this.renderProfilePage?.());
            }
        },

        ensureTodayShellSkeleton,
        enableTodayLegacyFallback,

        renderTodayPage() {
            const ctx = window.data || this;
            ensureTodayShellSkeleton();
            const v7 = isV7TodayShell();
            const overview = document.getElementById('todayOverview');
            const planStatus = document.getElementById('todayPlanStatus');
            const timeline = document.getElementById('todayTimeline');
            const activityLog = document.getElementById('todayActivityLog');
            const aiCard = document.getElementById('todayAiCard');

            fillTodaySlot(overview, ctx.renderPlanTodaySection?.() || '', 'todayOverview');
            fillTodaySlot(planStatus, ctx.renderTodayV6PlanCard?.() || '', 'todayPlanStatus');
            fillTodaySlot(timeline, ctx.renderTodayCompletionTrend?.() || '', 'todayTimeline');
            if (!v7) ctx.renderTodayLegacyPanels?.(fillTodaySlot);
            if (activityLog) fillTodaySlot(activityLog, ctx.renderTodayTimeline?.({ omitEmpty: v7 }) || '', 'todayActivityLog');

            if (aiCard) {
                let aiHtml = ctx.renderTodayAiReminder?.() || (!v7 && ctx.renderContextAiCard?.('today')) || '';
                if (ctx.renderWeeklyAiInsightCard) aiHtml += ctx.renderWeeklyAiInsightCard();
                fillTodaySlot(aiCard, aiHtml, 'todayAiCard');
            }

            ctx.bindPlanQuickRepeat?.();
            ctx.updateTodayV6Greet?.();
        },

        renderDietPage() {
            const content = document.getElementById('dietContent');
            const aiCard = document.getElementById('dietAiCard');
            if (content) content.innerHTML = this.renderDietPanel();
            if (aiCard) aiCard.innerHTML = this.renderContextAiCard?.('diet') || '';
            requestAnimationFrame(() => this.autoResizeDietInput?.());
        },

        renderRecordsPage() {
            if (typeof this.renderHealthTabs !== 'function' || typeof this.renderHealthSwipeDeck !== 'function') return;
            const v7Owned = document.getElementById('records')?.dataset?.v7RecordsNavReady === 'true';
            const v7Overview = v7Owned && !this.healthViewOrder().includes(this.healthView);
            const overview = document.getElementById('recordsOverview');
            const content = document.getElementById('recordsContent');
            if (overview) overview.innerHTML = !v7Owned || v7Overview ? (this.renderRecordsV6Overview?.() || '') : '';
            if (content) {
                content.innerHTML = (v7Owned ? '' : this.renderHealthTabs()) + (v7Overview ? '' : this.renderHealthSwipeDeck());
            }
            requestAnimationFrame(() => {
                this.syncHealthSwipeActive();
                if (this.healthView === 'weight') this.scheduleWeightChartPinchBinding?.();
                if (this.healthView === 'diet') this.autoResizeDietInput?.();
            });
        },

        renderHealthView() {
            switch (this.healthView) {
                case 'weight':
                    return this.renderWeightPanel() + (this.renderContextAiCard?.('weight') || '');
                case 'training':
                    return this.renderHealthProfileCard() +
                        (this.renderRehabWeeklyCard?.() || '') +
                        this.renderManualExercisePanel() +
                        '<div class="record-section-title">最近训练记录</div>' +
                        this.renderRecentHistoryList(5) +
                        (this.renderTrainingReviewSection?.() || '') +
                        (this.renderContextAiCard?.('exercise') || '');
                case 'calendar':
                    return '<div class="record-section-title">记录日历</div>' +
                        this.renderHistoryCalendar() +
                        this.renderCalendarDayDetail() +
                        '<div class="record-section-title">历史明细</div>' +
                        this.renderHistoryList();
                case 'diet':
                default:
                    return this.renderDietPanel() + (this.renderContextAiCard?.('diet') || '');
            }
        },

        renderAiCoachPage() {
            const content = document.getElementById('aiCoachContent');
            if (content && typeof this.renderAdvicePanel === 'function') {
                try {
                    if (window.advicePanel && typeof advicePanel.attach === 'function') advicePanel.attach(this);
                    content.innerHTML = this.renderAdvicePanel();
                } catch (e) {
                    if (window.advicePanel && typeof advicePanel.attach === 'function') {
                        advicePanel.attach(this);
                        content.innerHTML = this.renderAdvicePanel();
                    } else {
                        throw e;
                    }
                }
                requestAnimationFrame(() => {
                    this.autoResizeAdvicePrompt?.();
                    this.bindAdviceAttachmentControls?.();
                    this.updateAdviceSendState?.();
                });
                requestAnimationFrame(() => {
                    this.refreshAdviceSearchResults?.();
                    this.bindAdviceScrollListener?.();
                    this.restoreAdviceScroll?.();
                    requestAnimationFrame(() => this.syncAdviceTopChromeToScroll?.());
                });
            }
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            if ((document.querySelector('.page.active')?.id || 'today') === 'today') {
                ensureTodayShellSkeleton();
            }
        }, { once: true });
    } else if ((document.querySelector('.page.active')?.id || 'today') === 'today') {
        ensureTodayShellSkeleton();
    }

    document.addEventListener('click', function (e) {
        var target = e.target;
        if (!(target instanceof Element)) return;
        var btn = target.closest('.context-ai-btn');
        if (!btn) return;
        if (!(btn instanceof HTMLElement)) return;
        var ctx = btn.dataset.aiCtx;
        var idx = Number(btn.dataset.aiIdx);
        if (!ctx || isNaN(idx)) return;
        if (btn.closest('.summary-sheet-overlay')) data.closeSummarySheet?.();
        var list = data.contextAiPrompts?.(ctx);
        if (list && list[idx]) data.askContextAi(ctx, list[idx].prompt);
    }, { passive: true });

    if (typeof window.addEventListener === 'function') {
        window.addEventListener('ai:ready', function () {
            if (!window.data?.db) return;
            var active = document.querySelector('.page.active')?.id;
            if (active) window.dataViews.render(active);
        });
    }
})();
