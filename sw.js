// @ts-nocheck
const CACHE = 'training-assistant-v560';
const CACHE_ASSET_REVISION = '2c2e5ff65d8e9a7f83d59fc91a080d85ba73da6700b3bb8f2f86324bb4cc6e0a';
const CACHE_VERSION = CACHE.replace(/^training-assistant-v/, '');
const ASSETS = [
    'index.html',
    'build/generated.css?v=560',
    'assets/app-icon.svg',
    'assets/rehab-favicon.svg',
    'assets/material-symbols-rounded.woff2?v=560',
    'assets/screenshots/android-today.svg',
    'assets/screenshots/android-workout.svg',
    'pwa-support.js?v=560',
    // Lazy CSS: loaded on profile or records/training entry, still precached for offline use.
    'css-src/42-health-profile.css?v=560',
    'css-src/68-tide-profile-components.css?v=560',
    'css-src/68-tide-health.css?v=560',
    'css-src/68-tide-task-routes.css?v=560',
    'css-src/68-tide-appearance.css?v=560',
    'css-src/65-tide-cardio.css?v=560',
    'css-src/65-tide-workout-hub.css?v=560',
    'css-src/65-tide-preparation.css?v=560',
    'css-src/64-tide-quick-record.css?v=560',
    'css-src/64-tide-today-tasks.css?v=560',
    'css-src/67-tide-coach-settings.css?v=560',
    'css-src/67-tide-coach-messages.css?v=560',
    'css-src/66-tide-report.css?v=560',
    'css-src/66-tide-exercise.css?v=560',
    'css-src/68-tide-services.css?v=560',
    'css-src/68-tide-library.css?v=560',
    'css-src/68-tide-voice.css?v=560',
    'css-src/68-tide-provider-room.css?v=560',
    'theme.js?v=560',
    'haptics.js?v=560',
    'fooddb.js?v=560',
    'food-ai-normalizer-pure.js?v=560',
    'health-diet.js?v=560',
    'food-log.js?v=560',
    'render-safe.js?v=560',
    'nav-stack.js?v=560',
    'app-route.js?v=560',
    'data-utils-pure.js?v=560',
    'action-taxonomy-pure.js?v=560',
    'action-identity.js?v=560',
    'data-utils.js?v=560',
    'data-records.js?v=560',
    'data-schema.js?v=560',
    'storage/idb.js?v=560',
    'storage/local-restore-generation.js?v=560',
    'storage/working-revision.js?v=560',
    'storage/goal-kv-write.js?v=560',
    'storage/goal-emergency-codec.js?v=560',
    'storage/goal-emergency-journal.js?v=560',
    'storage/emergency-recovery-selection.js?v=560',
    'storage/working-row-commit.js?v=560',
    'storage/staged-snapshot.js?v=560',
    'storage/staged-facade.js?v=560',
    'storage/migration-handoff.js?v=560',
    'storage/legacy-migration-native.js?v=560',
    'src/features/coach/turn-persistence.js?v=560',
    'storage/authority-unavailable.js?v=560',
    'storage/legacy-advice-version.js?v=560',
    'storage/local-restore-adapter.js?v=560',
    'storage/local-backup-restore.js?v=560',
    'storage/local-backup-ai.js?v=560',
    'storage/s3-append-scope-pure.js',
    'storage/local-ai-config-restore.js?v=560',
    'storage/local-ai-config-export.js?v=560',
    'storage/local-restore-merge.js?v=560',
    'storage/sync-field-policy-pure.js?v=560',
    'storage/idb-collections.js?v=560',
    'storage/idb-advice-collections.js?v=560',
    'storage/migrate.js?v=560',
    'storage/legacy-local-migration.js?v=560',
    'storage/prescription-revision.js?v=560',
    'advice-virtual-list.js?v=560',
    'data-store.js?v=560',
    'data-store-deferred.js?v=560',
    'storage/persist-drain.js?v=560',
    'storage/ready-waiter.js?v=560',
    'storage/boot-main-mirror.js?v=560',
    'storage/boot-main-mirror.js',
    'data-ui-core.js?v=560',
    'data-ui-state.js?v=560',
    'health-exercise.js?v=560',
    // Profile requires these classic modules before its offline model directory can open.
    'credential-fields.js?v=560',
    'health-profile.js?v=560',
    'goal-plan.js?v=560',
    'src/features/profile/goal-draft-receipt.js?v=560',
    'src/features/profile/goal-draft-scope.js?v=560',
    'src/features/profile/goal-draft-mirror.js?v=560',
    'action-history.js?v=560',
    'data-views.js?v=560',
    'data.js?v=560',
    'health-summary-pure.js?v=560',
    // Today essential: PAGE_DEPS.today requires history-view (FIND-05).
    'history-view.js?v=560',
    'today-view-core.js?v=560',
    'ai-reasoning-pure.mjs?v=560',
    'ai-model-catalog-pure.mjs?v=560',
    'ai-reference-catalog-pure.mjs',
    'ai-capability-probe.mjs',
    'assets/reference-models.json',
    'ai-routing-pure.mjs?v=560',
    'search-evidence-schema-pure.js',
    'search-policy-pure.mjs?v=560',
    'search-evidence-ui.js?v=560',
    'food-evidence-pure.mjs?v=560',
    'food-evidence-pure.mjs',
    'search-policy-pure.mjs',
    'food-evidence.js?v=560',
    'food-evidence.js',
    'search-store.js?v=560',
    'search-registry.js?v=560',
    'search-adapters.js?v=560',
    'search-tool-loop.js?v=560',
    'search-settings.js?v=560',
    'ai-json-pure.mjs?v=560',
    'ai-routing.js?v=560',
    'ai-model-visual.js?v=560',
    'ai-task-settings.js?v=560',
    'ai-provider-manager.js?v=560',
    'report-version-pure.js?v=560',
    'health-weight.js?v=560',
    'pr-tracker.js?v=560',
    'volume-heatmap.js?v=560',
    'report-metrics-pure.js?v=560',
    'report-panel.js?v=560',
    'plan-chains.js?v=560',
    'plan-progression.js?v=560',
    'rehab-policy.js?v=560',
    'plan-store.js?v=560',
    'plan-feedback.js?v=560',
    'plan-cooldown.js?v=560',
    'plan-equipment.js?v=560',
    'plan-ui.js?v=560',
    'rehab-progression-pure.js?v=560',
    'plan-store-pure.js?v=560',
    'backup-import-pure.js?v=560',
    'backup-ring-pure.js?v=560',
    'backup.js?v=560',
    'sync-ui.js?v=560',
    'sync-adapters.js?v=560',
    'sync.js?v=560',
    'sync-pure.js?v=560',
    'sync-status.js?v=560',
    // Offline Workout first-open loader closure; these do not execute until needed.
    'voice-engine.js?v=560',
    'voice-cache.js?v=560',
    'voice-webspeech-adapter.js?v=560',
    'voice-legado-adapter.js?v=560',
    'workout-voice.js?v=560',
    'workout-readiness.js?v=560',
    'strength-form.js?v=560',
    'weekly-plan.js?v=560',
    'plan-auto-adjust.js?v=560',
    'swipe-actions.js?v=560',
    'workout-system.js?v=560',
    'workout-wakelock.js?v=560',
    'workout-media-session.js?v=560',
    'workout-pip.js?v=560',
    'workout-core.js?v=560',
    'workout-cardio-pure.js?v=560',
    'workout-cardio.js?v=560',
    'workout-engine.js?v=560',
    'workout-tab-lock.js?v=560',
    'workout-state.js?v=560',
    'training-dose-pure.js?v=560',
    'training-catalog-pure.js?v=560',
    'training-migration-pure.js?v=560',
    'training-compiler-pure.js?v=560',
    'training-ui.js?v=560',
    'training-runtime.js?v=560',
    'app-update.js?v=560',
    'sheet-drag.js?v=560',
    'm3e-ripple.js?v=560',
    'toast.js?v=560',
    'error-bus.js?v=560',
    'i18n.js?v=560',
    'a11y-focus-trap.js?v=560',
    // V7 ESM shell: bootstrap is versioned; its static import graph resolves to unversioned URLs.
    'src/app/bootstrap.js?v=560',
    'src/app/context.js',
    'src/app/events.js',
    'src/app/feature-registry.js?v=560',
    'src/app/lifecycle.js',
    'src/app/router.js',
    // A first offline Coach entry must not depend on a prior online Coach visit.
    'ai-store.js?v=560',
    'ai-profile.js?v=560',
    'ai-model-cache.js?v=560',
    'ai-models.js?v=560',
    'ai-api.js?v=560',
    'ai-pricing.js?v=560',
    'ai-templates.js?v=560',
    'advice-template-manager.js?v=560',
    'advice-rules.js?v=560',
    'plan-analytics.js?v=560',
    'advice-panel.js?v=560',
    'coach-context.js?v=560',
    'advice-attachments.js?v=560',
    'advice-render.js?v=560',
    'advice-prompt.js?v=560',
    'advice-stream-renderer.js?v=560',
    'routine-library.js?v=560',
    'ai-vision-pure.mjs?v=560',
    'routine-plan.js?v=560',
    'storage/local-ai-config-restore.js',
    'storage/local-ai-config-export.js',
    'storage/local-backup-ai.js',
    'storage/local-restore-generation.js',
    'storage/working-revision.js',
    'storage/goal-kv-write.js',
    'storage/goal-emergency-codec.js',
    'storage/goal-emergency-journal.js',
    'storage/emergency-recovery-selection.js',
    'storage/working-row-commit.js',
    'storage/staged-snapshot.js',
    'storage/persist-drain.js',
    'storage/ready-waiter.js',
    'storage/staged-facade.js',
    'storage/migration-handoff.js',
    'storage/legacy-migration-native.js',
    'src/features/coach/turn-persistence.js',
    'storage/authority-unavailable.js',
    'storage/legacy-advice-version.js',
    'storage/local-restore-adapter.js',
    'ai-model-catalog-pure.mjs',
    'ai-reasoning-pure.mjs',
    'src/features/coach/session-data.js',
    'src/features/coach/session-title.js',
    'storage/coach-title-metadata.js',
    'storage/coach-index-read.js',
    'src/features/coach/coach-paged-list.js',
    'src/features/coach/tide-conversations.js',
    'src/features/coach/index.js?v=560',
    'src/features/coach/tide-layout.js',
    'src/features/coach/tide-scaffold.js',
    'src/features/coach/composer-viewport.js',
    'src/features/coach/tide-reasoning.js?v=560',
    'src/features/coach/tide-history.js',
    'src/features/coach/tide-evidence.js',
    'src/features/coach/tide-jumps.js',
    'src/features/coach/tide-attachments.js',
    'src/features/coach/tide-model-picker.js?v=560',
    'src/features/plan-studio/index.js',
    'src/features/plan-studio/host.js',
    'training-compiler-pure.js',
    'src/features/plan-studio/model.js',
    'src/features/plan-studio/rooms.js',
    'src/features/plan-studio/brief.js',
    'src/features/plan-studio/week.js',
    'src/features/plan-studio/review.js',
    'src/features/profile/index.js',
    'src/features/profile/tide-route.js',
    'src/features/profile/tide-view.js',
    'src/features/profile/tide-catalog.js',
    'src/features/profile/tide-panels.js',
    'src/features/profile/tide-pane-editors.js',
    'src/features/profile/tide-health.js',
    'src/features/profile/tide-rx.js',
    'src/features/profile/tide-rx-review.js',
    'src/features/profile/tide-goals.js',
    'src/features/profile/theme-sheet.js',
    'src/features/profile/tide-appearance.js',
    'src/features/profile/tide-palette.js',
    'src/features/profile/tide-task-routes.js',
    'src/features/profile/tide-services.js',
    'src/features/profile/tide-sync.js',
    'src/features/profile/tide-backup.js',
    'src/features/profile/tide-system.js',
    'src/features/profile/tide-library.js',
    'src/features/profile/tide-voice.js',
    'src/features/profile/tide-provider-room.js',
    'src/features/profile/model-batch.js',
    'src/features/profile/catalog-mutation.js',
    'src/features/profile/provider-catalog-ops.js',
    'src/features/profile/provider-model-section.js',
    'src/features/profile/provider-manual-capabilities.js',
    'src/features/profile/provider-capability-editor.js',
    'src/features/profile/tide-search-room.js',
    'src/features/profile/tide-ai-insights.js',
    'src/features/profile/tide-prompt-room.js',
    'src/features/profile/tide-prompt-editor.js',
    'src/features/profile/training-schedule-editor.js',
    'src/features/profile/training-schedule-settings.js',
    'src/features/profile/training-schedule-preflight.js',
    'src/features/records/index.js',
    'src/features/records/snapshot.js',
    'src/features/records/tide-view.js',
    'src/features/records/tide-journal.js',
    'src/features/records/tide-ledger.js',
    'src/features/records/tide-report.js',
    'src/features/records/tide-training-lenses.js',
    'src/features/records/tide-weight-sheet.js',
    'src/features/records/tide-weight.js',
    'src/features/records/tide-weight-range.js',
    'css-src/66-tide-weight-range.css?v=560',
    'css-src/66-tide-records-editorial.css?v=560',
    'src/features/records/health-import-pure.js',
    'src/features/records/tide-health-import.js',
    'css-src/66-tide-health-import.css?v=560',
    'src/features/records/tide-diet-form.js',
    'src/features/records/food-alias-dedupe.js',
    'src/features/records/food-alias-dedupe.js?v=560',
    'src/features/records/tide-exercise-sheet.js',
    'src/features/records/subviews.js',
    'src/features/today/index.js',
    'src/features/today/view.js',
    'src/features/today/task-room.js',
    'src/features/today/feedback-room.js',
    'src/features/today/snapshot.js',
    'src/features/workout/index.js',
    'src/features/workout/tide-view.js',
    'src/features/workout/tide-progress.js',
    'src/features/workout/tide-preparation.js',
    'src/features/workout/tide-preparation-facts.js',
    'src/features/workout/tide-cardio.js',
    'src/features/workout/tide-context.js',
    'src/features/workout/tide-picker.js',
    'src/features/workout/tide-dose-view.js',
    'src/features/workout/tide-training-sheet.js',
    'src/features/workout/tide-live-info.js',
    'src/features/workout/tide-library-sheet.js',
    'src/features/workout/tide-launch.js',
    'src/features/workout/tide-manual-log.js',
    'src/features/workout/tide-setup-sheet.js',
    'src/features/workout/tide-stop-sheet.js',
    'src/features/workout/tide-settlement.js',
    'src/features/workout/tide-recovery.js',
    'src/features/workout/settlement-commit.js?v=560',
    'src/features/plan-studio/manual-completion.js?v=560',
    'src/features/workout/tide-plan-feedback.js',
    'src/features/workout/tide-batch.js',
    'src/features/workout/tide-plan-routine.js',
    'src/features/workout/tide-action-history.js',
    'css-src/69-tide-plan-ai.css?v=560',
    'css-src/65-tide-training-sheet.css?v=560',
    'src/features/workout/tide-import-preview.js',
    'css-src/65-tide-import.css?v=560',
    'css-src/65-tide-dose.css?v=560',
    'css-src/65-tide-picker.css?v=560',
    'src/legacy/adapters/data.js',
    'src/legacy/adapters/index.js',
    'src/legacy/adapters/services.js',
    'src/legacy/adapters/storage.js',
    'src/ui/effects/index.js',
    'src/ui/effects/tide-wave.js',
    'src/ui/navigation/bottom-nav.js',
    'src/ui/navigation/quick-record.js',
    'src/ui/navigation/tide-quick-dialog.js',
    'src/ui/primitives/secondary-surfaces.js',
    'i18n/zh-CN.json?v=560',
    'i18n/en-US.json?v=560',
    'manifest.json'
    , 'favicon.ico'
];

