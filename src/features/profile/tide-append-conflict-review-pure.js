import { appendQuarantineNotice } from '../../../storage/s3-append-dispatch-pure.js';
// QA-only conflict review. Render immutable version data via textContent;
// no network calls until the user explicitly selects every conflicting record.
export async function openAppendConflictReview({host,sync,container}){
    const doc=container.ownerDocument;
    const el=(tag,text)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
    container.hidden=false;container.replaceChildren(el('p','正在核验云端并发记录…'));
    const review=await sync.appendOperation('inspect',{quiet:true});
    if(!review.ok){
        const reason=el('p',review.reason||'检查未完成');
        if(review.code==='APPEND_SCHEMA_UNSUPPORTED'){
            const {top,health,prefs,bridge}=review.schemaAudit||{};
            const details=el('pre',JSON.stringify({top,health,prefs,bridge},null,2));details.className='pfMonoBox';
            container.replaceChildren(reason,el('p','仅显示本机未识别字段名与数量，不含数据内容。请勿删除记录或清空云端。'),details);
        }else container.replaceChildren(reason);
        return;
    }
    const notice=appendQuarantineNotice(review.excludedSettings);
    if(!review.conflicts.length){container.replaceChildren(el('p','当前没有待审阅冲突'),...(notice?[el('p',notice)]:[]));return;}
    const form=el('form'),choices=new Map();
    form.className='tideForm';
    form.append(el('p','不同设备对同一记录做了不同修改。请选择要保留的版本；原始提交永久保留。'));
    if(notice)form.append(el('p',notice));
    if(review.unsent)form.append(el('p','本机仍有未上传的编辑。请先上传然后重新审阅。'));
    const submit=el('button','确认全部选择并合并');submit.type='submit';submit.disabled=true;submit.className='pfSolid';
    for(const [index,conflict] of review.conflicts.entries()){
        const field=el('fieldset'),legend=el('legend',conflict.entity+' · '+conflict.recordId);
        field.append(legend);
        for(const version of conflict.versions){
            const label=el('label'),radio=el('input'),summary=el('pre',JSON.stringify(version.record,null,2));
            radio.type='radio';radio.name='append-conflict-'+index;radio.value=version.id;
            summary.className='pfMonoBox';
            label.append(radio,doc.createTextNode((version.record.deleted?'保留删除':'保留此版本')+' · '+version.id.slice(0,12)),summary);
            radio.addEventListener('change',()=>{
                choices.set(index,{entity:conflict.entity,recordId:conflict.recordId,commitId:version.id,
                    needsRestore:!version.record.deleted&&conflict.deletes.length>0});
                submit.disabled=review.unsent||choices.size!==review.conflicts.length;
            });
            field.append(label);
        }
        form.append(field);
    }
    const status=el('p');form.append(submit,status);container.replaceChildren(form);
    form.addEventListener('submit',async event=>{
        event.preventDefault();if(submit.disabled)return;
        const selected=[...choices.values()];
        if(selected.some(c=>c.needsRestore)&&!host.confirm('所选版本包含已删除记录，确认明确恢复？'))return;
        if(!host.confirm('确认应用所选冲突版本？原始提交会保留。'))return;
        submit.disabled=true;
        try{
            const result=await sync.appendOperation('resolve',{review:{token:review.token,choices:selected.map(c=>({...c,confirmRestore:c.needsRestore}))},quiet:true});
            if(result.ok){container.replaceChildren(el('p','已合并所选版本，原始提交保留。'));return;}
            status.textContent=result.reason||'未完成；请重新检查当前版本';
        }finally{if(submit.isConnected)submit.disabled=false;}
    });
}
