// @ts-nocheck
(function () {
    window.dataStoreDeferred = {
        async runStorageMigration(options) {
            if (typeof window.loadAppScript === 'function') {
                await Promise.all([
                    window.loadAppScript('storage/idb-collections'),
                    window.loadAppScript('storage/idb-advice-collections')
                ]);
            }
            const localAdapter = window.storageMigrate.createLocalAdapter?.({ dbKey: options.dbKey })
                || this.createLocalStorageAdapter();
            window.errorBus?.event?.('storage.migration', 'start:deferred', {
                targetVersion: Number(options.targetVersion || 2)
            });
            const run = () => window.storageMigrate.migrateLocalToIdb(options, localAdapter);
            const migration = window.navigator?.locks?.request
                ? await window.navigator.locks.request('rehab:storage-migrate:' + options.dbKey, run)
                : await run();
            window.errorBus?.event?.('storage.migration', migration.ok ? 'success:deferred' : 'failed:deferred', {
                targetVersion: Number(options.targetVersion || 2),
                reason: migration.reason || ''
            });
            if (!migration.ok) return migration;
            if (typeof window.storageMigrate.createIdbAdapter === 'function') {
                this._storage = window.storageMigrate.createIdbAdapter(options);
                this._storageMode = 'idb';
                // Migration already copied the shared snapshot. A clean tab must
                // not replay its in-memory copy when another tab has finished first.
                if (this._dbDirty) {
                    const idb = await window.storageIdb?.get?.(this.DB_KEY);
                    const local = JSON.parse(window.localStorage?.getItem?.(this.DB_KEY) || 'null');
                    const newest = Math.max(Number(idb?.lastModified) || 0, Number(local?.lastModified) || 0);
                    if (newest <= (Number(this.db.lastModified) || 0)) {
                        await Promise.resolve(this._storage.write(this.DB_KEY, this.db));
                    } else {
                        const message = '另一标签页已保存较新的数据。为避免覆盖，请刷新后继续。';
                        this._dbWriteBlocked = true;
                        this._storage.flushSync = () => {};
                        this._storage.write = async () => { throw new Error(message); };
                        window.toast?.show?.(message, 'warning');
                    }
                }
            }
            return migration;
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