let voiceTtsHosts = new Set();
const CURRENT_SYNC_LAZY_ASSETS = new Set([
    'storage/s3-append-scope-pure.js',
    'storage/s3-append-dispatch-pure.js',
    'storage/s3-append-native-adapter-pure.js',
    'storage/s3-append-business-projection-pure.js',
    'storage/s3-append-protocol-pure.js',
    'storage/s3-append-epoch-pure.js',
    'storage/s3-append-verified-cache-pure.js',
    'storage/sync-conflict-review.mjs',
    'src/features/profile/tide-append-conflict-review-pure.js',
    'src/features/profile/tide-append-epoch-review-pure.js',
]);
const RUNTIME_CACHE_FIRST_ASSETS = new Set([
    'assets/model-icons/claude.svg',
    'assets/model-icons/deepseek.svg',
    'assets/model-icons/doubao.svg',
    'assets/model-icons/gemini.svg',
    'assets/model-icons/glm.svg',
    'assets/model-icons/grok.svg',
    'assets/model-icons/kimi.svg',
    'assets/model-icons/lobe-1.107.0/baichuan.svg',
    'assets/model-icons/lobe-1.107.0/claude.svg',
    'assets/model-icons/lobe-1.107.0/cohere.svg',
    'assets/model-icons/lobe-1.107.0/deepseek.svg',
    'assets/model-icons/lobe-1.107.0/openai.svg',
    'assets/model-icons/lobe-1.107.0/codex.svg',
    'assets/model-icons/lobe-1.107.0/grok.svg',
    'assets/model-icons/lobe-1.107.0/doubao.svg',
    'assets/model-icons/lobe-1.107.0/gemini.svg',
    'assets/model-icons/lobe-1.107.0/gemma.svg',
    'assets/model-icons/lobe-1.107.0/glm.svg',
    'assets/model-icons/lobe-1.107.0/hunyuan.svg',
    'assets/model-icons/lobe-1.107.0/kimi.svg',
    'assets/model-icons/lobe-1.107.0/llama.svg',
    'assets/model-icons/lobe-1.107.0/minimax.svg',
    'assets/model-icons/lobe-1.107.0/mistral.svg',
    'assets/model-icons/lobe-1.107.0/nemotron.svg',
    'assets/model-icons/lobe-1.107.0/perplexity.svg',
    'assets/model-icons/lobe-1.107.0/qwen.svg',
    'assets/model-icons/lobe-1.107.0/spark.svg',
    'assets/model-icons/lobe-1.107.0/stepfun.svg',
    'assets/model-icons/lobe-1.107.0/wenxin.svg',
    'assets/model-icons/lobe-1.107.0/yi.svg',
    'assets/model-icons/mimo.svg',
    'assets/model-icons/minimax.svg',
    'assets/model-icons/openai.svg',
    'assets/model-icons/qwen.svg',
    'assets/heic2any.min.js'
]);
const RELEASE_READY_KEY = `__release_ready__?v=${CACHE_VERSION}`;
const LEGACY_UPGRADE_NAVIGATION_PATH = '__legacy_upgrade_navigation__';
const LEGACY_NAVIGATION_TIMEOUT_MS = 5000;
const LEGACY_NAVIGATION_GRACE_MS = 3000;
const LEGACY_NAVIGATION_MAX_ROUNDS = 12;
let releasePrecachePromise = null;
let legacyMigrationPromise = null;
let legacyMigrationTimer = null;
let legacyMigrationRounds = 0;
let cleanupOldCachesPromise = null;
const legacyNavigationAttempts = new Map();
const pageReadyClientIds = new Set();
/** Clients with update-sensitive work — hard navigate must not interrupt them. */
const clientDeferClientIds = new Set();

