// @ts-nocheck
// Explicit synthetic persistence contract for VM logic tests, not a native proof.
export const goalReceiptProjection = db => {
    const h=db.health||{},direction=h.goalType==='gain'?'gain':'loss';
    return {direction,draft:h.bodyGoalDrafts?.find(row=>row?.id===direction&&!row.deleted)||null,
        reeval:h.dietGoal?[h.dietGoal.needsReeval===true,h.dietGoal.source??null]:null};
};
export function installGoalReceiptFixture(data) {
    let durable=JSON.parse(JSON.stringify(data.db));
    const old=data.save;
    data._readyState='ready';data._storageMode='idb';data.DB_KEY='synthetic';
    data._storage={staged:async operation=>{
        if(operation!=='goal')throw Error('unexpected proof operation');
        return {goal:goalReceiptProjection(durable),revision:{generation:'rehab_pro_storage',stamp:'synthetic'}};
    }};
    data.save=function(...args){
        old?.apply(this,args);this._dbDirty=true;
        if(!this._pendingPersistPromise)this._pendingPersistPromise=Promise.resolve().then(()=>{
            durable=JSON.parse(JSON.stringify(this.db));this._dbDirty=false;this._pendingPersistPromise=null;
        });
    };
    data.flush=async function(){await this._pendingPersistPromise;};
    return data;
}
