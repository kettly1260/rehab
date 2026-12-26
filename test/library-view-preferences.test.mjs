// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { sectionForLegacy } from '../src/features/profile/tide-catalog.js';
import { prepareRemoteSnapshotDb } from '../sync-pure.js';

const PREFIX='rehab.ui.library.v1.';
const GENERATION='rehab:local-restore-generation';
const oldDb=()=>({lastModified:123,libraryView:'actions',libraryFilterTag:'旧标签',prescriptionActionSearch:'旧搜索',
    actions:[{id:'a1',name:'动作',libOnly:true,tags:['旧标签','标签乙']}],routines:[],health:{prescriptionActions:[]}});

function setup(storage = new Map(), db = oldDb(), { failStorage = false } = {}) {
    const count={save:0,render:0,localRender:0,autoPush:0,localWrites:0,sheet:0};
    const cards=['髋部增强','踝泵'].map(name=>({name,hidden:false,getAttribute(){return name;}}));
    const document={
        getElementById:()=>null,
        querySelector:selector=>selector==='.prescription-action-list'?{querySelectorAll:()=>cards}:null,
        querySelectorAll:()=>[],
    };
    const localStorage={
        getItem(key){if(failStorage)throw Error('blocked');return storage.get(key)??null;},
        setItem(key,value){if(failStorage)throw Error('blocked');storage.set(key,String(value));count.localWrites++;}
    };
    const window={localStorage,sync:{scheduleAutoPush(){count.autoPush++;}},dispatchEvent(){}};
    const context={window,document,console,setTimeout:cb=>{cb();return 0;},clearTimeout(){}};
    vm.createContext(context);
    for(const file of ['data-ui-state.js','routine-library.js']){
        vm.runInContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);
    }
    const data={...window.dataUiState,...window.dataRoutineLibrary,db,routineView:'home',
        save(){count.save++;this.db.lastModified++;this.render();window.sync.scheduleAutoPush();},
        render(){count.render++;},
        renderRoutines(){count.localRender++;},
        showWorkoutLibrary(){count.sheet++;},
        prescriptionActionCatalog(){return cards.map(c=>({id:c.name,displayName:c.name}));},
        captureAdviceDraft(){},updateLibrarySwipeEffects(){},
    };
    return {data,storage,count,cards};
}

test('actual Profile library navigation and fallback pane selection update local route, not business save/stamp or cloud',()=>{
    const {data,count,storage}=setup(),snapshot=JSON.stringify(data.db);
    assert.equal(data.getLibraryPreference('libraryView'),'actions');
    data.setLibraryView('prescriptionActions');
    assert.equal(data.routineView,'library');
    assert.equal(sectionForLegacy(data),'prescription-actions');
    assert.equal(count.localRender,1);
    data.setLibraryView('prescriptionActions');
    assert.equal(count.localRender,1,'same tab is no repaint');
    data.shiftLibraryView(1);
    assert.equal(sectionForLegacy(data),'routines');
    assert.equal(count.localRender,2);
    data.showWorkoutLibraryPane('actions');
    assert.equal(sectionForLegacy(data),'actions');
    assert.equal(count.sheet,1);
    data.onLibraryDeckScroll({clientWidth:100,scrollLeft:200});
    assert.equal(sectionForLegacy(data),'routines');
    assert.equal(count.localRender,2);
    assert.deepEqual(JSON.parse(storage.get(PREFIX+'libraryView')),{generation:'',value:'routines'});
    assert.equal(count.localWrites,4,'only changed values reach small local preference keys');
    assert.equal(JSON.stringify(data.db),snapshot);
    assert.equal(count.render,0);assert.equal(count.save,0);assert.equal(count.autoPush,0);
});

test('remembered tag and explicit search use local-only persistence, typing stays in memory and visible filter works',()=>{
    const {data,count,storage,cards}=setup();
    data.routineView='library';
    const snapshot=JSON.stringify(data.db);
    data.setLibraryFilterTag('标签乙');
    assert.equal(data.getLibraryPreference('libraryFilterTag'),'标签乙');
    data.setLibraryFilterTag('标签乙');
    assert.equal(count.localRender,1);
    data.filterPrescriptionActionLibraryInput('髋部');
    assert.equal(count.localWrites,1);
    assert.deepEqual(cards.map(c=>c.hidden),[false,true]);
    assert.deepEqual(data.filterPrescriptionActions().map(row=>row.id),['髋部增强']);
    data.setPrescriptionActionSearch('髋部');
    assert.equal(count.localRender,2);
    assert.deepEqual(JSON.parse(storage.get(PREFIX+'prescriptionActionSearch')),{generation:'',value:'髋部'});
    data.filterPrescriptionActionLibraryInput('');
    assert.deepEqual(cards.map(c=>c.hidden),[false,false]);
    assert.equal(data.getLibraryPreference('prescriptionActionSearch'),'');
    const wire=prepareRemoteSnapshotDb(data.db);
    assert.equal(wire.prescriptionActionSearch,'旧搜索');
    assert.equal(wire.libraryFilterTag,'旧标签');
    assert.doesNotMatch(JSON.stringify(wire),/髋部/);
    assert.equal(JSON.stringify(data.db),snapshot);
    assert.equal(count.save,0);assert.equal(count.render,0);assert.equal(count.autoPush,0);
    const reloaded=setup(storage);
    assert.equal(reloaded.data.getLibraryPreference('prescriptionActionSearch'),'髋部','only confirmed search is remembered');
    assert.equal(reloaded.data.getLibraryPreference('libraryFilterTag'),'标签乙');
    assert.equal(reloaded.count.localWrites,0,'read-only fallback must never migrate-write');
});

test('restored DB generation ignores stale local prefs; initial missing, invalid or unavailable storage falls back safely',()=>{
    const {data,storage}=setup();
    data.setLibraryView('routines');
    data.setLibraryFilterTag('旧代际');
    assert.equal(setup(storage).data.getLibraryPreference('libraryView'),'routines');
    storage.set(GENERATION,'restored-db-fixture');
    const restored={...oldDb(),libraryView:'prescriptionActions',libraryFilterTag:'还原标签',prescriptionActionSearch:'还原搜索'};
    const next=setup(storage,restored);
    assert.equal(next.data.getLibraryPreference('libraryView'),'prescriptionActions');
    assert.equal(next.data.getLibraryPreference('libraryFilterTag'),'还原标签');
    assert.equal(next.data.getLibraryPreference('prescriptionActionSearch'),'还原搜索');
    next.data.setLibraryView('actions');
    assert.equal(JSON.parse(storage.get(PREFIX+'libraryView')).generation,'restored-db-fixture');
    assert.equal(restored.libraryView,'prescriptionActions');
    data._dbWriteBlocked=true; // stale tab may browse, not overwrite the restored generation's preference
    data.setLibraryView('routines');
    assert.equal(JSON.parse(storage.get(PREFIX+'libraryView')).value,'actions');
    storage.set(PREFIX+'libraryView','{"generation":"restored-db-fixture","value":"unsupported"}');
    assert.equal(setup(storage,restored).data.getLibraryPreference('libraryView'),'prescriptionActions');
    const blocked=setup(new Map(),oldDb(),{failStorage:true});
    blocked.data.setLibraryView('routines');
    assert.equal(sectionForLegacy(blocked.data),'routines');
    assert.equal(blocked.data.db.libraryView,'actions');
    assert.equal(blocked.count.save,0);
    blocked.data.rememberLibraryPreference('apiKey','NO_WRITE');
    assert.equal(blocked.data.getLibraryPreference('apiKey'),undefined);
});
