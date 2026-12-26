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
                    // The Tide mount owns its session read; do not launch the legacy full-ID scan against its temporary scaffold.
                    if (!document.documentElement.hasAttribute('data-tide-shell') || document.documentElement.dataset.rehabV7BootstrapFailed === 'true' || this._coachSessions) this.refreshAdviceSearchResults?.();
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
