// @ts-nocheck
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../pr-tracker.js', import.meta.url), 'utf8');
const fixture = () => {
    const window = {};
    vm.runInNewContext(source, {window});
    const row = (name, weightKg, repsPerSet, rest = {}) => ({type:'strength',customName:name,weightKg,repsPerSet,date:'2026-12-01',...rest});
    return {tracker:window.prTracker,row};
};

test('live PR entries use current manual strength rows, not stale cache, without mutating source', () => {
    const {tracker,row}=fixture();
    const db={health:{exerciseLogs:[
        row('A',20,8),row('B',30,6),row('A',15,10,{date:'2026-11-30'}),
        row('deleted',500,8,{deleted:true}),row('non-strength',600,8,{type:'custom'}),row('high reps',80,13)
    ]},cache:{prByAction:{stale:{action:'stale',oneRm:99,maxWeight:99}},prUpdatedAt:123},lastModified:456};
    const before=JSON.stringify(db);
    assert.deepEqual(Array.from(tracker.topEntries(db,8,true),x=>[x.action,x.oneRm,x.maxWeight]),[['B',36,30],['A',25.33,20],['high reps',0,80]]);
    assert.equal(tracker.topEntries(db,1,true)[0].action,'B');
    assert.equal(tracker.topEntries(db,8,true)[1].history[0].date,'2026-11-30');
    assert.equal(tracker.topEntries(db)[0].action,'stale');
    assert.equal(JSON.stringify(db),before);
    db.health.exerciseLogs[0]=row('A',40,8);
    assert.equal(tracker.topEntries(db,1,true)[0].oneRm,50.67);
    db.health.exerciseLogs[0].deleted=true;
    assert.equal(tracker.topEntries(db,1,true)[0].action,'B');
    db.health.exerciseLogs[1].deleted=true;
    assert.equal(tracker.topEntries(db,1,true)[0].action,'A');
    db.health.exerciseLogs[1].deleted=false;
    assert.equal(tracker.topEntries(db,1,true)[0].action,'B');
    db.health.exerciseLogs=db.health.exerciseLogs.map((_,i)=>row('replacement',i+1,5));
    assert.deepEqual(Array.from(tracker.topEntries(db,8,true),x=>x.action),['replacement']);
    assert.equal(tracker.topEntries(db)[0].action,'stale');
    const prior=JSON.stringify(db);
    Object.freeze(db);Object.freeze(db.health);Object.freeze(db.health.exerciseLogs);
    db.health.exerciseLogs.forEach(Object.freeze);Object.freeze(db.cache);
    assert.equal(tracker.topEntries(db,8,true)[0].action,'replacement');
    assert.equal(JSON.stringify(db),prior);
});

test('legacy refresh/diff and cached ranking remain explicit and unchanged', () => {
    const {tracker,row}=fixture();
    const db={health:{exerciseLogs:[row('A',20,8)]},cache:{}};
    const first=tracker.refresh(db);
    assert.equal(first.diff.length,1);
    assert.equal(first.diff[0].improvedOneRm,true);
    db.health.exerciseLogs[0]=row('A',40,8);
    assert.equal(tracker.topEntries(db,8,true)[0].oneRm,50.67);
    assert.equal(tracker.topEntries(db)[0].oneRm,25.33);
    const second=tracker.refresh(db);
    assert.equal(second.diff[0].before.oneRm,25.33);
    assert.equal(second.diff[0].after.oneRm,50.67);
    assert.equal(tracker.topEntries(db)[0].oneRm,50.67);
    assert.equal(tracker.refresh(db).diff.length,0);
});

test('valid custom action names are own serializable keys, never prototype properties', () => {
    const window={};
    const sandbox=vm.createContext({window});
    vm.runInContext(source,sandbox);
    const tracker=window.prTracker;
    const keys=vm.runInContext('Object.getOwnPropertyNames(Object.prototype)',sandbox);
    const logs=['constructor','__proto__','toString'].map(customName=>({type:'strength',customName,weightKg:20,repsPerSet:8}));
    const db={health:{exerciseLogs:logs},cache:{}};
    const {next,diff}=tracker.refresh(db);
    assert.deepEqual(Array.from(diff,x=>x.action),['constructor','__proto__','toString']);
    assert(diff.every(x=>x.before===null&&x.improvedOneRm));
    assert.equal(Object.getPrototypeOf(next),vm.runInContext('Object.prototype',sandbox));
    for(const name of logs.map(x=>x.customName)){
        const descriptor=Object.getOwnPropertyDescriptor(next,name);
        assert(descriptor.enumerable&&descriptor.writable);
        assert.equal(descriptor.value.oneRm,25.33);
        assert.equal(Object.getOwnPropertyDescriptor(JSON.parse(JSON.stringify(next)),name).value.action,name);
    }
    assert.deepEqual(Array.from(vm.runInContext('Object.getOwnPropertyNames(Object.prototype)',sandbox)),Array.from(keys));
    assert.equal(tracker.topEntries(db,8,true).length,3);
    assert.equal(tracker.refresh(db).diff.length,0);
});

test('numeric action labels preserve ordinary-object key order and equal-score ranking', () => {
    const {tracker,row}=fixture();
    const db={health:{exerciseLogs:[row('10',20,8),row('named',20,8),row('2',20,8),row('1',20,8)]},cache:{}};
    assert.deepEqual(Object.keys(tracker.compute(db.health.exerciseLogs)),['1','2','10','named']);
    assert.deepEqual(Array.from(tracker.topEntries(db,8,true),x=>x.action),['1','2','10','named']);
    tracker.refresh(db);
    assert.deepEqual(Array.from(tracker.topEntries(db),x=>x.action),['1','2','10','named']);
});