async function isReleaseCacheReady() {
    const cache = await caches.open(CACHE);
    return !!(await cache.match(RELEASE_READY_KEY));
}

async function precacheReleaseAssets() {
    if (!releasePrecachePromise) {
        releasePrecachePromise = (async () => {
            const cache = await caches.open(CACHE);
            await Promise.all(ASSETS.map((asset) => cache.add(asset)));
            await cache.put(RELEASE_READY_KEY, new Response(CACHE_ASSET_REVISION, {
                headers: { 'content-type': 'text/plain' }
            }));
        })().catch((error) => {
            releasePrecachePromise = null;
            throw error;
        });
    }
    return releasePrecachePromise;
}

function legacyUpgradeNavigationRequest(clientId) {
    const base = self.registration?.scope || `${location.origin}/`;
    const url = new URL(LEGACY_UPGRADE_NAVIGATION_PATH, base);
    url.searchParams.set('client', clientId);
    url.searchParams.set('v', CACHE_VERSION);
    return new Request(url.href);
}

async function queueLegacyUpgradeNavigation(source) {
    const clientId = String(source?.id || '');
    const clientUrl = String(source?.url || '');
    if (!clientId || !clientUrl) return;
    const cache = await caches.open(CACHE);
    await cache.put(legacyUpgradeNavigationRequest(clientId), new Response(clientUrl, {
        headers: { 'content-type': 'text/plain' }
    }));
}

