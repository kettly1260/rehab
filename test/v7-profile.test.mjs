import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { profileFeature, resolveProfileView } from '../src/features/profile/index.js';
import { PROFILE_ENTRIES, PROFILE_GROUPS, profileIdentity, profileTrainingSummary, searchProfileSettings, sectionForLegacy } from '../src/features/profile/tide-catalog.js';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('Tide Profile keeps the old hashes, normalizes unknown routes and restores the selected library pane', () => {
    for (const view of ['home', 'library', 'weightloss', 'ai', 'sync', 'experiments']) {
        assert.equal(resolveProfileView({ routineView: view }), view);
    }
    assert.equal(resolveProfileView({ routineView: 'unknown' }), 'home');
    assert.equal(resolveProfileView(null), 'home');
    assert.equal(profileFeature.id, 'profile');
    assert.equal(sectionForLegacy({ routineView: 'library', db: { libraryView: 'prescriptionActions' } }), 'prescription-actions');
    assert.equal(sectionForLegacy({ routineView: 'library', db: { libraryView: 'routines' } }), 'routines');
    assert.equal(sectionForLegacy({ routineView: 'ai' }), 'ai-overview');
    assert.match(source('src/features/profile/index.js'), /await import\('\.\/tide-view\.js'\)/);
});

test('Settings Studio searches fixed metadata across its complete inventory, not profile data or credentials', () => {
    assert.deepEqual(PROFILE_GROUPS.map(group => group.key), ['A', 'B', 'C', 'D', 'E', 'F']);
    const expected = ['health-profile', 'goals', 'prescriptions', 'actions', 'routines', 'equipment', 'ai-overview', 'ai-providers',
        'ai-tasks', 'ai-search', 'ai-prompts', 'ai-usage', 'appearance', 'voice', 'sync', 'backup', 'system'];
    assert.deepEqual([...PROFILE_ENTRIES.keys()], expected);
    assert.deepEqual(searchProfileSettings('ＷｅｂＤＡＶ 同步').map(item => item.id), ['sync']);
    assert.deepEqual(searchProfileSettings('GNMXL 推理').map(item => item.id), ['ai-tasks']);
    assert.deepEqual(searchProfileSettings('私人备份里的邮箱秘密'), []);
    assert.deepEqual(searchProfileSettings('  '), []);
});

test('Tide Profile projects original measurements, recorded Rx and prior training summaries without mutating them', () => {
    const today = '2026-12-17';
    const data = {
        logicalDateKey: () => today,
        recoveryIndex: () => 76,
        cfg: { mode: 'webdav' },
        db: {
            profile: { name: '档案 <仅文字>', height: 175 },
            health: {
                profile: { conditions: [{ label: '自述保留', source: 'self' }] },
                weights: [{ date: '2026-12-16', weight: 69.9 }, { date: today, weight: 65, deleted: 1 }],
                rehabWeekly: [
                    { weekStart: '2026-12-21', rxVersion: 'future' },
                    { weekStart: '2026-12-14', rxVersion: 'R9' },
                    { weekStart: '2026-12-15', rxVersion: 'deleted', deleted: 1 }
                ]
            },
            history: [
                { date: '2026-12-15 10:00', sessionId: 's1', duration: 1800, type: 'strength' },
                { date: '2026-12-16 10:00', sessionId: 's2', duration: 1800, type: 'strength' },
                { date: '2026-12-09 10:00', sessionId: 's3', duration: 1800, type: 'strength' }
            ],
            dailyPlans: [{ type: 'rehab', date: today, items: [{ feedback: { painScore: 2, doneAt: 50 } }] }]
        }
    };
    const before = JSON.stringify(data.db);
    const model = profileIdentity(data, {});
    assert.equal(model.name, '档案 <仅文字>');
    assert.equal(model.weight, 69.9);
    assert.equal(model.bmi, '22.8');
    assert.equal(model.rxVersion, 'R9');
    assert.equal(model.syncLabel, 'WebDAV · 旧空间只读');
    assert.equal(model.conditions[0].source, 'self');
    assert.deepEqual(profileTrainingSummary(data, {}), {
        goalLabel: '恢复训练', recovery: '稳定', pain: 2, total: 3, weekDone: 2, weekGoal: 5
    });
    assert.equal(JSON.stringify(data.db), before);
    assert.equal(profileIdentity({ db: {} }, {}).weight, null);
    assert.equal(profileIdentity({ db: {} }, {}).rx, null);
});

test('Profile settings are inert until selected and only the real layout owns the active pane', () => {
    const entry = source('index.html');
    const profileMarkup = entry.slice(entry.indexOf('id="profile"'), entry.indexOf('</section>', entry.indexOf('id="profileTideRoot"')));
    assert.match(profileMarkup, /id="profileTideRoot"/);
    assert.doesNotMatch(entry, /<template id="profileSettingsTemplates">/);
    assert.doesNotMatch(profileMarkup, /data-settings="(?:ai|sync|experiments)"/);
    assert.doesNotMatch(profileMarkup, /id="profileOverview"|id="profileLibraryDeck"|id="profileSettings"/);
    assert.match(entry, /profile: \[[^\]]*'health-profile'/);
    assert.match(entry, /profile: \['42-health-profile', '68-tide-profile-components'\]/);
    assert.match(source('routine-library.js'), /rehab:profile-render/);
    assert.doesNotMatch(source('src/features/profile/index.js'), /renderProfileV6Cards|MutationObserver/);
});

test('Profile forms use stable card surfaces, one glass header and no persistent animations', () => {
    const css = source('css-src/68-tide-profile.css');
    assert.match(css, /\.tide-profile-group-list/);
    assert.match(css, /\.tide-profile-identity/);
    assert.match(css, /\.tide-profile-header[\s\S]*?backdrop-filter: var\(--tp-header-filter\)/);
    assert.equal((css.match(/--tp-header-filter:\s*blur/g) || []).length, 1);
    assert.match(css, /data-v7-effects="economy"[\s\S]*?--tp-header-filter: none/);
    assert.doesNotMatch(css, /animation\s*:[^;]*\binfinite\b|transition\s*:\s*all|will-change/);
});
