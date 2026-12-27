// @ts-nocheck
(function () {
    window.dataStoreDeferred = {
        restoreActionDraft() {
            const draft=this.db.lastActionDraft;
            if(!draft)return;
            for(const key of ['sets','reps','work','repRest','actionRest','groupRest']){
                const el=document.getElementById(key);
                if(el&&draft[key]!=null)el.value=draft[key];
            }
        },
        async runStorageMigration(options) {
            return (await import('./storage/migration-handoff.js')).runStorageMigration(this, options, window, localStorage);
        },

        async migrateLegacy() {
            const legacy = ['rp_v31_db', 'rp_v28_db', 'rp_v21_main'];
            const storage = this.resolveStorageAdapter();
            for (let key of legacy) {
                const old = await Promise.resolve(storage.read(key));
                if (!old) continue;
                this.db = old;
                await storage.write(this.DB_KEY, this.db);
                window.errorBus?.event?.('storage', 'legacy:migrated', { key, counts: this.storageDebugCounts?.() });
                break;
            }
        },

        async loadRecentAdviceColdStart() {
            if (!this.advice) return;
            const recentAdvice = await this.advice.getRecent(50);
            if (recentAdvice && recentAdvice.length > 0) {
                const localAdvice = Array.isArray(this.db.health.aiAdviceChat) ? this.db.health.aiAdviceChat : [];
                const recentChronological = recentAdvice.slice().reverse();
                this.db.health.aiAdviceChat = this.advice._mergeChronological(localAdvice, recentChronological);
                this.advice.workingSet = this.db.health.aiAdviceChat;
                this.advice.setActiveRecords(this.activeRecords(this.db.health.aiAdviceChat || []), 'recent');
            }
            this.advice.initSearchWorker?.();
        }
    };
})();
