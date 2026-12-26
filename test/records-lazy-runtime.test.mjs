// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {createInsightsLoader} from '../src/features/records/tide-training-lenses.js';
import {prepareReportRoom} from '../src/features/records/tide-report.js';
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('insights failure is not a falsely empty history; retry and disposed callback are guarded',async()=>{
    const pending=[],errors=[];
    const scope={disposed:false};
    const host={loadAppScript:name=>new Promise((resolve,reject)=>pending.push({name,resolve,reject})),errorBus:{report:(...args)=>errors.push(args)}};
    let paints=0;
    const loader=createInsightsLoader(host,{db:{},dateKey:()=> '2026-12-01'},scope,()=>paints++);
    assert.equal(pending.length,0);
    assert(loader.render().loading);await turn();assert.equal(pending.length,1);
    assert(loader.render().loading);await turn();assert.equal(pending.length,1);
    pending[0].reject(Error('synthetic'));await turn();
    const failure=loader.render();assert(!failure.loading);assert.match(failure.main,/重试/);
    assert.doesNotMatch(failure.main,/暂无可显示的训练量/);
    assert.equal(errors.length,1);
    loader.retry();await turn();assert.equal(pending.length,2);
    host.volumeHeatmap={aggregate:()=>({start:new Date(),values:{}})};
    pending[1].resolve();await turn();
    const ready=loader.render();assert(!ready.loading);assert.match(ready.main,/tr-volume-map/);
    assert.equal((ready.main.match(/data-tr-volume=/g)||[]).length,182);
    const previous=paints;
    delete host.volumeHeatmap;loader.render();await turn();scope.disposed=true;
    pending[2].resolve();await turn();assert.equal(paints,previous);
});
test('report route invalidation prevents owner attach and no late stale error escapes',async()=>{
    const pending=[],loads=[];
    const host={loadAppScript:name=>new Promise((resolve,reject)=>{loads.push(name);pending.push({resolve,reject});}),loadAppCss:name=>{loads.push(name);return Promise.resolve();}};
    let current=true,attached=0;
    const data={refreshModules(){attached++;this.generateReport=()=>{};}};
    const old=prepareReportRoom(host,data,()=>current);
    assert.deepEqual(loads,['66-tide-report','report-panel']);
    current=false;pending[0].reject(Error('synthetic stale'));assert.equal(await old,false);assert.equal(attached,0);
    current=true;const fresh=prepareReportRoom(host,data,()=>current);host.reportMetricsPure={};pending[1].resolve();
    assert.equal(await fresh,true);assert.equal(attached,1);
    const failure=prepareReportRoom(host,data,()=>current);delete host.reportMetricsPure;pending[2].resolve();
    await assert.rejects(failure,/Report runtime missing/);
});

test('active report CSS failure rejects and subsequent explicit retry can attach owner',async()=>{
    let fail=true,attached=0;
    const host={loadAppCss:()=>fail?Promise.reject(Error('synthetic CSS')):Promise.resolve(),loadAppScript:()=>Promise.resolve(),reportMetricsPure:{}};
    const data={refreshModules(){attached++;this.generateReport=()=>{};}};
    await assert.rejects(prepareReportRoom(host,data,()=>true),/synthetic CSS/);assert.equal(attached,0);
    fail=false;assert.equal(await prepareReportRoom(host,data,()=>true),true);assert.equal(attached,1);
});