async function queueLegacyUpgradeNavigationForAllClients() {
    // Every open tab must migrate independently. Queuing only e.source leaves
    // sibling tabs on the old document while the new worker/cache are already active.
    const clientsApi = self.clients;
    if (!clientsApi || typeof clientsApi.matchAll !== 'function') return;
    const windows = await clientsApi.matchAll({ type: 'window', includeUncontrolled: true });
    await Promise.all((windows || []).map((client) => queueLegacyUpgradeNavigation(client)));
}

function legacyUpgradeUrl(urlText) {
    const url = new URL(urlText);
    url.searchParams.set('__rehab_upgrade', CACHE_VERSION);
    return url.href;
}

async function legacyUpgradeNavigationRequests(cache) {
    const requests = await cache.keys();
    return requests.filter((request) => {
        const url = new URL(request.url);
        return url.pathname.endsWith(LEGACY_UPGRADE_NAVIGATION_PATH)
            && url.searchParams.get('v') === CACHE_VERSION;
    });
}

async function acknowledgeV327Page(source) {
    const clientId = String(source?.id || '');
    if (clientId) pageReadyClientIds.add(clientId);
    if (!clientId) return;
    const cache = await caches.open(CACHE);
    await cache.delete(legacyUpgradeNavigationRequest(clientId));
}

