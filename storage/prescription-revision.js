// @ts-nocheck
// Loaded by the plan and Coach entry points, not by app startup.
Object.assign(window.data, {
        aiPrescriptionRevision(db = this.db) {
            const policy = window.planPolicy;
            const day = this.logicalDateKey?.() || '';
            const weeks = db?.health?.rehabWeekly || db?.rehabWeekly || db?.rehabWeeklies || [];
            const rxOnly = { health: { rehabWeekly: weeks, prescriptionActions: db?.health?.prescriptionActions || [] } };
            if ((weeks.length || rxOnly.health.prescriptionActions.length) &&
                (!policy?.buildPlanPolicyContext || !policy?.prescriptionDoseSnapshot)) {
                throw new Error('处方核对模块尚未就绪');
            }
            const dates = [...new Set([day, ...weeks.filter((week) => !week.deleted && !week.deletedAt)
                .map((week) => String(week.weekStart || week.date || week.visitDate || '').slice(0, 10))
                .filter((date) => day && date > day)])].sort();
            // Compare prescribing facts, not new IDs/timestamps on derived
            // catalog records materialized by the prompt's compatibility path.
            return JSON.stringify(dates.map((targetDate) => {
                const context = policy?.buildPlanPolicyContext?.({ db: rxOnly, targetDate });
                return [targetDate, Boolean(context?.legacyContinueAllowed),
                    (context?.allPrescriptionActions || []).map((rx) => {
                        const { spec, partialSpec } = policy.prescriptionDoseSnapshot(rx);
                        return [rx.prescriptionActionId, rx.weekDate, rx.prescriptionStatus, rx.executionPolicy,
                            Boolean(rx.requiresUserConfirm), spec, partialSpec];
                    }).sort((a, b) => String(a[0]).localeCompare(String(b[0])))];
            }));
        },

        async checkAiPrescriptionRevision(expected) {
            const stale = '康复处方已在此页或其他页面更新。请先核对并刷新，再重新生成或发送；本次未继续。';
            try {
                // Read the authority for this storage mode, not the largest
                // cached snapshot and not the split history/advice collections.
                if (this._dbWriteBlocked) return stale;
                const baseline = expected ?? this.aiPrescriptionRevision();
                const persisted = this._storageMode === 'idb' ? await window.storageIdb.get(this.DB_KEY) : null;
                const raw = window.localStorage?.getItem?.(this.DB_KEY);
                const shadow = raw ? JSON.parse(raw) : null;
                const current = this.aiPrescriptionRevision();
                if (current !== baseline) return stale;
                const version = (value) => Number(value?.lastModified || 0);
                const latest = Math.max(version(this.db), version(persisted), version(shadow));
                if (latest && [persisted, shadow].some((snapshot) =>
                    version(snapshot) === latest && this.aiPrescriptionRevision(snapshot) !== current)) return stale;
                return '';
            } catch {
                return '无法核对最新康复处方。请检查本机存储后重试；本次未继续。';
            }
        },
});
