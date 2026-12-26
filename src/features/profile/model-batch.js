// @ts-nocheck
// Local catalog edits only. The native transaction owns acknowledgement.
export const identity = m => JSON.stringify([m.profileId, m.id]);
const reasonKey = r => identity({ profileId: r?.profileId, id: r?.modelId || r?.model });
import { configProof as proof, commitCatalog } from './catalog-mutation.js';
function references(host) {
    const ai = host.ai, cfg = ai.cfg, refs = new Map();
    const add = (ref, why) => { if (ref?.profileId && (ref.modelId || ref.model)) refs.set(reasonKey(ref), why); };
    for (const p of cfg.profiles || []) add({ profileId: p.id, model: p.model }, '默认模型');
    add({ profileId: cfg.activeProfileId, model: cfg.model }, '当前默认');
    for (const [id, route] of Object.entries(cfg.taskRoutes || {})) {
        const label = ai.getTaskDefinition?.(id)?.label || id;
        add(route.primary || route, label + '主模型');
        for (const ref of route.fallbacks || []) add(ref, label + '备用模型');
    }
    add(ai.overrideModel, '临时模型');
    for (const id of ['advice.chat', 'advice.vision']) add(host.data?.adviceModelDraft?.get(id), '仅本次');
    return refs;
}
export function planBatch(host, keys, action) {
    const ai = host.ai, refs = references(host), selected = new Set(keys), reasons = {}, changed = [];
    const skip = reason => { reasons[reason] = (reasons[reason] || 0) + 1; };
    const seen = new Set(), counts = new Map();
    for (const m of ai.models || []) counts.set(identity(m), (counts.get(identity(m)) || 0) + 1);
    const next = (ai.models || []).flatMap(m => {
        const key = identity(m);
        if (!selected.has(key)) return [m];
        if (seen.has(key)) return [m];
        seen.add(key);
        if (counts.get(key) > 1) { skip('模型标识重复'); return [m]; }
        const p = ai.findProfile(m.profileId);
        if (!p || p.archived || !host.aiModelCatalogPure?.modelMatchesEndpoint(m, p)) { skip('连接待确认或已归档'); return [m]; }
        if (['disable', 'remove'].includes(action) && refs.has(key)) { skip(refs.get(key)); return [m]; }
        if (action === 'remove') { changed.push(key); return []; }
        const enabled = action === 'enable';
        if ((m.enabled !== false) === enabled) { skip('状态已符合'); return [m]; }
        changed.push(key);
        return [{ ...m, enabled }];
    });
    for (const key of selected) if (!seen.has(key)) skip('模型已变更');
    return { next, changed, reasons };
}
export async function commitBatch(host, keys, action, confirmRemove = () => true) {
    const ai = host.ai;
    if (ai._catalogBatchNeedsRefresh) throw Error('本机目录需刷新核对，暂不能继续写入');
    if (action === 'favorite' || action === 'unfavorite') {
        const known = new Set((ai.models || []).filter(m => ai.findProfile(m.profileId)).map(identity));
        const selected = keys.filter(k => known.has(k));
        const result = host.aiTaskSettings.setFavorites(selected.map(k => JSON.parse(k)), action === 'favorite');
        if (keys.length > selected.length) result.reasons['连接待确认或模型已变更'] = keys.length - selected.length;
        return result;
    }
    if (!['enable', 'disable', 'remove'].includes(action)) throw Error('未知操作');
    await ai.loadModelCatalogPure();
    const before = JSON.stringify(ai.models || []), cfg = proof(ai.cfg);
    const refProof = JSON.stringify([...references(host)]);
    const result = planBatch(host, keys, action);
    if (!result.changed.length) return result;
    if (action === 'remove' && !confirmRemove(result)) return null;
    await commitCatalog(ai, host, result.next, { strict: true, validate() {
        if (JSON.stringify(ai.models || []) !== before || proof(ai.cfg) !== cfg || JSON.stringify([...references(host)]) !== refProof)
            throw Error('目录或模型引用已变化，请退出批量管理后重试');
    } });
    return result;
}
const summary = r => '已处理 ' + r.changed.length + ' 项' +
    Object.entries(r.reasons).map(([why, n]) => '；跳过 ' + n + ' 项（' + why + '）').join('');
