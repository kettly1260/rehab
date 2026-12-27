import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { previewEncryptedAi, restoreEncryptedAi } from '../storage/local-ai-config-restore.js';
import { archivePublicIntegrationConfig } from '../storage/local-ai-config-export.js';
import { inspectBackupAiCipher,planLocalBackupAi } from '../storage/local-backup-ai.js';

const pass='fixture-password';
const profile={id:'p',name:'Fixture AI',provider:'openai',baseUrl:'https://fixture.invalid/v1',model:'model'};
const voice={priority:'online-first',cache:true,timeoutMs:4000,engines:[
    {id:'plain',name:'Plain',url:'https://fixture.invalid/tts?token=APPROVED-QUERY',header:{}},
    {id:'protected',name:'Protected',url:'https://fixture.invalid/tts2',header:{Authorization:'FIXTURE-SECRET-HEADER',Cookie:'FIXTURE-SECRET-COOKIE'}}
]};
const search={config:{searchSchemaVersion:1,searchProviders:[{id:'search',type:'tavily',name:'Fixture'}],networkDefaults:{}},keyMap:{search:'FIXTURE-SEARCH-SECRET'}};
const aiKey='FIXTURE-AI-SECRET';
/** @param {{db?:any,failVoice?:boolean}} [options] */
function make({db,failVoice=false}={}){
 const stats={save:0,flush:0,catalog:0,search:0};
 const data={_readyState:'ready',db:db??{voice:structuredClone(voice)},save(){stats.save++;},
  async flush(){stats.flush++;if(failVoice&&stats.catalog)throw Error('fake disk failure');}};
 const host={crypto:webcrypto,data,searchStore:{
  current:structuredClone(search),async init(){},
  exportEncryptedPayload(){return structuredClone(this.current);},getConfiguredProviders(){return this.current.config.searchProviders;},
  async importEncryptedPayload(value){stats.search++;this.current=structuredClone(value);}
 }};
 const ai={cfg:{profiles:[profile],activeProfileId:profile.id,taskRoutes:{},requestTimeoutMs:300000},keyMap:{p:aiKey},models:[],modelCandidates:{},
  async commitModelCatalog(next,options){options.validate();stats.catalog++;this.cfg=options.aux.cfg;this.keyMap=options.aux.keys;this.models=next;this.modelCandidates=options.aux.candidates;}};
 const cx=vm.createContext({window:host,ai,data,crypto:webcrypto,TextEncoder,TextDecoder,btoa,atob,Uint8Array});
 const file=path.resolve('ai-profile.js');
 new vm.Script(readFileSync(file,'utf8'),{filename:file,importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER}).runInContext(cx);
 // Test actual crypto, but keep application persistence/UI mocked.
 ai.syncToDataDb=()=>{};ai.syncUI=()=>{};
 return {ai,data,host,stats};
}
function cleanVoice(){return {priority:'local-first',cache:false,timeoutMs:5000,engines:[{id:'other',name:'Other',url:'https://fixture.invalid/other',header:{}}]};}
async function encrypted(){
 const source=make();
 const result=await source.ai.exportToSync(pass);
 assert.equal(result.ok,true);assert.equal(result.voiceEngines,2);
 const selected=source.data.db.aiCipher;
 const raw=JSON.parse(await source.ai.decryptData(selected.payload,pass));
 assert.deepEqual(raw.voice,voice);assert.deepEqual(raw.search,search);assert.equal(raw.profiles[0].apiKey,aiKey);
 assert.deepEqual(Object.keys(selected.payload).sort(),['d','i','s']);
 assert.doesNotMatch(JSON.stringify(selected),/FIXTURE-SECRET|FIXTURE-AI-SECRET|FIXTURE-SEARCH-SECRET/);
 return structuredClone(selected);
}
test('existing real AES payload preserves AI and search keys plus all voice engines; preview is read-only and one-use',async()=>{
 const selected=await encrypted();
 const source=make({db:{voice:cleanVoice(),aiCipher:selected}});
 const snap=structuredClone(source.data.db);
 const wrong=await previewEncryptedAi(source.ai,'wrong',source.host);
 assert.deepEqual(wrong,{ok:false,reason:'bad-cipher'});
 const preview=await previewEncryptedAi(source.ai,pass,source.host);
 assert.equal(preview.ok,true);assert.equal(preview.profiles,1);assert.equal(preview.searchProviders,1);assert.equal(preview.voiceEngines,2);
 assert.doesNotMatch(JSON.stringify(preview),/FIXTURE|https|COOKIE/);
 assert.deepEqual(source.data.db,snap);assert.deepEqual(source.stats,{save:0,flush:0,catalog:0,search:0});
 // Discard preview, then perform a fresh preview and existing apply.
 const again=await previewEncryptedAi(source.ai,pass,source.host);
 const result=await restoreEncryptedAi(source.ai,'',source.host,null,again.token);
 assert.equal(result.ok,true);assert.equal(source.ai.keyMap.p,aiKey);assert.equal(source.host.searchStore.current.keyMap.search,search.keyMap.search);
 assert.deepEqual(source.data.db.voice,{...cleanVoice(),engines:[...cleanVoice().engines,...voice.engines]});
 assert.deepEqual(source.stats,{save:1,flush:1,catalog:1,search:1});
 assert.equal((await restoreEncryptedAi(source.ai,'',source.host,null,again.token)).reason,'stale');
});
test('legacy encrypted AI/search payload without voice leaves all local voice unchanged',async()=>{
 const h=make({db:{voice:cleanVoice()}});
 const cipher=await h.ai.encryptData(JSON.stringify({profiles:[{...profile,apiKey:aiKey}],activeProfileId:'p',search}),pass);
 h.data.db.aiCipher={payload:cipher};
 const preview=await previewEncryptedAi(h.ai,pass,h.host);
 assert.equal(preview.ok,true);assert.equal(preview.voiceEngines,null);
 assert.equal((await restoreEncryptedAi(h.ai,pass,h.host,null,preview.token)).ok,true);
 assert.deepEqual(h.data.db.voice,cleanVoice());
 assert.equal(h.stats.save,0);assert.equal(h.stats.flush,0);
});
test('same-ID unequal voice or changed local/cipher after preview never writes any settings',async()=>{
 const selected=await encrypted(), wrongVoice=structuredClone(voice);wrongVoice.engines[1].header.Cookie='different';
 const conflict=make({db:{voice:wrongVoice,aiCipher:selected}});
 assert.equal((await previewEncryptedAi(conflict.ai,pass,conflict.host)).reason,'voice-conflict');
 assert.deepEqual(conflict.stats,{save:0,flush:0,catalog:0,search:0});
 const h=make({db:{voice:cleanVoice(),aiCipher:selected}});
 const preview=await previewEncryptedAi(h.ai,pass,h.host);
 h.data.db.voice.timeoutMs=9999;
 assert.equal((await restoreEncryptedAi(h.ai,pass,h.host,null,preview.token)).reason,'stale');
 assert.deepEqual(h.stats,{save:0,flush:0,catalog:0,search:0});
 const again=await previewEncryptedAi(h.ai,pass,h.host);
 h.data.db.aiCipher={payload:await h.ai.encryptData(JSON.stringify({profiles:[]}),pass)};
 assert.equal((await restoreEncryptedAi(h.ai,pass,h.host,null,again.token)).reason,'cipher-changed');
 assert.deepEqual(h.stats,{save:0,flush:0,catalog:0,search:0});
});
test('durability failure is explicitly partial, and undrifted voice rollback preserves original',async()=>{
 const selected=await encrypted();
 const h=make({db:{voice:cleanVoice(),aiCipher:selected},failVoice:true});
 const result=await restoreEncryptedAi(h.ai,pass,h.host);
 assert.equal(result.ok,false);assert.equal(result.reason,'partial-storage');
 assert.deepEqual(h.data.db.voice,cleanVoice());
 assert.equal(h.stats.catalog,1);assert.equal(h.stats.search,1);assert.equal(h.stats.flush,2);
});
test('ordinary/archive projection excludes real auth config and device secrets while preserving safe URLs and original ciphertext',async()=>{
 const row=await encrypted();
 const full={voice,aiProfiles:[{...profile,apiKey:aiKey}],aiTaskRoutes:{coach:{profileId:'p'}},aiActiveId:'p',health:{weights:[{id:'w',note:'fixture-note'}],bodyPlan:{token:'fixture-other-secret'}},cfg:{s3:{secret:'FIXTURE-S3'}},
  syncMeta:{pendingQueue:[{payload:{voice}}],heldQueue:[{secret:'FIXTURE-S3'}]},aiCipher:row,encryptedAi:row.payload};
 const exported=archivePublicIntegrationConfig(full);
 assert.equal(exported.snapshot.voice,undefined);assert.equal(exported.snapshot.aiProfiles,undefined);
 assert.equal(exported.snapshot.aiTaskRoutes,undefined);assert.equal(exported.snapshot.health.bodyPlan,undefined);
 assert.equal(exported.snapshot.cfg,undefined);
 assert.doesNotMatch(JSON.stringify(exported.snapshot),/FIXTURE-SECRET|FIXTURE-AI-SECRET|fixture-other-secret|FIXTURE-S3/);
 assert.deepEqual(exported.snapshot.health.weights,full.health.weights);assert.deepEqual(exported.snapshot.aiCipher,row);
 assert.equal(inspectBackupAiCipher(exported.snapshot).status,'present');
 assert.equal(planLocalBackupAi({},null,exported.snapshot).status,'restored');
 assert.deepEqual(full.voice,voice);
 const safe={...voice,engines:[voice.engines[0]]};
 const ordinary=archivePublicIntegrationConfig({voice:safe,aiProfiles:[profile],health:{}});
 assert.deepEqual(ordinary.snapshot.voice,safe);assert.deepEqual(ordinary.snapshot.aiProfiles,[profile]);
 assert.deepEqual(ordinary.omitted,[]);
});

