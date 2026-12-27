import test from 'node:test';
import assert from 'node:assert/strict';
import {portableSettingsProjection,applyPortableSettingsProjection,strictPortableProjection,applyStrictPortableProjection,
    omitStrictPortableProjection,preserveLocalSyncPreferences,auditPreferenceFields,isPortableSettingDefault,isStrictPortableDefault} from '../storage/sync-field-policy-pure.js';

test('portable settings explicitly classify current known fields and legacy plan alias; local consent and secrets stay outside',()=>{
    const db={rate:1.2,health:{height:176,primaryMuscleGroup:'背'},aiProfiles:[{apiKey:'SYNTHETIC_SECRET'}],deviceId:'local',
        prefs:{rehab:{stage:'rehab'},experiments:{miScaleBle:true},healthBridge:{mode:'local-only',directMergeFromHash:true,inboxCursors:{a:'fixture'}}}};
    const rows=portableSettingsProjection(db);
    assert.deepEqual(rows,{'top:rate':1.2,'health:height':176,'health:primaryMuscleGroup':'背','pref:plan':{stage:'rehab'},'bridge:mode':'local-only'});
    assert.deepEqual(auditPreferenceFields(db),{unknownPrefs:[],unknownBridge:[],localOnlyPrefs:['rehab','experiments'],localOnlyBridge:['directMergeFromHash','inboxCursors']});
    assert.doesNotMatch(JSON.stringify(rows),/SYNTHETIC_SECRET|deviceId|directMergeFromHash|inboxCursors/);
    const receiver={prefs:{healthBridge:{directMergeFromHash:false}}};
    applyPortableSettingsProjection(receiver,rows);
    assert.equal(receiver.prefs.healthBridge.directMergeFromHash,false);
    assert.equal(receiver.health.height,176);
    assert.deepEqual(receiver.prefs.plan,{stage:'rehab'});
    assert.equal(isPortableSettingDefault('top:rate',1.1),true);
    assert.equal(isPortableSettingDefault('health:height',176),false);
});

test('portable settings validate all rows before writing; unknown or credentials rejected and inherited properties ignored',()=>{
    const db={rate:1.1};
    assert.throws(()=>applyPortableSettingsProjection(db,{'top:rate':1.2,'pref:unknown':1}),/未授权/);
    assert.deepEqual(db,{rate:1.1});
    assert.throws(()=>applyPortableSettingsProjection(db,{'top:rate':1.2,'pref:plan':{apiKey:'SYNTHETIC_SECRET'}}),/凭据字段/);
    assert.deepEqual(db,{rate:1.1});
    const inherited=Object.create({rate:3});inherited.health=Object.create({height:180});
    assert.deepEqual(portableSettingsProjection(inherited),{});
    assert.throws(()=>applyStrictPortableProjection(db,JSON.parse('{"__proto__": {"polluted":true}}')),/未授权/);
    assert.equal(({}).polluted,undefined);
});

test('two strict full-only collections use the original full snapshot shape, no setting-only restore bypass',()=>{
    const source={planAdjustments:[{id:'a',updatedAt:1}],health:{foodAliasGroups:[{id:'g',canonical:'苹果'}],height:176}};
    assert.deepEqual(portableSettingsProjection(source),{'health:height':176});
    const rows=strictPortableProjection(source);
    assert.deepEqual(rows['top:planAdjustments'],source.planAdjustments);
    assert.deepEqual(rows['health:foodAliasGroups'],source.health.foodAliasGroups);
    const receiver={health:{}};
    applyStrictPortableProjection(receiver,rows);
    assert.deepEqual(receiver,source);
    assert.equal(isStrictPortableDefault('health:foodAliasGroups',[]),true);
    assert.throws(()=>applyPortableSettingsProjection(receiver,{'health:foodAliasGroups':[]}),/未授权/);
    omitStrictPortableProjection(receiver,['health:foodAliasGroups','health:height']);
    assert.deepEqual(receiver.health,{});
});

test('new strict pull retains known local device state and never imports old remote no-confirmation consent',()=>{
    const local={deviceId:'local',libraryView:'routines',health:{},prefs:{experiments:{miScaleBle:false},healthBridge:{directMergeFromHash:false,inboxCursors:{fixture:'local'},mode:'local-only'}}};
    const remote={deviceId:'remote',libraryView:'actions',prescriptionActionSearch:'fixture-remote-search',cfg:{s3:{secret:'SYNTHETIC_SECRET'}},
        prefs:{unknownFuture:7,experiments:{miScaleBle:true},healthBridge:{directMergeFromHash:true,inboxCursors:{fixture:'remote'},mode:'auto'}}};
    preserveLocalSyncPreferences(local,remote);
    assert.equal(remote.deviceId,'local');
    assert.equal(remote.libraryView,'routines');
    assert.equal(remote.prescriptionActionSearch,undefined);
    assert.equal(remote.cfg,undefined);
    assert.equal(remote.prefs.experiments.miScaleBle,false);
    assert.equal(remote.prefs.healthBridge.directMergeFromHash,false);
    assert.equal(remote.prefs.healthBridge.inboxCursors.fixture,'local');
    assert.equal(remote.prefs.healthBridge.mode,'auto');
    assert.equal(remote.prefs.unknownFuture,7); // do not erase legacy unclassified business data
});

test('fresh materialized built-in templates count as defaults only for exact built-in content',()=>{
    const previous=/** @type {any} */(globalThis).window;
    const builtins=[{id:'tpl-fixture',system:'default body'}];
    /** @type {any} */(globalThis).window={dataAiTemplates:{DEFAULT_TEMPLATES:builtins}};
    try {
        assert.equal(isPortableSettingDefault('top:aiTemplates',structuredClone(builtins)),true);
        assert.equal(isPortableSettingDefault('top:aiTemplates',[{id:'tpl-fixture',system:'user edited'}]),false);
        assert.equal(isPortableSettingDefault('top:aiTemplateActiveId','tpl-fixture'),true);
    } finally { /** @type {any} */(globalThis).window=previous; }
});

test('safe voice is strict full-only setting, never generic file restore setting',()=>{
    const voice={engines:[{id:'v',url:'https://fixture.invalid/speak?token=AUTHORIZED'}]};
    assert.deepEqual(portableSettingsProjection({voice}),{});
    const rows=strictPortableProjection({voice});
    assert.deepEqual(rows,{'top:voice':voice});
    assert.deepEqual(applyStrictPortableProjection({},rows),{voice});
    assert.throws(()=>applyStrictPortableProjection({}, {'top:voice':{...voice,engines:[{...voice.engines[0],header:{Cookie:'PRIVATE'}}]}}),/凭据字段|认证请求头/);
});
