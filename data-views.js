(function () {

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

        renderTodayPage() {
            document.getElementById('todayTideRoot')?.dispatchEvent(new Event('rehab:today-render'));
        },

        showTodayLoadFailure() {
            const root = document.getElementById('todayTideRoot');
            if (!root || root.dataset.tideTodayReady === 'true') return;
            const message = document.createElement('p');
            message.setAttribute('role', 'status');
            message.textContent = '今日暂时无法加载。记录未改动。';
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.textContent = '重新加载';
            retry.addEventListener('click', () => location.reload(), { once: true });
            root.replaceChildren(message, retry);
        },

        renderDietPage() {
            const content = document.getElementById('dietContent');
            const aiCard = document.getElementById('dietAiCard');
            if (content) content.innerHTML = this.renderDietPanel();
            if (aiCard) aiCard.innerHTML = this.renderContextAiCard?.('diet') || '';
            requestAnimationFrame(() => this.autoResizeDietInput?.());
        },

        renderRecordsPage() {
            document.getElementById('recordsTideRoot')?.dispatchEvent(new Event('rehab:records-render'));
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
