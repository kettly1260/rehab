import { PROFILE_ENTRIES } from '../../src/features/profile/tide-catalog.js';

export async function selectProfileCategory(page, key, interaction = 'tap') {
    const tab = page.locator('#profileTideRoot [data-profile-category="' + key + '"]');
    if (await tab.getAttribute('aria-expanded') !== 'true') await tab[interaction]();
    return tab;
}

export async function tapProfileEntry(page, id, interaction = 'tap') {
    const item = PROFILE_ENTRIES.get(id);
    if (!item) throw new Error('Not a Profile menu entry: ' + id);
    await selectProfileCategory(page, item.groupKey, interaction);
    await page.locator('#profileTideRoot [data-profile-entry="' + id + '"]')[interaction]();
}
