import test from 'node:test';
import assert from 'node:assert/strict';
import {weightCalendarMonth, weightCalendarDays, editWeightIntervalDraft, resolveWeightInterval, renderWeightIntervalControls} from '../src/features/records/tide-weight-range.js';

test('calendar supports direct distant year and month jumps with today and ancient bounds', () => {
    const today='2026-06-02';
    assert.equal(weightCalendarMonth(2024,2,today),'2024-02');
    assert.equal(weightCalendarMonth(1,1,today),'0001-01');
    assert.equal(weightCalendarMonth(2026,12,today),'2026-06');
    for (const year of [0,2027,NaN,1.5]) assert.equal(weightCalendarMonth(year,1,today),'');
    for (const month of [0,13,1.5]) assert.equal(weightCalendarMonth(2024,month,today),'');
    assert.deepEqual(weightCalendarDays('2026-07',today),[]);
    assert.deepEqual(weightCalendarDays('0000-12',today),[]);
});

test('calendar grid uses Monday starts and Gregorian leap-year days', () => {
    const leap=weightCalendarDays('2024-02','2026-06-02');
    assert.deepEqual(leap.slice(0,4),['','','','2024-02-01']);
    assert.equal(leap.at(-1),'2024-02-29');
    assert.equal(weightCalendarDays('1900-02','2026-06-02').at(-1),'1900-02-28');
    assert.equal(weightCalendarDays('2000-02','2026-06-02').at(-1),'2000-02-29');
    assert.equal(weightCalendarDays('0001-01','2026-06-02')[0],'0001-01-01');
});

test('typed or calendar-picked date values use the existing exact inclusive interval validation', () => {
    const draft={start:'2024-02-27',end:'2024-03-01',days:'4'};
    editWeightIntervalDraft(draft,'start','2024-02-29');
    assert.deepEqual(resolveWeightInterval(draft,'2026-06-02'),{start:'2024-02-29',end:'2024-03-01',days:2});
    editWeightIntervalDraft(draft,'start','2024-02-30');
    assert.equal(resolveWeightInterval(draft,'2026-06-02'),null);
    editWeightIntervalDraft(draft,'start','2024-02-29');
    editWeightIntervalDraft(draft,'end','2026-06-03');
    assert.equal(resolveWeightInterval(draft,'2026-06-02'),null);
    editWeightIntervalDraft(draft,'end','2024-03-01');
    editWeightIntervalDraft(draft,'days','7');
    assert.deepEqual(resolveWeightInterval(draft,'2026-06-02'),{start:'2024-02-24',end:'2024-03-01',days:7});
});

test('custom range renders explicit accessible ISO inputs, no native date picker', () => {
    const html=renderWeightIntervalControls({range:'month',today:'2026-06-02'}, {rangeOpen:true,rangeDraft:{start:'2026-05-04',end:'2026-06-02',days:'30'}},[],[]);
    assert.doesNotMatch(html,/type="date"/);
    assert.match(html,/id="tr-weight-date-start"[^>]*type="text"[^>]*value="2026-05-04"/);
    assert.match(html,/id="tr-weight-date-end"[^>]*type="text"[^>]*value="2026-06-02"/);
    assert.match(html,/data-weight-calendar="start"[^>]*aria-expanded="false"[^>]*aria-controls="tr-weight-calendar"/);
    assert.match(html,/id="tr-weight-calendar" hidden/);
});
