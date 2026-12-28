module.exports = [
  {
    name: 'first-paint-critical-js',
    path: [
      'm3e-ripple.js',
      'toast.js',
      'error-bus.js',
      'i18n.js',
      'theme.js',
      'render-safe.js',
      'nav-stack.js',
      'app-route.js',
      'data-utils-pure.js',
      'action-taxonomy-pure.js',
      'action-identity.js',
      'data-utils.js',
      'storage/idb.js',
      'storage/migrate.js',
      'data-records.js',
      'data-schema.js',
      'data-store.js',
      'data-ui-core.js',
      'data-views.js',
      'data.js',
      'sync-status.js'
    ],
    // Only the recovery pointer check and adapter bridge are on the boot path.
    // The archive reconciliation and staged storage remain separately budgeted.
    limit: '52.1 KB'
  },
  { name: 'update-runtime', path: 'app-update.js', limit: '6 KB' },
  { name: 'page-ui-state', path: 'data-ui-state.js', limit: '9 KB' },
  {
    name: 'post-render-utilities',
    path: ['pwa-support.js', 'haptics.js', 'a11y-focus-trap.js', 'sheet-drag.js'],
    limit: '5 KB'
  },
  {
    name: 'v7-secondary-runtime',
    path: 'src/ui/primitives/secondary-surfaces.js',
    limit: '3 KB'
  },
  {
    name: 'v7-app-shell',
    path: [
      'src/app/bootstrap.js',
      'src/app/context.js',
      'src/app/events.js',
      'src/app/feature-registry.js',
      'src/app/lifecycle.js',
      'src/app/router.js',
      'src/features/coach/index.js',
      'src/features/profile/index.js',
      'src/features/profile/tide-route.js',
      'src/features/records/index.js',
      'src/features/today/index.js',
      'src/features/workout/index.js',
      'src/legacy/adapters/data.js',
      'src/legacy/adapters/index.js',
      'src/legacy/adapters/services.js',
      'src/legacy/adapters/storage.js',
      'src/ui/effects/index.js',
      'src/ui/navigation/bottom-nav.js',
      'src/ui/navigation/quick-record.js'
    ],
    // Includes quick-record.js (FAB + bottom sheet controller), coach model identity & reasoning capsule,
    // records persistent 5-tab/period controls, workout bottom-sheet editor, and profile top-bar integration.
    limit: '31.5 KB'
  },
  {
    name: 'deferred-storage',
    path: ['data-store-deferred.js', 'storage/idb-collections.js', 'storage/idb-advice-collections.js'],
    // Bounded same-session cold history scan (+388 B Brotli).
    limit: '5.1 KB'
  },
  { name: 'local-backup-restore', path: ['storage/local-backup-restore.js', 'storage/local-restore-merge.js'], limit: '8 KB' },
  { name: 'ai-encrypted-restore', path: 'storage/local-ai-config-restore.js', limit: '2.5 KB' },
  { name: 'ai-encrypted-export', path: 'storage/local-ai-config-export.js', limit: '2.7 KB' },
  { name: 'coach-turn-persistence', path: 'src/features/coach/turn-persistence.js', limit: '1.8 KB' },
  { name: 'ready-waiter', path: 'storage/ready-waiter.js', limit: '0.8 KB' },
  { name: 'boot-main-mirror', path: 'storage/boot-main-mirror.js', limit: '0.65 KB' },
  { name: 'persist-drain', path: 'storage/persist-drain.js', limit: '1.2 KB' },
  { name: 'staged-facade', path: 'storage/staged-facade.js', limit: '1.5 KB' },
  { name: 'staged-snapshot', path: 'storage/staged-snapshot.js', limit: '3 KB' },
  { name: 'working-row-commit', path: 'storage/working-row-commit.js', limit: '2 KB' },
  // 2907 bytes measured, including a bounded grace period for compatibility-only warnings.
  { name: 'working-revision', path: 'storage/working-revision.js', limit: '2.93 KB' },
  { name: 'goal-kv-write', path: 'storage/goal-kv-write.js', limit: '2 KB' },
  { name: 'goal-emergency-codec', path: 'storage/goal-emergency-codec.js', limit: '4 KB' },
  { name: 'goal-emergency-journal', path: 'storage/goal-emergency-journal.js', limit: '1.5 KB' },
  { name: 'emergency-recovery-selection', path: 'storage/emergency-recovery-selection.js', limit: '1.5 KB' },
  { name: 'authority-unavailable', path: 'storage/authority-unavailable.js', limit: '1.5 KB' },
  { name: 'legacy-advice-version', path: 'storage/legacy-advice-version.js', limit: '1.5 KB' },
  { name: 'local-restore-storage', path: ['storage/local-restore-generation.js', 'storage/local-restore-adapter.js'], limit: '5 KB' },
  { name: 'food-database', path: 'fooddb.js', limit: '2 KB' },
  // Separate caps for optional files removed from the first-paint bundle.
  { name: 'migration-handoff', path: 'storage/migration-handoff.js', limit: '1.5 KB' },
  { name: 'legacy-migration-native', path: 'storage/legacy-migration-native.js', limit: '2.5 KB' },
  { name: 'legacy-local-migration', path: 'storage/legacy-local-migration.js', limit: '1.6 KB' },
  { name: 'prescription-revision', path: 'storage/prescription-revision.js', limit: '1.2 KB' },
  { name: 'search-bundle', path: ['search-*.js', 'search-*.mjs'], limit: '32.5 KB' },
  { name: 'profile-credentials', path: 'credential-fields.js', limit: '1.2 KB' },
  { name: 'generated-css', path: 'build/generated.css', limit: '80 KB' },
  // Guided creation/review styles are fetched only on opening AI plans; eager CSS cap stays fixed.
  { name: 'tide-plan-ai-css', path: 'css-src/69-tide-plan-ai.css', limit: '1.55 KB' },
  // v545: register previously unbudgeted route-local modules with measured Brotli caps.
  // Rebaseline 13 inherited overages (unchanged from cd44d54); the two workout
  // entries reflect the reviewed minimize/live-control changes. Keep first-paint caps unchanged.
  { name: 'coach-paged-list', path: 'src/features/coach/coach-paged-list.js', limit: '2.6 KB' },
  { name: 'coach-index-read', path: 'storage/coach-index-read.js', limit: '2 KB' },
  // One bounded page retry on a post-body revision change: measured 4561 B.
  { name: 'coach-title-metadata', path: 'storage/coach-title-metadata.js', limit: '2 KB' },
  { name: 'coach-session-title', path: 'src/features/coach/session-title.js', limit: '2.3 KB' },
  { name: 'coach-session-data', path: 'src/features/coach/session-data.js', limit: '4.75 KB' },
  // Manual scrolling, paragraph anchor on finalization, per-session replay and exact top jump: measured 5,417 B.
  // View-local cancellation and verified reader wiring add 49 B; no new initial script.
  { name: 'tide-coach-conversations', path: 'src/features/coach/tide-conversations.js', limit: '5.66 KB' },
  { name: 'tide-provider-capability-editor', path: 'src/features/profile/provider-capability-editor.js', limit: '4.9 KB' },
  { name: 'tide-prompt-editor', path: 'src/features/profile/tide-prompt-editor.js', limit: '4.7 KB' },
  { name: 'tide-records-weight', path: 'src/features/records/tide-weight.js', limit: '6.2 KB' },
  { name: 'tide-records-weight-range', path: 'src/features/records/tide-weight-range.js', limit: '4.4 KB' },
  { name: 'tide-records-weight-range-css', path: 'css-src/66-tide-weight-range.css', limit: '1.2 KB' },
  { name: 'tide-workout-launch', path: 'src/features/workout/tide-launch.js', limit: '1.1 KB' },
  { name: 'tide-workout-library-sheet', path: 'src/features/workout/tide-library-sheet.js', limit: '1.2 KB' },
  { name: 'food-evidence-runtime', path: ['food-evidence-pure.mjs', 'food-evidence.js'], limit: '3.6 KB' },
  // +432 measured bytes for independently validated requested/stage/recommended periods.
  { name: 'goal-plan', path: 'goal-plan.js', limit: '10.24 KB' },
  { name: 'goal-draft-mirror', path: 'src/features/profile/goal-draft-mirror.js', limit: '0.9 KB' },
  { name: 'goal-draft-scope', path: 'src/features/profile/goal-draft-scope.js', limit: '1.3 KB' },
  { name: 'goal-draft-receipt', path: 'src/features/profile/goal-draft-receipt.js', limit: '2 KB' },
  { name: 'local-backup-ai', path: 'storage/local-backup-ai.js', limit: '1.2 KB' },
  // Dec 26 reviewed route-local features: independent session/search, full history coverage/evidence, and optional photo editor.
  // Measured Brotli: session data 4,422 B, layout 4,525 B, evidence 3,227 B, goal editor 6,497 B, records view 10,817 B.
  // First-paint caps stay unchanged (+47 B measured); these features are fetched on demand.
  { name: 'tide-today-view', path: ['src/features/today/view.js', 'src/features/today/snapshot.js'], limit: '9.7 KB' },
  { name: 'tide-today-task-room', path: 'src/features/today/task-room.js', limit: '3.5 KB' },
  { name: 'tide-today-feedback-room', path: 'src/features/today/feedback-room.js', limit: '1.3 KB' },
  { name: 'tide-today-task-css', path: 'css-src/64-tide-today-tasks.css', limit: '2.2 KB' },
  { name: 'tide-shared-wave', path: 'src/ui/effects/tide-wave.js', limit: '2.5 KB' },
  // Route-local native plan rows, timed labels and minimized cardio safety: measured 9,325 B.
  { name: 'tide-workout-view', path: 'src/features/workout/tide-view.js', limit: '9.4 KB' },
  { name: 'tide-workout-live-progress', path: 'src/features/workout/tide-progress.js', limit: '1.1 KB' },
  { name: 'tide-workout-preparation', path: 'src/features/workout/tide-preparation.js', limit: '2.1 KB' },
  { name: 'tide-workout-preparation-css', path: 'css-src/65-tide-preparation.css', limit: '1.8 KB' },
  { name: 'tide-workout-preparation-facts', path: 'src/features/workout/tide-preparation-facts.js', limit: '1.2 KB' },
  { name: 'tide-cardio-controls', path: 'src/features/workout/tide-cardio.js', limit: '2.8 KB' },
  { name: 'tide-workout-context', path: 'src/features/workout/tide-context.js', limit: '2 KB' },
  { name: 'coach-composer-viewport', path: 'src/features/coach/composer-viewport.js', limit: '0.6 KB' },
  { name: 'tide-coach-scaffold', path: 'src/features/coach/tide-scaffold.js', limit: '1.65 KB' },
  { name: 'tide-coach-layout', path: 'src/features/coach/tide-layout.js', limit: '4.65 KB' },
  { name: 'tide-coach-jumps', path: 'src/features/coach/tide-jumps.js', limit: '2.2 KB' },
  { name: 'tide-coach-attachments', path: 'src/features/coach/tide-attachments.js', limit: '2.5 KB' },
  { name: 'tide-plan-studio-view', path: ['src/features/plan-studio/index.js', 'src/features/plan-studio/model.js'], limit: '7.5 KB' },
  { name: 'tide-plan-studio-rooms', path: 'src/features/plan-studio/rooms.js', limit: '4 KB' },
  { name: 'tide-plan-studio-brief', path: 'src/features/plan-studio/brief.js', limit: '1.6 KB' },
  { name: 'tide-plan-studio-week', path: 'src/features/plan-studio/week.js', limit: '2 KB' },
  { name: 'tide-plan-studio-review', path: 'src/features/plan-studio/review.js', limit: '2 KB' },
  { name: 'tide-plan-studio-host', path: 'src/features/plan-studio/host.js', limit: '5.3 KB' },
  { name: 'tide-profile-view', path: ['src/features/profile/tide-view.js', 'src/features/profile/tide-catalog.js', 'src/features/profile/tide-panels.js'], limit: '14 KB' },
  { name: 'tide-profile-editors', path: 'src/features/profile/tide-pane-editors.js', limit: '4 KB' },
  { name: 'tide-health-editor', path: 'src/features/profile/tide-health.js', limit: '5.8 KB' },
  { name: 'tide-rx-editor', path: 'src/features/profile/tide-rx.js', limit: '4.9 KB' },
  { name: 'tide-rx-review', path: 'src/features/profile/tide-rx-review.js', limit: '2 KB' },
  { name: 'tide-goal-editor', path: 'src/features/profile/tide-goals.js', limit: '6.84 KB' },
  { name: 'tide-health-css', path: 'css-src/68-tide-health.css', limit: '2.2 KB' },
  { name: 'tide-theme-sheet', path: 'src/features/profile/theme-sheet.js', limit: '1.5 KB' },
  { name: 'tide-appearance-editor', path: 'src/features/profile/tide-appearance.js', limit: '6.6 KB' },
  { name: 'tide-palette-math', path: 'src/features/profile/tide-palette.js', limit: '4.4 KB' },
  { name: 'tide-profile-frozen-css', path: 'css-src/68-tide-profile-components.css', limit: '3 KB' },
  { name: 'tide-task-routes', path: 'src/features/profile/tide-task-routes.js', limit: '8 KB' },
  { name: 'tide-task-routes-css', path: 'css-src/68-tide-task-routes.css', limit: '2.5 KB' },
  { name: 'tide-appearance-css', path: 'css-src/68-tide-appearance.css', limit: '3 KB' },
  { name: 'tide-cardio-css', path: 'css-src/65-tide-cardio.css', limit: '2.6 KB' },
  { name: 'tide-workout-hub-css', path: 'css-src/65-tide-workout-hub.css', limit: '0.8 KB' },
  { name: 'tide-action-picker', path: 'src/features/workout/tide-picker.js', limit: '4.8 KB' },
  { name: 'tide-workout-dose', path: 'src/features/workout/tide-dose-view.js', limit: '4.5 KB' },
  { name: 'tide-workout-dose-css', path: 'css-src/65-tide-dose.css', limit: '2.2 KB' },
  { name: 'tide-workout-sheet', path: 'src/features/workout/tide-training-sheet.js', limit: '1.1 KB' },
  { name: 'tide-workout-live-info', path: 'src/features/workout/tide-live-info.js', limit: '1.85 KB' },
  { name: 'tide-workout-manual-log', path: 'src/features/workout/tide-manual-log.js', limit: '1.5 KB' },
  { name: 'tide-workout-setup-sheet', path: 'src/features/workout/tide-setup-sheet.js', limit: '0.85 KB' },
  { name: 'tide-workout-stop-sheet', path: 'src/features/workout/tide-stop-sheet.js', limit: '1.2 KB' },
  { name: 'tide-workout-settlement', path: 'src/features/workout/tide-settlement.js', limit: '3.3 KB' },
  { name: 'tide-workout-recovery', path: 'src/features/workout/tide-recovery.js', limit: '1.5 KB' },
  { name: 'tide-workout-plan-feedback', path: 'src/features/workout/tide-plan-feedback.js', limit: '1.65 KB' },
  { name: 'tide-workout-batch', path: 'src/features/workout/tide-batch.js', limit: '1.15 KB' },
  { name: 'tide-workout-plan-routine', path: 'src/features/workout/tide-plan-routine.js', limit: '1.2 KB' },
  { name: 'tide-workout-action-history', path: 'src/features/workout/tide-action-history.js', limit: '1.45 KB' },
  { name: 'tide-workout-sheet-css', path: 'css-src/65-tide-training-sheet.css', limit: '1.4 KB' },
  { name: 'tide-workout-import', path: 'src/features/workout/tide-import-preview.js', limit: '2.2 KB' },
  { name: 'tide-workout-import-css', path: 'css-src/65-tide-import.css', limit: '1.3 KB' },
  { name: 'tide-action-picker-css', path: 'css-src/65-tide-picker.css', limit: '2 KB' },
  { name: 'tide-quick-record-css', path: 'css-src/64-tide-quick-record.css', limit: '2 KB' },
  { name: 'tide-coach-reasoning', path: 'src/features/coach/tide-reasoning.js', limit: '5.9 KB' },
  { name: 'tide-coach-history', path: 'src/features/coach/tide-history.js', limit: '3.2 KB' },
  { name: 'tide-coach-evidence', path: 'src/features/coach/tide-evidence.js', limit: '3.35 KB' },
  // Lazy picker: per-provider identity, focus/scroll restoration and cached ACP selection (+842 B brotlied).
  { name: 'tide-coach-model-picker', path: 'src/features/coach/tide-model-picker.js', limit: '6.0 KB' },
  { name: 'tide-coach-settings-css', path: 'css-src/67-tide-coach-settings.css', limit: '2 KB' },
  { name: 'tide-coach-message-css', path: 'css-src/67-tide-coach-messages.css', limit: '1.9 KB' },
  { name: 'tide-quick-record-dialog', path: 'src/ui/navigation/tide-quick-dialog.js', limit: '1.8 KB' },
  { name: 'tide-services-css', path: 'css-src/68-tide-services.css', limit: '2.5 KB' },
  { name: 'tide-services-kit', path: 'src/features/profile/tide-services.js', limit: '2.5 KB' },
  { name: 'tide-sync-settings', path: 'src/features/profile/tide-sync.js', limit: '5.5 KB' },
  { name: 'tide-backup-settings', path: 'src/features/profile/tide-backup.js', limit: '7 KB' },
  { name: 'tide-system-settings', path: 'src/features/profile/tide-system.js', limit: '3.2 KB' },
  { name: 'tide-profile-library', path: 'src/features/profile/tide-library.js', limit: '5.6 KB' },
  { name: 'tide-profile-library-css', path: 'css-src/68-tide-library.css', limit: '1 KB' },
  { name: 'tide-profile-voice', path: 'src/features/profile/tide-voice.js', limit: '4.2 KB' },
  { name: 'tide-profile-voice-css', path: 'css-src/68-tide-voice.css', limit: '1 KB' },
  { name: 'provider-model-section', path: 'src/features/profile/provider-model-section.js', limit: '3.5 KB' },
  { name: 'provider-catalog-ops', path: 'src/features/profile/provider-catalog-ops.js', limit: '2.5 KB' },
  { name: 'ai-catalog-mutation', path: 'src/features/profile/catalog-mutation.js', limit: '2.5 KB' },
  { name: 'tide-model-batch', path: 'src/features/profile/model-batch.js', limit: '4 KB' },
  { name: 'tide-provider-room', path: 'src/features/profile/tide-provider-room.js', limit: '5 KB' },
  { name: 'tide-provider-capabilities', path: 'src/features/profile/provider-manual-capabilities.js', limit: '0.65 KB' },
  { name: 'tide-provider-room-css', path: 'css-src/68-tide-provider-room.css', limit: '1 KB' },
  { name: 'tide-search-room', path: 'src/features/profile/tide-search-room.js', limit: '2.6 KB' },
  { name: 'tide-ai-insights-room', path: 'src/features/profile/tide-ai-insights.js', limit: '2.9 KB' },
  { name: 'tide-prompt-room', path: 'src/features/profile/tide-prompt-room.js', limit: '2 KB' },
  { name: 'profile-local-schedule-editor', path: 'src/features/profile/training-schedule-*.js', limit: '5.8 KB' },
  // Q1a + actual lazy insight/report readiness: 11,014 B combined; generic route drops the optional report/weekly/volume assets.
  // Q1b: measured 11,070 B (+56 B) for bounded date validation; critical/aggregate caps unchanged.
  // +68 measured bytes for correct first-click collapse in the lazy Records view.
  // +64 B for lazy dynamic import trigger to the Liquid Glass health import sheet.
  { name: 'tide-records-view', path: ['src/features/records/tide-view.js', 'src/features/records/snapshot.js'], limit: '12.2 KB' },
  { name: 'tide-records-editorial-css', path: 'css-src/66-tide-records-editorial.css', limit: '2.15 KB' },
  { name: 'tide-records-journal', path: 'src/features/records/tide-journal.js', limit: '4.95 KB' },
  { name: 'tide-records-ledger', path: 'src/features/records/tide-ledger.js', limit: '4.3 KB' },
  { name: 'tide-records-report', path: 'src/features/records/tide-report.js', limit: '4.4 KB' },
  { name: 'tide-records-report-css', path: 'css-src/66-tide-report.css', limit: '2 KB' },
  { name: 'tide-records-training-lenses', path: 'src/features/records/tide-training-lenses.js', limit: '2.6 KB' },
  { name: 'tide-records-weight-sheet', path: 'src/features/records/tide-weight-sheet.js', limit: '1.6 KB' },
  { name: 'food-alias-dedupe', path: 'src/features/records/food-alias-dedupe.js', limit: '1.5 KB' },
  { name: 'tide-records-diet-form', path: 'src/features/records/tide-diet-form.js', limit: '2.8 KB' },
  { name: 'tide-records-exercise-sheet', path: 'src/features/records/tide-exercise-sheet.js', limit: '0.9 KB' },
  { name: 'tide-records-exercise-css', path: 'css-src/66-tide-exercise.css', limit: '0.6 KB' },
  { name: 'tide-records-health-import-pure', path: 'src/features/records/health-import-pure.js', limit: '7.9 KB' },
  { name: 'tide-records-health-import', path: 'src/features/records/tide-health-import.js', limit: '8.5 KB' },
  { name: 'tide-records-health-import-css', path: 'css-src/66-tide-health-import.css', limit: '3.5 KB' },
  { name: 'tide-records-subviews', path: 'src/features/records/subviews.js', limit: '8.55 KB' },
  // Deferred settlement transaction proof, loaded only when a stopped run is saved/retried.
  { name: 'workout-settlement-commit', path: 'src/features/workout/settlement-commit.js', limit: '3.1 KB' },
  { name: 'workout-bundle', path: ['workout-*.js', 'strength-form.js', 'swipe-actions.js', 'weekly-plan.js'], limit: '50.1 KB' },
  // AI bundle: includes coach-context, advice-*, AI modules.
  // Growth from baseline 145KB to 152KB (actual 150.35KB brotlied) accommodates:
  // 1) B1-B6 context boundary query engine, robust cross-realm date parsing, and contextEvidence persistence/UI;
  // 2) R6 actualSets extraction (reps/weight/RPE), R7 priority scoring for pain feedback, R9 late-night logical date support, and R10 dynamic range parsing;
  // 3) R4-02 legacy record actualSets distinction (计划N组 vs 3/3组), R4-03 folded action constraints preservation (stopReason/discomfort) in truncations, R4-06 all-history prompt scope parsing, and R4-08 pre-send evidence alignment;
  // 4) Optional remote Antigravity ACP provider routing/discovery/form hooks in ai-* and advice-panel (heavy ACP runtime stays lazy in acp-bundle).
  // 5) 3-layer adaptive reasoning levels (ai-reasoning-pure.mjs: upstream ACP/OpenRouter/Gemini level extraction, protocol/family inference, and per-model custom override UI/plumbing).
  // Dec 26: history aggregation, private vision status, bounded attachment retry/multi-image transport and manual streaming follow: 192,704 B (was 179,540 B).
  // This remains a lazy AI-only bundle, with no new first-paint dependencies.
  // P1b: session/IME/ACK safety and bounded Unicode-aware live reveal: 194,786 B; reviewed 194.8 KB cap (first paint unchanged).
  // Boot-only foreign workout mirror: measured 194,881 B; actual lock probe is a separate lazy 623 B module.
  // Explicit local HEIF metadata bounds, single-flight retryable decoder, JPEG output; lazy AI only.
  { name: 'ai-bundle', path: ['ai-*.js', 'ai-*.mjs', 'advice-*.js', 'coach-context.js', 'lib/virtual-core.umd.js', 'lib/flexsearch.light.js'], limit: '197.55 KB' }, // Lazy Coach presenter + explicit diet vision supplement; first-paint unchanged
  // Rehab policy: parsePrescriptionDose partial-dose & rest-clause parsing, conditional precaution distinction, fromAiPayload confirmation guard, and mustKeep/routine uncapped retention.
  // Sol: the checkpoint already measured ~14.0 KB; version-bound dose and undo checks keep it below 14.7 KB.
  { name: 'rehab-policy', path: 'rehab-policy.js', limit: '14.7 KB' },
  { name: 'rehab-progression-pure', path: 'rehab-progression-pure.js', limit: '4 KB' },
  // Plan bundle: includes plan-store, plan-ui, plan-cooldown, plan-auto-adjust, plan-progression, plan-feedback, plan-analytics, and plan-ai.
  // Growth from baseline 72.5KB to 82KB (actual 80.14KB brotlied) accommodates:
  // 1) Phase D4 manual planning (addTask modal, task order movement up/down, prescription picker);
  // 2) Phase E3 complete plan session orchestration (multi-task session continuation, prompt next task, centralized cooldown queue);
  // 3) Phase F1-F5 progression decoupling, pain deload safety guarantees, and idempotency tracking;
  // 4) Review items S1/N01/R3-S1 (safe data-* attribute event delegation replacing inline onclick handlers in task rows, drawers, and menus);
  // 5) Review items N02-N04 & R3-04 (zero-rep/zero-work defense on manual done & workout start, partial completion progression suppression, and session continuity across paired cooldowns);
  // 6) Review items N12/N15 (unique date plan coverage and feedback-saved adjustment batch idempotency);
  // 7) Round 3 review items R3-05-R3-08 & R3-11 (pain deload prioritized over isPartial in cloneForTomorrow, modal close finishPlanSession session teardown, centralized cooldown plan isolation, and calendar lower bound filtering);
  // 8) B1/A2/B2 Today AI direct entry, top model picker, explicit reps/hold/alt modes, target load/RPE, separated missingDose & risk confirmation, preselected action preservation, partial prescription dose & 0s actionRest / groupRest preservation.
  // Sol adds launch preflight and checked batch publication; this stays outside the first-paint budget.
  { name: 'manual-plan-completion', path: 'src/features/plan-studio/manual-completion.js', limit: '2.5 KB' },
  // Explicit plan save ACK, immutable save-only retry and preserved settlement identity, measured ~1.23 KB
  // above the earlier lazy bundle limit; first-paint budget is unchanged.
  // Guided AI plan validation/review plus bounded custom dates: measured 99,096 B (lazy plan bundle).
  { name: 'plan-bundle', path: 'plan-*.js', limit: '99.1 KB' },
  { name: 'debug-bundle', path: 'debug-*.js', limit: '10 KB' },
  {
    name: 'records-bundle',
    path: [
      'health-*.js',
      'food-ai-normalizer-pure.js',
      'food-log.js',
      'history-view.js',
      'today-view-core.js',
      'weekly-summary.js',
      'report-*.js',
      'pr-tracker.js',
      'volume-heatmap.js',
      'action-history.js'
    ],
    // Records bundle: includes health-*, food-*, weekly-summary, records index.
    // Growth from baseline 94.2KB to 96KB (actual 94.88KB brotlied) accommodates:
    // 1) A3-A5 timezone-safe resolveDayKey, Monday start-of-week 00:00:00 normalization, and multi-day load aggregation;
    // 2) C4 recordedDays-based caloric deficit averaging;
    // 3) R8 sessionCount/trainingDays-based fatigue calculation and prompt precision.
    // Sol: custom days/weeks/date with exact-request guards adds ~2.3 KB; no new initial script.
    // Goal editor runtime now loads only on opening the Goal pane.
    // The explicit Food verification adapter loads only when recognizing food.
    // P3 PR live authority and safe action-name keys: measured 91,084 bytes,
    // +84 bytes over the prior cap; no new script or first-paint growth.
    // Draft-only diet attachment, explicit submission and dynamic route picker.
    limit: '92 KB'
  },
  {
    name: 'today-view-core',
    path: 'today-view-core.js',
    limit: '18 KB'
  },
  { name: 'routine-bundle', path: 'routine-*.js', limit: '25 KB' },
  { name: 'training-bundle', path: 'training-*.js', limit: '48.5 KB' },
  // QA-only compatibility runtime; native strict sync and first paint don't load it.
  { name: 'sync-field-policy', path: 'storage/sync-field-policy-pure.js', limit: '5.4 KB' },
  { name: 'sync-conflict-review', path: 'storage/sync-conflict-review.mjs', limit: '1.3 KB' },
  { name: 's3-append-scope', path: 'storage/s3-append-scope-pure.js', limit: '1.5 KB' },
  { name: 's3-append-epoch', path: 'storage/s3-append-epoch-pure.js', limit: '4.5 KB' },
  { name: 's3-append-epoch-review', path: 'src/features/profile/tide-append-epoch-review-pure.js', limit: '1.5 KB' },
  { name: 's3-append-protocol', path: 'storage/s3-append-protocol-pure.js', limit: '9.56 KB' },
  { name: 's3-append-business', path: 'storage/s3-append-business-projection-pure.js', limit: '5 KB' },
  { name: 's3-append-native', path: 'storage/s3-append-native-adapter-pure.js', limit: '2.8 KB' },
  { name: 's3-append-cache', path: 'storage/s3-append-verified-cache-pure.js', limit: '1.3 KB' },
  { name: 's3-append-dispatch', path: 'storage/s3-append-dispatch-pure.js', limit: '2 KB' },
  { name: 's3-append-review', path: 'src/features/profile/tide-append-conflict-review-pure.js', limit: '1.7 KB' },
  // Strict legacy settings reconciliation adds ~3.4 KB compressed to the sync-only runtime; preserve a tight budget.
  { name: 'sync-bundle', path: ['backup.js', 'backup-import-pure.js', 'backup-ring-pure.js', 'sync.js', 'sync-pure.js', 'sync-ui.js', 'sync-adapters.js'], limit: '34.6 KB' },
  { name: 'voice-bundle', path: 'voice-*.js', limit: '12 KB' },
  { name: 'device-bundle', path: 'mi-scale-*.js', limit: '8 KB' },
  // ACP bundle: lazy remote ACP protocol/client runtime, including native thought_level discovery, catalog persistence, and custom level switching.
  { name: 'acp-bundle', path: ['acp-*.js', 'acp-*.mjs'], limit: '15 KB' }
];