async function pruneStaleLegacyUpgradeMarkers() {
    const cache = await caches.open(CACHE);
    const queued = await legacyUpgradeNavigationRequests(cache);
    await Promise.all(queued.map(async (request) => {
        const clientId = new URL(request.url).searchParams.get('client');
        if (!clientId) {
            await cache.delete(request);
            return;
        }
        const client = await self.clients.get(clientId);
        if (!client) {
            await cache.delete(request);
            return;
        }
        // A live client that already reported PAGE_READY for this release no longer
        // needs a forced navigate (typical after controllerchange reload changes id).
        if (pageReadyClientIds.has(clientId)) {
            await cache.delete(request);
        }
    }));
}

async function clearAllLegacyUpgradeMarkers() {
    const cache = await caches.open(CACHE);
    const queued = await legacyUpgradeNavigationRequests(cache);
    await Promise.all(queued.map((request) => cache.delete(request)));
}

async function allLiveClientsPageReady() {
    const clientsApi = self.clients;
    if (!clientsApi || typeof clientsApi.matchAll !== 'function') return false;
    const windows = await clientsApi.matchAll({ type: 'window', includeUncontrolled: true });
    if (!windows || !windows.length) return false;
    return windows.every((client) => pageReadyClientIds.has(String(client.id || '')));
}

function notifyLegacyRefreshRequired(client) {
    client?.postMessage?.({
        type: 'UPDATE_REFRESH_REQUIRED',
        version: CACHE_VERSION,
        message: "\u66f4\u65b0\u5df2\u5b8c\u6210\uff0c\u8bf7\u5237\u65b0\u9875\u9762"
    });
}

async function navigateLegacyUpgradeClient(cache, request) {
    const response = await cache.match(request);
    if (!response) return 'missing-marker';

    const clientId = new URL(request.url).searchParams.get('client');
    if (!clientId) {
        await cache.delete(request);
        return 'missing-client-id';
    }
    if (legacyNavigationAttempts.has(clientId)) return legacyNavigationAttempts.get(clientId);

    const attempt = (async () => {
        const client = await self.clients.get(clientId);
        if (!client || typeof client.navigate !== 'function') {
            await cache.delete(request);
            return 'client-gone';
        }

        // Skip clients that already paint the current release (apply-tab controllerchange
        // reload). Keep the marker until PAGE_READY so a half-upgraded tab is retried.
        try {
            const currentUrl = new URL(client.url || '');
            if (currentUrl.searchParams.get('__rehab_upgrade') === CACHE_VERSION) {
                return 'already-upgrading';
            }
        } catch {}

        if (pageReadyClientIds.has(clientId)) {
            await cache.delete(request);
            return 'already-ready';
        }

        // Prefer soft refresh. Controlled legacy pages (v326+) already reload once on
        // controllerchange; a simultaneous client.navigate produced the dual-tab nav=2
        // mixed-count failure. Soft-notify first, hard-navigate only if the client is
        // still live without PAGE_READY after the grace window.
        notifyLegacyRefreshRequired(client);

        let liveUrl = '';
        try { liveUrl = String(client.url || ''); } catch { liveUrl = ''; }
        const fallbackUrl = await response.text();
        const candidate = liveUrl || fallbackUrl;
        const target = legacyUpgradeUrl(candidate);

        await new Promise((resolve) => setTimeout(resolve, LEGACY_NAVIGATION_GRACE_MS));

        if (pageReadyClientIds.has(clientId)) {
            await cache.delete(request);
            return 'soft-ready';
        }
        // Active training / drafts: never hard-navigate this tab. Keep marker + soft notify
        // so it upgrades only after the client clears deferral (session end / save).
        if (clientDeferClientIds.has(clientId)) {
            const stillDeferred = await self.clients.get(clientId);
            if (stillDeferred) notifyLegacyRefreshRequired(stillDeferred);
            return 'deferred-for-session';
        }
        const stillAfterGrace = await self.clients.get(clientId);
        if (!stillAfterGrace || typeof stillAfterGrace.navigate !== 'function') {
            await cache.delete(request);
            return 'soft-gone';
        }
        try {
            const stillUrl = new URL(stillAfterGrace.url || '');
            if (stillUrl.searchParams.get('__rehab_upgrade') === CACHE_VERSION) {
                return 'already-upgrading';
            }
        } catch {}

        let timeoutId = null;
        const navigation = Promise.resolve()
            .then(() => stillAfterGrace.navigate(target))
            .then(async (navigated) => {
                if (timeoutId !== null) clearTimeout(timeoutId);
                // Keep the marker until PAGE_READY (or client disappearance). Deleting it
                // on navigate resolve races dual-tab cache cleanup: the peer can appear
                // "marker-free" while its replacement document is still booting.
                if (pageReadyClientIds.has(clientId)) {
                    await cache.delete(request);
                    return navigated === null ? 'navigated-null-ready' : 'resolved-ready';
                }
                return navigated === null ? 'navigated-null' : 'resolved';
            }, (error) => {
                if (timeoutId !== null) clearTimeout(timeoutId);
                console.warn('[sw] legacy client navigation will retry', clientId, error && error.message);
                notifyLegacyRefreshRequired(stillAfterGrace);
                return 'rejected';
            });
        const timeout = new Promise((resolve) => {
            timeoutId = setTimeout(() => {
                void (async () => {
                    const still = await self.clients.get(clientId);
                    if (!still) {
                        await cache.delete(request);
                        resolve('timeout-gone');
                        return;
                    }
                    if (pageReadyClientIds.has(clientId)) {
                        await cache.delete(request);
                        resolve('timeout-ready');
                        return;
                    }
                    notifyLegacyRefreshRequired(still);
                    resolve('timeout');
                })();
            }, LEGACY_NAVIGATION_TIMEOUT_MS);
        });
        return Promise.race([navigation, timeout]);
    })().finally(() => {
        legacyNavigationAttempts.delete(clientId);
    });
    legacyNavigationAttempts.set(clientId, attempt);
    return attempt;
}