// In-place batch view, shared by directory and provider detail. No new route.
export function mountBatch({ host, target, models, close, search = false }) {
    const doc = host.document, selected = new Set();
    let filtered = models, limit = 24, busy = false, status = '';
    const catalogProof = () => JSON.stringify([proof(host.ai.cfg), host.ai.models || []]);
    let viewProof = catalogProof();
    const el = (tag, cls, value) => { const n = doc.createElement(tag); n.className = cls; if (value != null) n.textContent = value; return n; };
    const btn = (name, fn) => { const n = el('button', 'md-btn md-btn-tonal', name); n.type = 'button'; n.onclick = fn; return n; };
    const panel = el('div', 'pfSectionGroup'), controls = el('div', 'tideActions'), rows = el('div', 'pfList');
    const message = el('div','ai-provider-bulk-status'); message.setAttribute('role','status');
    const exit = btn('退出批量管理', close), selectAll = btn('', () => { filtered.forEach(m => selected.add(identity(m))); draw(); });
    controls.append(selectAll, exit);
    const actions = el('div','tideActions');
    const run = async action => {
        if (busy || !selected.size) return;
        busy = true; draw();
        try {
            if (catalogProof() !== viewProof) throw Error('模型目录或连接已变化，请退出批量管理后重试');
            const result = await commitBatch(host, [...selected], action, r => host.confirm('仅移除本地目录 ' + r.changed.length + ' 项，不会删除远端模型。' + summary(r).replace('已处理','将处理') + '。继续？'));
            if (result) { viewProof = catalogProof(); status = summary(result); for (const k of result.changed) selected.delete(k); }
        } catch(e) { status = e.message || '未完成，请重试'; }
        finally {
            busy = false;
            const available = new Map((host.ai.models || []).map(m => [identity(m),m]));
            models = models.map(m => available.get(identity(m))).filter(Boolean);
            filtered = filtered.map(m => available.get(identity(m))).filter(Boolean);
            draw();
        }
    };
    for (const [action, label] of Object.entries({favorite:'收藏',unfavorite:'取消收藏',enable:'启用',disable:'停用',remove:'移除本地目录'}))
        actions.append(btn(label, () => run(action)));
    if (search) {
        const input = el('input',''); input.type = 'search'; input.placeholder = '搜索已添加模型'; input.setAttribute('aria-label','搜索已添加模型');
        input.oninput = () => { if (busy) return; selected.clear(); limit=24; filtered=models.filter(m => [m.id,m.displayName,m.alias].join(' ').toLowerCase().includes(input.value.trim().toLowerCase())); draw(); };
        panel.append(input);
    }
    panel.dataset.modelBatch = '';
    panel.append(controls, actions, message, rows);
    function updateControls() {
        selectAll.textContent = '全选当前筛选 (' + filtered.length + ')';
        message.textContent = '已选 ' + selected.size + ' 项' + (status ? ' · ' + status : '');
        [...controls.children,...actions.children].forEach(b => b.disabled = busy || (b.parentNode === actions && !selected.size));
    }
    function draw() {
        updateControls();
        rows.replaceChildren();
        for (const m of filtered.slice(0,limit)) {
            const row = el('label','pfListRow'), check = el('input',''); check.type='checkbox';
            check.checked=selected.has(identity(m)); check.disabled=busy; check.setAttribute('aria-label','选择 '+m.id+' · '+m.profileId);
            check.onchange=()=>{ if(check.checked) selected.add(identity(m)); else selected.delete(identity(m)); updateControls(); };
            const body=el('span','pfRowBody'), p=host.ai.findProfile(m.profileId);
            body.append(el('strong','',m.displayName||m.id),el('small','',m.id+' · '+(p?.name||m.profileId)+' · '+(p?.enabled===false||m.enabled===false?'已停用':'已启用')+(host.aiTaskSettings?.favoriteKeys().has(m.profileId+'::'+m.id)?' · 已收藏':'')));
            row.append(check,body); rows.append(row);
        }
        if (filtered.length>limit) rows.append(btn('显示更多',()=>{limit+=24;draw();}));
    }
    target.replaceChildren(panel); draw();
}
