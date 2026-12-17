// @ts-nocheck
(function () {
    if (window.strengthForm) return;

    const DEFAULTS = {
        sets: 3,
        reps: 12,
        work: 0,
        repRest: 30,
        actionRest: 90,
        groupRest: 120
    };
    const PRESETS = {
        classic: { reps: 12, sets: 3, work: 0, repRest: 0, actionRest: 90, groupRest: 120 },
        tabata: { reps: 8, sets: 1, work: 20, repRest: 10, actionRest: 90, groupRest: 120 },
        strength55: { reps: 5, sets: 5, work: 0, repRest: 0, actionRest: 180, groupRest: 120 },
        emom30: { reps: 4, sets: 4, work: 30, repRest: 0, actionRest: 90, groupRest: 120 }
    };

    function byId(id) { return document.getElementById(id); }
    function prepareFreeItem(fields, itemId) {
        const { data, workout, cardio, trainingRuntime, trainingDosePure: dose } = window;
        if (!dose) return null;
        if (data.activeRun || workout?.isPlaying || workout?._isStarting || cardio?.isRunning || cardio?._isStarting ||
            trainingRuntime?.hasActiveSession?.() || byId('workout')?.dataset.v7WorkoutState === 'resume') {
            return { error: '请先结束当前训练' };
        }
        const { sets, reps, work, repRest, actionRest, groupRest } = fields;
        // Bound scalar form input before expanding it into DoseV2 sets.
        const phases = sets * Math.max(1, reps) * (fields.isAlt ? 4 : 2) + 2;
        const cap = dose.MAX_COMPILE_PHASES_HARD_CAP;
        if (phases > Math.min(cap, Number(data.db.rehabPolicy?.maxPhases) || cap)) {
            return { error: '组数或次数过大，请拆分训练' };
        }
        return {
            item: dose.createWorkoutItem({ ...fields, itemId, ...(work > 0 && reps === 0 ? { mode: 'timed-set' } : {}) }),
            form: { sets, reps, work, repRest, actionRest, groupRest }
        };
    }

    function applyMutualState() {
        for (const id of ['reps', 'work']) {
            const input = byId(id);
            if (input) input.disabled = false;
        }
    }

    function fillDefaults() {
        Object.entries(DEFAULTS).forEach(([id, value]) => {
            const el = byId(id);
            if (el && el.value === '') el.value = String(value);
        });
        applyMutualState();
    }

    function applyPreset(name) {
        const preset = PRESETS[name];
        if (!preset) return;
        Object.entries(preset).forEach(([id, value]) => {
            const el = byId(id);
            if (el) el.value = String(value);
        });
        applyMutualState();
        window.haptics?.light?.();
    }

    function applyPhaseSuggestion() {
        const phase = byId('actionPhase')?.value || 'main';
        const rest = byId('actionRest');
        if (!rest || phase === 'main') return;
        const current = Number(rest.value || DEFAULTS.actionRest);
        rest.value = String(Math.max(0, Math.round(current / 2)));
    }

    function init() {
        fillDefaults();
        if (window.strengthForm._bound) return;
        window.strengthForm._bound = true;
        ['reps', 'work'].forEach(id => byId(id)?.addEventListener('input', applyMutualState));
        byId('actionPhase')?.addEventListener('change', applyPhaseSuggestion);
    }

    window.strengthForm = { init, fillDefaults, applyPreset, applyMutualState, prepareFreeItem, _bound: false };
})();