async function navigateLegacyUpgradeClients() {
    const cache = await caches.open(CACHE);
    const queued = await legacyUpgradeNavigationRequests(cache);

    // Each legacy client migrates independently. Keep a marker until navigation
    // succeeds or that client disappears so one failure cannot block claim/retry.
    await Promise.allSettled(queued.map((request) => navigateLegacyUpgradeClient(cache, request)));
}

function migrateLegacyUpgradeClients() {
    if (!legacyMigrationPromise) {
        legacyMigrationPromise = navigateLegacyUpgradeClients().finally(() => {
            legacyMigrationPromise = null;
        });
    }
    return legacyMigrationPromise;
}

function scheduleLegacyUpgradeMigration(delayMs = LEGACY_NAVIGATION_GRACE_MS) {
    if (legacyMigrationTimer !== null) return;
    if (legacyMigrationRounds >= LEGACY_NAVIGATION_MAX_ROUNDS) return;
    legacyMigrationTimer = setTimeout(() => {
        legacyMigrationTimer = null;
        legacyMigrationRounds += 1;
        void (async () => {
            try {
                await pruneStaleLegacyUpgradeMarkers();
                if (await allLiveClientsPageReady()) {
                    await clearAllLegacyUpgradeMarkers();
                    await cleanupOldCachesIfLegacyMigrationComplete();
                    return;
                }
                await migrateLegacyUpgradeClients();
                await pruneStaleLegacyUpgradeMarkers();
                if (await allLiveClientsPageReady()) {
                    await clearAllLegacyUpgradeMarkers();
                }
                const cleaned = await cleanupOldCachesIfLegacyMigrationComplete();
                if (cleaned) return;
                if (legacyMigrationRounds >= LEGACY_NAVIGATION_MAX_ROUNDS) {
                    // Stop auto-navigation after the budget. force only re-evaluates and
                    // drops markers for clients that already disappeared — live non-ready
                    // tabs keep their marker + legacy cache until PAGE_READY, gone, or a
                    // later explicit evaluation (no infinite polling, no forced delete).
                    await cleanupOldCachesIfLegacyMigrationComplete({ force: true });
                    return;
                }
                scheduleLegacyUpgradeMigration(Math.max(LEGACY_NAVIGATION_TIMEOUT_MS, LEGACY_NAVIGATION_GRACE_MS));
            } catch (error) {
                console.warn('[sw] legacy migration failed', error && error.message);
                if (legacyMigrationRounds < LEGACY_NAVIGATION_MAX_ROUNDS) {
                    scheduleLegacyUpgradeMigration(Math.max(LEGACY_NAVIGATION_TIMEOUT_MS, LEGACY_NAVIGATION_GRACE_MS));
                }
            }
        })();
    }, Math.max(0, Number(delayMs) || 0));
}

function isLegacyTrainingCache(name) {
    return name !== CACHE && String(name || '').startsWith('training-assistant-');
}

async function deleteLegacyTrainingCaches() {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => isLegacyTrainingCache(key)).map((key) => caches.delete(key)));
}

async function cleanupOldCachesIfLegacyMigrationComplete(options = {}) {
    // Single-flight: concurrent PAGE_READY / activate / schedule paths must share one
    // evaluation so one call cannot delete while another still sees live markers.
    //
    // force=true is an idempotent re-evaluation: re-enumerate live clients and drop
    // markers for clients that already disappeared (or already reported PAGE_READY).
    // It never overrides live non-ready safety — old caches stay while any live
    // window is mid-migration.
    if (cleanupOldCachesPromise) return cleanupOldCachesPromise;
    cleanupOldCachesPromise = (async () => {
        // force is accepted for API compatibility (max-round / explicit re-eval) but
        // intentionally unused as a safety bypass: live readiness always wins.
        void options;
        await pruneStaleLegacyUpgradeMarkers();
        const cache = await caches.open(CACHE);
        const clientsApi = self.clients;
        const windows = (clientsApi && typeof clientsApi.matchAll === 'function')
            ? await clientsApi.matchAll({ type: 'window', includeUncontrolled: true })
            : [];
        const liveIds = new Set((windows || []).map((client) => String(client.id || '')).filter(Boolean));
        const queued = await legacyUpgradeNavigationRequests(cache);
        let liveMarkers = 0;
        await Promise.all(queued.map(async (request) => {
            const clientId = new URL(request.url).searchParams.get('client');
            // Drop markers for gone clients, ready clients, or malformed entries.
            if (!clientId || !liveIds.has(clientId) || pageReadyClientIds.has(clientId)) {
                await cache.delete(request);
                return;
            }
            liveMarkers += 1;
        }));

        // Live non-ready migration markers are authoritative: a sibling tab still
        // mid-migration must keep the previous training-assistant cache offline.
        if (liveMarkers > 0) return false;

        // Soft-reload races can drop the old clientId/marker before the replacement
        // document posts PAGE_READY. While any live window is not ready for this
        // release, retain legacy caches.
        if (windows && windows.length) {
            const allReady = windows.every((client) => pageReadyClientIds.has(String(client.id || '')));
            if (!allReady) return false;
        }

        if (await allLiveClientsPageReady() || !windows || !windows.length) {
            await clearAllLegacyUpgradeMarkers();
        }
        if ((await legacyUpgradeNavigationRequests(cache)).length) return false;
        await deleteLegacyTrainingCaches();
        return true;
    })().finally(() => {
        cleanupOldCachesPromise = null;
    });
    return cleanupOldCachesPromise;
}

