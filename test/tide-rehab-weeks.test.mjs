import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {rehabSection} from '../src/features/records/tide-training-lenses.js';

const day='2026-01-12';
const fixture=()=>({
    db:{health:{rehabWeekly:[
        {id:'current',weekStart:day,rxVersion:day,actions:[{name:'本周动作',spec:'2组 × 8次'}]},
        {id:'versioned',weekStart:'2026-01-05',prescriptionVersion:'V2 <进阶>',actions:[{name:'历史动作',spec:'停做',status:'dropped'}]},
        {id:'last-year',weekStart:'2025-12-29',rxVersion:'12/29',actions:[{name:'跨年动作',spec:'5秒'}]},
        {id:'future',weekStart:'2026-01-19',actions:[{name:'未来动作'}]},
        {id:'deleted',weekStart:'2026-01-11',deleted:true,actions:[{name:'已删动作'}]}
    ]}},logicalDateKey:()=>day
});
function pills(html){
    return [...html.matchAll(/<button type="button" data-rc-rehab-week="([^"]+)" aria-pressed="([^"]+)" aria-label="([^"]+)" title="([^"]+)">([\s\S]*?)<\/button>/g)].map(row=>({id:row[1],pressed:row[2],label:row[3],title:row[4],body:row[5]}));
}
test('rehabilitation weeks use Tide choice group, compact nonduplicate dates, full accessible labels and real versions',()=>{
    const data=fixture(),before=JSON.stringify(data.db),html=rehabSection(data,{date:day},'');
    assert.match(html,/class="tr-choices tr-rx-weeks" role="group" aria-label="处方周次"/);
    assert.doesNotMatch(html,/tr-weight-ranges|未来动作|已删动作/);
    const rows=pills(html);
    assert.deepEqual(rows.map(row=>row.id),['current','versioned','last-year']);
    assert.deepEqual(rows.filter(row=>row.pressed==='true').map(row=>row.id),['current']);
    assert.equal(rows[0].body,'<span class="tr-rx-week-date">1/12</span>');
    assert.equal(rows[0].label,day);assert.equal(rows[0].title,day);
    assert.match(rows[1].body,/<span class="tr-rx-week-date">1\/5<\/span><span class="tr-rx-week-version">V2 &lt;进阶&gt;<\/span>/);
    assert.equal(rows[1].label,'2026-01-05 · V2 &lt;进阶&gt;');
    assert.equal(rows[2].body,'<span class="tr-rx-week-date">2025/12/29</span>');
    assert.equal(rows[2].label,'2025-12-29');
    assert.match(html,/data-rc-action="rx-import-week" data-rc-week="2026-01-12" data-rc-week-id="current"/);
    const old=rehabSection(data,{date:day},'versioned');
    assert.deepEqual(pills(old).filter(row=>row.pressed==='true').map(row=>row.id),['versioned']);
    assert.match(old,/历史处方 V2 &lt;进阶&gt;|历史动作/);
    assert.match(old,/停做\/不进入本周/);
    assert.doesNotMatch(old,/data-rc-action="rx-import-week"/);
    assert.equal(JSON.stringify(data.db),before);
});
test('an already-selected older week remains represented even beyond the 12 most recent tabs',()=>{
    /** @type {any} */const data=fixture();
    data.db.health.rehabWeekly=Array.from({length:15},(_,i)=>({id:'w'+i,
        weekStart:new Date(Date.parse(day+'T00:00:00Z')-i*7*86400000).toISOString().slice(0,10),
        actions:[{name:'动作 '+i}]}));
    const html=rehabSection(data,{date:day},'w14'),rows=pills(html);
    assert.equal(rows.length,12);
    assert.deepEqual(rows.filter(row=>row.pressed==='true').map(row=>row.id),['w14']);
    assert.match(html,/动作 14/);assert.doesNotMatch(html,/rx-import-week/);
});
test('rehab pill style uses existing 44px choice primitive, bounded scrolling and visible keyboard ring',async()=>{
    const css=await readFile(new URL('../css-src/66-tide-records.css',import.meta.url),'utf8');
    assert.match(css,/\.tr-choices button\s*\{[^}]*min-height: 44px;[^}]*min-width: 44px;/);
    assert.match(css,/\.tr-choices\s*\{[^}]*overflow-x: auto;/);
    assert.match(css,/\.tr-choices\.tr-rx-weeks\s*\{[^}]*min-width: 0;[^}]*max-width: 100%;/);
    assert.match(css,/\.tr-rx-week-version\s*\{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;/);
    assert.match(css,/\.tr-choices\.tr-rx-weeks button:focus-visible\s*\{[^}]*outline-offset: 1px;/);
});
