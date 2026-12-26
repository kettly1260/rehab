// Exceptional boot path only, imported after a matching private slot exists.
import { emergencyCandidate } from './goal-emergency-codec.js';

/** @param {Pick<Storage,'length'|'key'|'getItem'>} ls @param {string} prefix @param {any} host @param {any} native */
export async function selectEmergency(ls,prefix,host,native,manager,key) {
    /** @type {any[]} */
    const compatible=[];
    try {
        for(let i=0;i<ls.length;i++){
            const key=ls.key(i);
            if(!key?.startsWith(prefix))continue;
            const raw=ls.getItem(key);
            try {
                const candidate=emergencyCandidate(raw,native);
                if(candidate)compatible.push(candidate.kind==='goal-v1'?{...candidate,slotKey:key,raw}:candidate);
            } catch { /* malformed or unrelated slots are never replayed */ }
        }
    } catch {
        host.errorBus?.event?.('storage','emergency-slot-unavailable',{});
        host.toast?.show?.('应急草稿暂无法核对，已保留；本页暂不保存，请刷新重试。','warn');
        return {candidate:false,blocked:true};
    }
    if(compatible.length>1){
        host.errorBus?.event?.('storage','emergency-conflict',{count:compatible.length});
        const includesGoal=compatible.some(candidate=>candidate.kind==='goal-v1');
        const keep=host.confirm?.(includesGoal
            ? '检测到多个未确认的页面应急草稿，无法安全自动合并。保留全部草稿，浏览上次完整保存的数据库；本页暂不保存，以免未确认草稿失效。刷新后可重新选择。'
            : '检测到多个未确认的页面应急草稿，无法安全自动合并。确定：保留全部草稿，继续使用上次完整保存的数据库；取消：本页暂不保存，刷新后可重新选择。');
        const blocked=includesGoal||!keep;
        host.toast?.show?.(blocked?'应急草稿已保留。本页暂不保存，刷新后可重新选择。':'应急草稿已保留，已选择上次完整保存的数据库。','warn');
        return {candidate:false,blocked};
    }
    if(!compatible.length)return {candidate:null,blocked:false};
    const one=compatible[0],prompt=one.kind==='goal-v1'
        ? '发现一份未确认的目标输入草稿。仅在其他页面已关闭或停止写入时确认恢复该目标输入；其他数据仍以上次完整保存的数据库为准。取消：保留草稿，浏览上次完整数据，本页暂不保存；刷新后可重新选择。'
        : '发现一份未确认的应急设置草稿。仅在其他页面已关闭或停止写入时确认恢复设置；训练历史和 AI 对话仍以上次完整数据库为准，草稿中的新增记录不保证恢复。取消：保留草稿，继续使用完整数据库。';
    if(!host.confirm?.(prompt)){
        const blocked=one.kind==='goal-v1';
        if(blocked)host.toast?.show?.('目标输入草稿已保留，本页暂不保存，刷新后可重新选择。','warn');
        return {candidate:false,blocked};
    }
    if(one.kind==='goal-v1'){
        await (await import('./goal-kv-write.js')).recoverGoal(manager,host,key,native.generation,native.root,one);
        host.toast?.show?.('已恢复未确认的目标输入。','warn');
        return {candidate:true,blocked:false};
    }
    return {candidate:one,blocked:false};
}