self.addEventListener('install', (e) => {
    e.waitUntil((async () => {
        // A first install is safe to activate immediately. An update must remain waiting
        // until its caller has prepared the release and explicitly requests activation.
        if (!self.registration.active) {
            await precacheReleaseAssets();
            await self.skipWaiting();
        }
    })());
});

self.addEventListener('activate', (e) => {
    e.waitUntil((async () => {
        // Claim first so pages can observe the new controller. Re-queue every
        // window client after claim (waiting-worker matchAll can miss siblings).
        // Only schedule navigation after requeue settles; never await navigate().
        await self.clients.claim();
        const keys = await caches.keys();
        const hasLegacyCaches = keys.some((key) => key !== CACHE && String(key).startsWith('training-assistant-v'));
        const cache = await caches.open(CACHE);
        const alreadyQueued = await legacyUpgradeNavigationRequests(cache);
        if (hasLegacyCaches || alreadyQueued.length) {
            try {
                await queueLegacyUpgradeNavigationForAllClients();
            } catch (error) {
                console.warn('[sw] legacy requeue failed', error && error.message);
            }
            // Immediate pass for sibling tabs; grace pass covers apply-tab reload races.
            scheduleLegacyUpgradeMigration(0);
        }
        // Cleanup only removes old caches when no markers remain; never waits on navigate.
        await cleanupOldCachesIfLegacyMigrationComplete();
    })());
});

self.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'SKIP_WAITING') {
        e.waitUntil((async () => {
            try {
                await precacheReleaseAssets();
                // script-url-normalize only promotes the versioned registration URL after the
                // release is already active; do not re-queue legacy navigations for that path.
                if (e.data.source !== 'startup-barrier-v327' && e.data.source !== 'script-url-normalize') {
                    legacyMigrationRounds = 0;
                    await queueLegacyUpgradeNavigationForAllClients();
                    // Source may be missing from matchAll in some harnesses; keep it queued.
                    await queueLegacyUpgradeNavigation(e.source);
                }
                await self.skipWaiting();
            } catch (error) {
                e.source?.postMessage?.({
                    type: 'RELEASE_FAILED',
                    version: CACHE_VERSION,
                    message: '新版资源准备失败，请检查网络后重试'
                });
            }
        })());
    }
    if (e.data && e.data.type === 'GET_VERSION' && e.source && typeof e.source.postMessage === 'function') {
        e.waitUntil((async () => {
            e.source.postMessage({
                type: 'VERSION',
                requestId: e.data.requestId,
                version: CACHE_VERSION,
                precacheReady: await isReleaseCacheReady()
            });
        })());
    }
    if (e.data && e.data.type === 'PREPARE_RELEASE' && e.source && typeof e.source.postMessage === 'function') {
        e.waitUntil((async () => {
            try {
                await precacheReleaseAssets();
                e.source.postMessage({ type: 'RELEASE_READY', requestId: e.data.requestId, version: CACHE_VERSION });
            } catch (error) {
                e.source.postMessage({
                    type: 'RELEASE_FAILED',
                    requestId: e.data.requestId,
                    version: CACHE_VERSION,
                    message: '新版资源准备失败，请检查网络后重试'
                });
            }
        })());
    }
    if (e.data && e.data.type === 'V327_PAGE_READY') {
        e.waitUntil((async () => {
            // Only the current release may clear a migration marker. An old
            // document acknowledging readiness would drop a sibling tab's
            // pending navigate and leave a mixed worker/document state.
            if (String(e.data.version || '') !== CACHE_VERSION) {
                scheduleLegacyUpgradeMigration(0);
                return;
            }
            const readyId = String(e.source?.id || '');
            if (readyId) clientDeferClientIds.delete(readyId);
            await acknowledgeV327Page(e.source);
            // Ready only clears this client's marker. Old caches stay until every
            // live client is ready (or gone) — never on the first PAGE_READY alone.
            await cleanupOldCachesIfLegacyMigrationComplete();
            scheduleLegacyUpgradeMigration(0);
        })());
    }
    if (e.data && (e.data.type === 'UPDATE_DEFER_FOR_CLIENT' || e.data.type === 'UPDATE_DEFER_FOR_SESSION')) {
        e.waitUntil((async () => {
            const clientId = String(e.source?.id || '');
            if (!clientId) return;
            clientDeferClientIds.add(clientId);
            // Soft-notify only; do not hard-navigate while deferred.
            try {
                const client = await self.clients.get(clientId);
                if (client) notifyLegacyRefreshRequired(client);
            } catch {}
        })());
    }
    if (e.data && (e.data.type === 'UPDATE_CLIENT_CLEAR' || e.data.type === 'UPDATE_SESSION_CLEAR')) {
        e.waitUntil((async () => {
            const clientId = String(e.source?.id || '');
            if (!clientId) return;
            clientDeferClientIds.delete(clientId);
            // Deferral ended — re-evaluate pending legacy migrations for this client.
            scheduleLegacyUpgradeMigration(0);
        })());
    }
    if (e.data && e.data.type === 'EVALUATE_CACHE_CLEANUP') {
        e.waitUntil((async () => {
            if (String(e.data.version || '') !== CACHE_VERSION) return;
            await cleanupOldCachesIfLegacyMigrationComplete();
        })());
    }
    if (e.data && e.data.type === 'VOICE_TTS_HOSTS') {
        voiceTtsHosts = new Set((e.data.hosts || []).map(host => String(host || '').toLowerCase()).filter(Boolean));
    }
});

