// QA-only explicit epoch review. No publication on inspect or configuration save.
export async function openEpochReview({host,sync,container}){
    const doc=container.ownerDocument,el=(tag,text)=>{const node=doc.createElement(tag);node.textContent=text;return node;};
    container.hidden=false;container.replaceChildren(el('p','正在完整检查同步分代…'));
    const result=await sync.appendOperation('checkpoint-inspect',{quiet:true});
    if(!result.ok){
        if(result.code==='APPEND_SCHEMA_UNSUPPORTED'){
            const {top,health,prefs,bridge}=result.schemaAudit||{};
            const details=el('pre',JSON.stringify({top,health,prefs,bridge},null,2));details.className='pfMonoBox';
            container.replaceChildren(el('p',result.reason),el('p','本机兼容检查未通过，尚未检查云端分代。仅显示字段名和数量，请保留备份。'),details);
            return;
        }
        container.replaceChildren(el('p',result.reason||'检查失败'),el('p','请先在「备份与导出」保存本机副本，暂停全部设备同步。若历史分代发生变化或有并发检查点，当前验证模式不能自动修复；保留旧对象和原始提交，待人工核对后再加入，切勿删除云端文件或重置同步。'));
        return;
    }
    const status=el('p','当前分代：'+result.epoch.slice(0,12)+'；已核验 '+result.commits+' 项提交。');
    const explanation=el('p','创建新分代不会删除旧文件。请先暂停其他设备的同步并更新至支持分代的版本；如果旧设备再写入旧分代，所有已更新客户端会暂停同步以保留记录。');
    const action=el('button',result.canJoin?'加入已核验的新分代':'创建新同步分代');action.type='button';
    action.disabled=!(result.canCreate||result.canJoin);action.className='pfSolid';
    container.replaceChildren(status,explanation,action);
    action.addEventListener('click',async()=>{
        if(action.disabled||!host.confirm(result.canJoin?'确认加入当前已核验的检查点？本地未上传修改不会被覆盖。':'确认其他设备已经停止旧分代写入，并创建新的完整检查点？'))return;
        action.disabled=true;
        const next=await sync.appendOperation(result.canJoin?'checkpoint-join':'checkpoint-create',{quiet:true,review:{token:result.token,approved:true}});
        if(next.ok){container.replaceChildren(el('p','已加入分代；旧历史完整保留。'));return;}
        status.textContent=next.reason||'未完成；请重新审阅';
    });
}
