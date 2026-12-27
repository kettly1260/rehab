import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as voiceEngine from '../voice-engine.js';

test('legacy voice owner user actions request existing durable sync queue; normalization, no-op and audition do not',async()=>{
    const source=readFileSync(new URL('../workout-voice.js',import.meta.url),'utf8');
    /** @type {any} */ const fields={voiceCacheEnabled:{checked:true},voiceTimeoutMs:{value:'4000'},voiceTestText:{value:'fixture'}};
    const priority={value:'online-first'};
    const saves=[];
    const data={db:{voice:voiceEngine.normalizeVoiceConfig(null),rate:1.1},save:opts=>saves.push(opts.sync)};
    /** @type {any} */ const window={voiceEngine,voiceWebSpeechAdapter:{},voiceLegadoAdapter:{createEngine:()=>({})}};
    const document={getElementById:id=>fields[id]||null,querySelector:()=>priority};
    vm.runInNewContext(source,{window,data,document,navigator:{},location:{href:'https://fixture.invalid'},URL,console});
    const owner=window.workoutVoice;
    owner.init();assert.deepEqual(saves,[]);
    owner.renderSettingsUI=()=>{};owner.closeImportDialog=()=>{};owner.cancelEngineEdit=()=>{};owner.setTestResult=()=>{};
    owner.speak=async()=>({engineId:'fixture',elapsedMs:1,status:'ok'});
    owner.saveSettings();assert.equal(saves.at(-1),false);
    priority.value='local-first';owner.saveSettings();assert.equal(saves.at(-1),true);
    priority.value='online-only';await owner.testCurrent();assert.equal(saves.at(-1),false);
    owner.validateLegadoJson=()=>voiceEngine.parseLegadoConfigWithWarnings([
        {name:'A',url:'https://fixture.invalid/speak?token=AUTHORIZED'},{name:'B',url:'https://fixture.invalid/speak'}]);
    owner.importLegadoJson();assert.equal(saves.at(-1),true);assert.equal(data.db.voice.engines.length,2);
    owner.moveEngine(0,1);assert.equal(saves.at(-1),true);assert.equal(data.db.voice.engines[0].name,'B');
    Object.assign(fields,{voiceEditingIndex:{value:'0'},voiceEditName:{value:'B2'},
        voiceEditUrl:{value:'https://fixture.invalid/speak?token=AUTHORIZED_EDIT'},
        voiceEditSpeedParam:{value:''},voiceEditSpeedExpr:{value:''},voiceEditContentType:{value:'audio/mpeg'},
        voiceEditHeader:{value:'{"Authorization":"PRIVATE_HEADER"}'}});
    owner.saveEngineEdit();assert.equal(saves.at(-1),true);assert.equal(data.db.voice.engines[0].header.Authorization,'PRIVATE_HEADER');
    owner.saveEngineEdit();assert.equal(saves.at(-1),false);
    owner.deleteEngine(0);assert.equal(saves.at(-1),true);assert.equal(data.db.voice.engines.length,1);
    const length=saves.length;owner.deleteEngine(999);await owner.testEngine(0);owner.init();
    assert.equal(saves.length,length,'invalid delete, audition, normalization do not schedule new sync debt');
});