// A few native ESM imports intentionally pin URLs from the earlier split bundles.
// The exact alias may ONLY use the current release's prefetched body, never an old cache.
const PINNED_ESM_REVISION = '536';
const PINNED_ESM_PATHS = ['training-dose-pure.js', 'ai-reasoning-pure.mjs'];
function currentReleasePinnedModule(url) {
    if (url.search !== '?v=' + PINNED_ESM_REVISION) return null;
    const scope = self.registration?.scope || location.origin + '/';
    for (const path of PINNED_ESM_PATHS) {
        const canonical = new URL(path, scope);
        if (url.pathname === canonical.pathname) {
            canonical.searchParams.set('v', CACHE_VERSION);
            return canonical.href;
        }
    }
    return null;
}

function isVersionedAsset(url) {
    return url.searchParams.has('v');
}

function isRuntimeCacheFirstAsset(url, assets=RUNTIME_CACHE_FIRST_ASSETS) {
    const pathname = url.pathname.replace(/^\/+/, '');
    if (assets.has(pathname)) return true;
    return [...assets].some((asset) => pathname.endsWith('/' + asset));
}

async function fetchRuntimeCacheFirst(request,currentOnly=false) {
    const source=currentOnly?await caches.open(CACHE):caches;
    const cached = await source.match(request);
    if (cached) return cached;
    try {
        const res = await fetch(request, { credentials: 'same-origin', cache: 'no-store' });
        if (res && res.ok) {
            const clone = res.clone();
            const cache = await caches.open(CACHE);
            await cache.put(request, clone).catch(() => {});
        }
        return res;
    } catch (err) {
        const fallback = await source.match(request);
        if (fallback) return fallback;
        throw err;
    }
}

async function fetchNavigation(request) {
    try {
        const res = await fetch(request, { cache: 'no-store' });
        if (res && res.ok) {
            const cache = await caches.open(CACHE);
            await cache.put('index.html', res.clone()).catch(() => {});
        }
        return res;
    } catch (err) {
        const cached = await caches.match('index.html') || await caches.match('./index.html') || await caches.match('/index.html');
        if (cached) return cached;
        throw err;
    }
}

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (event.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share-import')) {
        event.respondWith((async () => {
            try {
                const form = await event.request.formData();
                const file = form.get('file');
                if (file && typeof file.text === 'function') {
                    const text = await file.text();
                    const cache = await caches.open('rehab-share-inbox-v1');
                    const headers = new Headers({
                        'Content-Type': 'text/plain; charset=utf-8',
                        'X-Rehab-File-Name': String(file.name || 'shared-bridge.json')
                    });
                    await cache.put(new Request('./__rehab_share_inbox_latest'), new Response(text, { headers }));
                }
            } catch {}
            return Response.redirect('./index.html?shortcut=records&shareImport=1', 303);
        })());
        return;
    }
    if (event.request.method !== 'GET') return;
    if (url.pathname.startsWith('/__rehab/search')) return;
    if (voiceTtsHosts.has(url.hostname.toLowerCase())) {
        event.respondWith(fetch(event.request));
        return;
    }
    if (url.origin !== location.origin) return;

    if (event.request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === '/') {
        event.respondWith(fetchNavigation(event.request));
        return;
    }

    if(isRuntimeCacheFirstAsset(url,CURRENT_SYNC_LAZY_ASSETS)){
        event.respondWith(fetchRuntimeCacheFirst(event.request,true));
        return;
    }

    if (isRuntimeCacheFirstAsset(url)) {
        event.respondWith(fetchRuntimeCacheFirst(event.request));
        return;
    }

    if (isVersionedAsset(url)) {
        if (url.searchParams.get('v') !== CACHE_VERSION) {
            const pinned = currentReleasePinnedModule(url);
            if (pinned) {
                event.respondWith((async () => {
                    const current = await caches.open(CACHE);
                    const cached = await current.match(pinned);
                    return cached || fetch(event.request, { credentials: 'same-origin', cache: 'no-store' });
                })());
                return;
            }
            event.respondWith(fetch(event.request, { credentials: 'same-origin', cache: 'no-store' }));
            return;
        }
        // Cache-first for hashed assets: avoids slow waterfall on tab switch.
        event.respondWith((async () => {
            const cached = await caches.match(event.request);
            if (cached) return cached;
            try {
                const res = await fetch(event.request, { credentials: 'same-origin', cache: 'no-store' });
                if (res && res.ok) {
                    const clone = res.clone();
                    const cache = await caches.open(CACHE);
                    await cache.put(event.request, clone).catch(() => {});
                }
                return res;
            } catch (err) {
                const fallback = await caches.match(event.request);
                if (fallback) return fallback;
                throw err;
            }
        })());
        return;
    }

    // Network-first for unversioned dynamic data.
    event.respondWith((async () => {
        try {
            const res = await fetch(event.request);
            if (res && res.ok) {
                const clone = res.clone();
                const cache = await caches.open(CACHE);
                await cache.put(event.request, clone).catch(() => {});
            }
            return res;
        } catch (err) {
            const cached = await caches.match(event.request);
            if (cached) return cached;
            throw err;
        }
    })());
});