test('actual gzip and plain JSON readers preserve genuine encrypted package without auth config plaintext',async()=>{
 const selected=await encrypted();
 const {backupImportPure}=await import('../backup-import-pure.js');
 const sandbox={window:{backupImportPure},data:{SCHEMA_VERSION:3},Blob,Response,TextDecoder,TextEncoder,
    DecompressionStream,CompressionStream,crypto:webcrypto,console,navigator:{},indexedDB:{}};
 const file=path.resolve('backup.js');
 vm.createContext(sandbox);
 new vm.Script(readFileSync(file,'utf8'),{filename:file,importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER}).runInContext(sandbox);
 const backup=sandbox.window.backup;
 const fixture={voice,aiCipher:selected,encryptedAi:selected.payload,health:{weights:[{id:'w',weight:70}],aiAdviceChat:[]},history:[]};
 for(const omitSyncMeta of [false,true]){
   const archive=await backup.buildArchive({restoreSnapshot:fixture,omitSyncMeta});
   assert(archive.sensitiveConfigOmitted.includes('top:voice'));
   const json=await backup.readBackupFileText(new File([archive.blob],archive.filename));
   assert.doesNotMatch(json,/FIXTURE-SECRET|FIXTURE-AI-SECRET|FIXTURE-SEARCH-SECRET/);
   const plain=await backup.readBackupFileText(new File([json],'fixture.json'));
   const envelope=JSON.parse(plain);
   assert.equal(envelope.checksum,archive.checksum);
   assert.deepEqual(envelope.db.aiCipher,selected);
   assert.deepEqual(envelope.db.encryptedAi,selected.payload);
   assert.equal(envelope.db.voice,undefined);
   const pending=planLocalBackupAi({},null,envelope.db);
   assert.equal(pending.status,'restored');
   assert.deepEqual(pending.pending,selected.payload);
 }
});
