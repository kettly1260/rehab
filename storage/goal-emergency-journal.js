// Prepared only by the editable goal pane. All provenance remains in the
// adapter's private manager; this pure builder returns bytes, never writes.
import { composeGoalCommands, encodeGoalSlot, decodeGoalSlot, equalGoalValue as same } from './goal-emergency-codec.js';

/** @param {any} state @param {any} command @param {number} clock @param {string} deviceId @param {string} generation */
export function buildGoalPending({trusted,pending,inFlight,goalFlight},command,clock,deviceId,generation){
    if(!trusted?.stamp || !command || pending&&!pending.goal || inFlight&&!goalFlight)return null;
    const old=pending?.goal;
    let before=command.before,after=command.after;
    if(old){
        const base=old.baseStamp===trusted.stamp&&old.baseLastModified===trusted.lastModified;
        const parent=old.parentCommit===trusted.stamp&&old.parentLastModified===trusted.lastModified;
        if(!base&&!parent)return null;
        const anchor=base?old.before:old.parentGoal;
        const exact=same(command.after,old.after)&&(same(command.before,anchor)||same(command.before,old.before)||
            goalFlight&&same(command.before,goalFlight.command.after));
        if(same(command.after,old.after)&&clock===old.lastModified&&base)return {payload:pending.payload,goal:old};
        if(!exact&&!composeGoalCommands({before:anchor,after:old.after},command))return null;
        before=anchor;
    }
    const header={generation,baseStamp:trusted.stamp,baseLastModified:trusted.lastModified,before,after,lastModified:clock,deviceId};
    if(goalFlight){
        if(!inFlight||!same(before,goalFlight.command.before))return null;
        Object.assign(header,{parentCommit:inFlight,parentLastModified:goalFlight.clock,parentGoal:goalFlight.command.after});
    }
    const payload=encodeGoalSlot(header);
    return payload?{payload,goal:decodeGoalSlot(payload)}:null;
}


/** @param {any} adapter @param {any} manager @param {string} key @param {string} generation */
export function prepareGoalMirror(adapter,manager,key,generation){
    if(!manager?.prepareGoalMirror({buildGoalPending}))return false;
    adapter.flushGoalSync=(dbKey,value,command)=>dbKey===key&&adapter.goalCas&&
        manager.writeGoalPending(command,value.lastModified,value.deviceId,generation);
    return true;
}
