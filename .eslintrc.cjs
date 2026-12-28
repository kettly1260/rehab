module.exports = {
    extends: ['eslint:recommended'],
    parserOptions: { ecmaVersion: 2022, sourceType: 'script' },
    env: { browser: true, worker: true, es2022: true },
    ignorePatterns: [
        'build/**',
        'assets/**',
        '**/*.bak',
        'node_modules/**'
    ],
    rules: {
        // Repo is IIFE + window globals; keep rules pragmatic.
        'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
        'no-undef': 'error',
        eqeqeq: 'off',
        'prefer-const': 'warn',
        'no-empty': ['warn', { allowEmptyCatch: true }],
        'no-redeclare': 'off',
        'no-useless-escape': 'off',
        'no-constant-condition': 'off'
    },
    overrides: [
        {
            // V7 application code is native browser ESM. Keep the V6 classic-script
            // parser contract unchanged outside src/ during the staged migration.
            files: ['src/**/*.js', 'storage/backup-recovery.js', 'storage/recovery-domains.js', 'storage/local-*.js', 'storage/working-revision.js', 'storage/coach-index-read.js', 'storage/coach-title-metadata.js', 'storage/goal-kv-write.js', 'storage/goal-emergency-codec.js', 'storage/goal-emergency-journal.js', 'storage/emergency-recovery-selection.js', 'storage/working-row-commit.js', 'storage/staged-snapshot.js', 'storage/staged-facade.js', 'storage/migration-handoff.js', 'storage/legacy-migration-native.js', 'storage/authority-unavailable.js', 'storage/legacy-advice-version.js', 'storage/boot-main-mirror.js', 'storage/sync-conflict-review.mjs'],
            parserOptions: { sourceType: 'module' }
        },
        {
            files: ['*-pure.js', 'sync-pure.js', 'workout-*-pure.js', 'error-bus-pure.js', 'voice-engine.js', 'action-identity.js'],
            parserOptions: { sourceType: 'module' },
            env: { node: true }
        },
        {
            files: ['scripts/**/*.{mjs,js}', 'test/**/*.mjs'],
            parserOptions: { sourceType: 'module' },
            env: { node: true }
        },
        {
            // Browser pure modules: ESM parse only; do not enable Node globals.
            files: ['*-pure.mjs', 'ai-*-pure.mjs'],
            parserOptions: { sourceType: 'module' }
        },
        {
            files: ['tools/local-search/vendor/lib/**/*.js'],
            parserOptions: { sourceType: 'module' },
            env: { node: true }
        },
        {
            files: ['sw.js'],
            env: { serviceworker: true }
        },
        {
            files: ['**/*.js'],
            globals: {
                data: 'readonly', workout: 'readonly', sync: 'readonly', ai: 'readonly', theme: 'readonly', toast: 'readonly', cardio: 'readonly',
                errorBus: 'readonly', i18n: 'readonly', appUpdate: 'readonly', syncStatus: 'readonly', swipeActions: 'readonly', workoutState: 'readonly',
                workoutWakeLock: 'readonly', workoutMediaSession: 'readonly', advicePanel: 'readonly', focusTrap: 'readonly',
                ui: 'readonly', workoutEngine: 'readonly', onboarding: 'readonly', fooddb: 'readonly', adviceStreamRenderer: 'readonly'
            }
        }
    ]
};
