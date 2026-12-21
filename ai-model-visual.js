// @ts-nocheck
/* global module */
(function attachAiModelVisual(root) {
    'use strict';
    const CDN_BASE = 'https://registry.npmmirror.com/@lobehub/icons-static-svg/latest/files/icons/';
    const ICON_SLUGS = { openai:'openai',gemini:'gemini',grok:'grok',deepseek:'deepseek',claude:'claude',qwen:'qwen',doubao:'doubao',kimi:'kimi',minimax:'minimax',mimo:'xiaomimimo',glm:'zhipu',mistral:'mistral',meta:'meta',llama:'meta',ollama:'ollama',perplexity:'perplexity',cohere:'cohere',baichuan:'baichuan',yi:'zeroone',stepfun:'stepfun',siliconflow:'siliconcloud',openrouter:'openrouter',azure:'azure',huggingface:'huggingface' };
    const ICONS = Object.fromEntries(['openai','gemini','grok','deepseek','claude','qwen','doubao','kimi','minimax','mimo','glm','generic'].map(key => [key, `assets/model-icons/${key}.svg`]));
    const MARKS = { openai:'GPT',gemini:'Gem',grok:'G',deepseek:'DS',claude:'C',qwen:'Q',doubao:'豆',kimi:'K',minimax:'MM',mimo:'Mi',glm:'GLM' };
    const COMPACT_WRAPPER_RE = /^(?:claude|anthropic|openai|gpt|chatgpt|google|gemini|deepseek)(?:[-_\s]+)/i;
    function detect(value='') {
        const s=String(value||'').toLowerCase();
        const rules=[[/antigravity|\bacp\b/,'gemini','Antigravity','AG'],[/grok|x-ai|\bxai\b/,'grok','Grok','G'],[/gemini|google/,'gemini','Gemini','Gem'],[/deepseek/,'deepseek','DeepSeek','DS'],[/claude|anthropic/,'claude','Claude','C'],[/qwen|通义|tongyi/,'qwen','Qwen','Q'],[/doubao|豆包|volc|火山/,'doubao','豆包','豆'],[/kimi|moonshot|moon/,'kimi','Kimi','K'],[/minimax/,'minimax','MiniMax','MM'],[/mimo/,'mimo','Mimo','Mi'],[/glm|chatglm|zhipu|智谱/,'glm','GLM','GLM'],[/gpt|openai|chatgpt|\bo[134]\b|o1|o3|o4/,'openai','OpenAI','GPT']];
        const found=rules.find(([re])=>re.test(s)); return found ? {key:found[1],label:found[2],mark:found[3]} : {key:'generic',label:'AI 模型',mark:'AI'};
    }
    function normalizeKey(value=''){ return String(value||'').trim().toLowerCase().replace(/[^a-z0-9_-]/g,''); }
    function providerKey(provider=''){ const found=detect(provider); return found.key!=='generic' ? found.key : normalizeKey(String(provider||'').split(':')[0])||'generic'; }
    function iconFallbackSrcs(key='generic'){ const safe=normalizeKey(key)||'generic'; if(safe==='generic') return [ICONS.generic]; const slug=ICON_SLUGS[safe]||safe; const remote=safe==='kimi'?[`${CDN_BASE}${slug}.svg`]:[`${CDN_BASE}${slug}-color.svg`,`${CDN_BASE}${slug}.svg`]; return [...new Set([ICONS[safe],...remote,ICONS.generic].filter(Boolean))]; }
    function hashHue(key='generic'){ let h=0; for(const c of String(key||'generic')) h=((h<<5)-h+c.charCodeAt(0))|0; return Math.abs(h)%360; }
    function themeFor(key='generic',dark){ const h=hashHue(key); const d=dark==null?!!root.matchMedia?.('(prefers-color-scheme: dark)').matches:!!dark; return d?{bg:`linear-gradient(135deg, hsl(${h} 28% 22%), hsl(${(h+28)%360} 24% 16%))`,color:`hsl(${h} 62% 90%)`,markBg:`color-mix(in srgb, hsl(${h} 36% 36%) 58%, var(--md-sys-surface-container-highest))`}:{bg:`linear-gradient(135deg, hsl(${h} 64% 93%), hsl(${(h+28)%360} 60% 90%))`,color:`hsl(${h} 52% 22%)`,markBg:`color-mix(in srgb, hsl(${h} 72% 80%) 56%, white)`}; }
    function resolve({modelId='',provider='',iconKey='',dark,local}={}){ const found=detect(modelId); const candidate=normalizeKey(iconKey); const explicit=(ICONS[candidate]||ICON_SLUGS[candidate])?candidate:''; const key=explicit||(found.key!=='generic'?found.key:providerKey(provider))||'generic'; return {...found,key,mark:MARKS[key]||found.mark||'AI',iconSrcs:local?[ICONS[key]||ICONS.generic]:iconFallbackSrcs(key),theme:themeFor(key,dark)}; }
    function modelLabelCandidates(model={}){
        const id=String(model?.modelId||model?.id||model?.model||'').trim();
        const display=String(model?.displayName||'').trim();
        const custom=!!(display&&id&&display!==id);
        const full=custom?display:(id||display||'模型').replace(/\s+/g,' ');
        const pathPart=full.split('/').pop()||full;
        const compact=custom?full:(pathPart.replace(COMPACT_WRAPPER_RE,'').replace(/[-_\s]+thinking$/i,'').trim()||pathPart);
        return {full,compact,custom,id};
    }
    function compactModelName(model={}){ return modelLabelCandidates(model).compact; }
    const MODEL_BADGES = {"gemini":["Gemini","light"],"gemma":["Gemma","light"],"deepseek":["DeepSeek",""],"glm":["GLM / 智谱","dark"],"kimi":["Kimi","dark"],"claude":["Claude","light"],"qwen":["Qwen","dark"],"mistral":["Mistral","light"],"llama":["Llama / Meta",""],"doubao":["豆包",""],"minimax":["MiniMax","light"],"cohere":["Cohere",""],"perplexity":["Perplexity","light"],"hunyuan":["腾讯混元",""],"stepfun":["阶跃星辰",""],"baichuan":["百川","light"],"wenxin":["文心 / ERNIE",""],"spark":["讯飞星火","light"],"nemotron":["Nemotron / NVIDIA","light"],"yi":["Yi / 零一万物","dark"],"openai":["GPT / OpenAI","mono"],"codex":["Codex","mono"],"grok":["Grok","mono"]};
    // Positions: light normal, light selected, dark normal, dark selected.
    // Chosen against the six built-in Tide palettes at the actual avatar size.
    const modelBadgePads = Object.freeze({
        gemini:'dddt', gemma:'ddtt', deepseek:'tlll', glm:'ttll', kimi:'ttll',
        claude:'ddtt', qwen:'ttll', mistral:'ddtt', llama:'llll', doubao:'ddtt',
        minimax:'dddt', cohere:'ttll', perplexity:'ddtt', hunyuan:'ddtt',
        stepfun:'dddt', baichuan:'ddtt', wenxin:'tlll', spark:'ddtt',
        nemotron:'ddtt', yi:'ttll'
    });
    const modelIconChoices = Object.freeze({ '':'自动匹配',initials:'仅显示首字母', ...Object.fromEntries(Object.entries(MODEL_BADGES).map(([k,[label]])=>[k,label])) });
    const modelFamilies = [
        ['codex',/^(?:codex|gpt[-_.][\w.-]*[-_.]codex)(?:[-_.\d]|$)/,['openai','codex']],
        ['openai',/^(?:gpt|chatgpt|o[134])(?:[-_.]|$)/,['openai']],
        ['grok',/^grok(?:[-_.\d]|$)/,['xai','x-ai','grok']],
        ['gemini',/^gemini(?:[-_.\d]|$)/, ['google','google-ai','gemini']],
        ['gemma',/^gemma(?:[-_.\d]|$)/,['google','google-ai','gemma']],
        ['deepseek',/^deepseek(?:[-_.\d]|$)/,['deepseek','deepseek-ai']],
        ['glm',/^(?:glm|chatglm)(?:[-_.\d]|$)/,['zhipu','zhipuai','z.ai','z-ai','thudm']],
        ['kimi',/^(?:kimi|moonshot)(?:[-_.\d]|$)/,['moonshot','moonshotai','moonshot-ai']],
        ['claude',/^claude(?:[-_.\d]|$)/,['anthropic']],
        ['qwen',/^(?:qwen|qwq)(?:[-_.\d]|$)/,['qwen','alibaba','alibaba-cloud']],
        ['mistral',/^(?:mistral|mixtral|codestral|pixtral|ministral|magistral|devstral)(?:[-_.\d]|$)/,['mistral','mistralai']],
        ['llama',/^(?:meta[-_.])?llama(?:[-_.\d]|$)/,['meta','meta-llama','llama']],
        ['doubao',/^doubao(?:[-_.\d]|$)/,['bytedance','byte-dance','volcengine','doubao']],
        ['minimax',/^minimax(?:[-_.\d]|$)/,['minimax','minimaxai']],
        ['cohere',/^command(?:[-_.](?:r|a|light|nightly)(?:[-_.\d]|$)|$)/,['cohere']],
        ['perplexity',/^sonar(?:[-_.\d]|$)/,['perplexity']],
        ['hunyuan',/^hunyuan(?:[-_.\d]|$)/,['tencent','tencent-hunyuan']],
        ['stepfun',/^step(?:[-_.]?\d|$)/,['stepfun','stepfun-ai']],
        ['baichuan',/^baichuan(?:[-_.\d]|$)/,['baichuan','baichuan-inc']],
        ['wenxin',/^(?:ernie|wenxin)(?:[-_.\d]|$)/,['baidu','wenxin','ernie']],
        ['spark',/^spark(?:[-_.\d]|$)/,['iflytek']],
        ['nemotron',/^(?:nemotron|llama[-_.]\S+[-_.]nemotron)(?:[-_.\d]|$)/,['nvidia']],
        ['yi',/^yi(?:[-_.\d]|$)/,['01-ai','01ai','lingyiwanwu']]
    ];
    function familyForBadge(id, canonical) {
        const parts=String(id||'').trim().toLowerCase().split('/');
        if (parts.length === 2 && parts[0] === 'models') parts.shift();
        if (parts.length>2 || parts.some(x=>!x)) return '';
        const [scope]=parts;
        const model=parts.at(-1);
        return modelFamilies.find(([key,pattern,scopes])=>pattern.test(model)
            && (parts.length===2 ? (canonical || scopes.includes(scope)) : !['cohere','perplexity','spark','stepfun','wenxin'].includes(key)))?.[0] || '';
    }
    function iconChoiceKey(row={}) {
        if (!row.profileId || !row.provider || !row.endpointFingerprint || !row.modelId) return '';
        return 'rehab:model-icon:v1:'+JSON.stringify([row.profileId,row.provider,row.endpointFingerprint,row.modelId]);
    }
    function readModelIconChoice(row) {
        const key=iconChoiceKey(row);
        try { const choice=key ? root.localStorage.getItem(key) : ''; return Object.hasOwn(modelIconChoices,choice) ? choice : ''; }
        catch { return ''; }
    }
    function writeModelIconChoice(row, choice) {
        const key=iconChoiceKey(row);
        if (!key || !Object.hasOwn(modelIconChoices,choice)) return false;
        try { if (choice) root.localStorage.setItem(key,choice); else root.localStorage.removeItem(key); root.dispatchEvent(new CustomEvent('rehab:model-icon-change')); return true; }
        catch { return false; }
    }
    function modelBadge(row={}, override) {
        const raw=String(row.modelId||'').trim().split('/').filter(Boolean).at(-1)||'AI';
        const tokens=raw.match(/[\p{L}\p{N}]+/gu)||[];
        let mark=(tokens.length>1 && /^\p{L}/u.test(tokens[1]) ? [...tokens[0]][0]+[...tokens[1]][0] : [...(tokens[0]||'AI')].slice(0,2).join('')).toUpperCase();
        if (/^(?:gpt|chatgpt)(?:[-_.]|$)/i.test(raw)) mark='GPT';
        if (/^grok(?:[-_.\d]|$)/i.test(raw)) mark='GK';
        if (/^(?:codex|gpt[-_.][\w.-]*codex)(?:[-_.\d]|$)/i.test(raw)) mark='CX';
        const choice=override===undefined ? readModelIconChoice(row) : override;
        const found=choice==='initials' ? '' : choice || (row.canonicalId ? familyForBadge(row.canonicalId,true) : familyForBadge(row.modelId,false));
        const icon=Object.hasOwn(MODEL_BADGES,found) ? MODEL_BADGES[found] : null;
        return icon ? { mark, icon:'assets/model-icons/lobe-1.107.0/'+found+'.svg', pads:modelBadgePads[found]||'tttt', mono:icon[1]==='mono' } : { mark };
    }
    function mountModelBadge(el, badge) {
        const {mark,icon,pads,mono}=badge;
        const applyPads=values=>['badgeDay','badgeDaySelected','badgeNight','badgeNightSelected'].forEach((key,i)=>{
            const value=values?.[i]; if(value && value!=='t') el.dataset[key]=value; else delete el.dataset[key];
        });
        const reset=()=>{ el.textContent=mark; delete el.dataset.modelArt; delete el.dataset.modelMono; applyPads(''); };
        reset();
        if (!icon) return;
        const img=el.ownerDocument.createElement('img');
        img.alt=''; img.loading='lazy'; img.decoding='async'; img.width=20; img.height=20;
        el.dataset.modelArt=pads; if (mono) el.dataset.modelMono='1'; applyPads(pads);
        img.addEventListener('error',()=>{ if (img.parentElement!==el) return; reset(); },{once:true});
        img.src=icon; el.replaceChildren(img);
    }
    root.aiModelVisual={modelBadge,modelIconChoices,readModelIconChoice,writeModelIconChoice,mountModelBadge,resolve,detect,iconFallbackSrcs,providerKey,hashHue,themeFor,compactModelName,modelLabelCandidates,ICON_SLUGS,ICONS,CDN_BASE};
    if(typeof module!=='undefined'&&module.exports) module.exports=root.aiModelVisual;
})(typeof window!=='undefined'?window:globalThis);
