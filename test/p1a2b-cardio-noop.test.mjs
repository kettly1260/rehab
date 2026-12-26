import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function setup(previous) {
    const saves=[];
    const elements=new Map(['subText','curSet','curRep'].map(id=>[id,{innerText:''}]));
    const data={db:{cardio:previous},save(options){saves.push(options);}};
    const context=vm.createContext({window:{},data,workout:{mode:'cardio'},document:{getElementById(id){return elements.get(id);}}});
    vm.runInContext(readFileSync('workout-cardio.js','utf8'),context);
    const cardio=context.window.cardio;
    let renders=0;
    cardio.currentPlan=()=>({type:'walk',weight:70,target:30,met:3.5,name:'Synthetic walk'});
    cardio.updateUI=()=>{renders++;};
    return {cardio,data,saves,elements,renders:()=>renders};
}

test('identical normalized cardio plan is presentation-only and never marks the working revision dirty',()=>{
    // Property order differs intentionally: it is not a business change.
    const prior={weight:70,target:30,type:'walk'};
    const h=setup(prior);h.cardio.updatePlan();h.cardio.updatePlan();
    assert.equal(h.data.db.cardio,prior);
    assert.equal(h.saves.length,0);
    assert.equal(h.renders(),2);
    assert.equal(h.elements.get('curRep')?.innerText,30);
});

test('changed explicit cardio values and real legacy shape normalization continue to save',()=>{
    for(const prior of [{type:'walk',weight:65,target:30},{type:'walk',weight:'70',target:30},{type:'walk',weight:70,target:30,legacy:1},null]){
        const h=setup(prior);h.cardio.updatePlan();
        assert.deepEqual(JSON.parse(JSON.stringify(h.data.db.cardio)),{type:'walk',weight:70,target:30});
        assert.equal(h.saves.length,1);assert.equal(h.renders(),1);
        h.cardio.updatePlan();assert.equal(h.saves.length,1);
    }
});
