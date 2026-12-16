// One independent preference per origin. Health data is never persisted here.
(() => {
  'use strict';
  const {presets,tokens,groups}=window.RehabPalette;
  const roleNames={canvas:'底色',paper:'表面',inlay:'内衬',ink:'文字',seed:'主色',companion:'辅色'};
  const root=document.documentElement;
  const key='rehab.tide.v3x.appearance';
  const customKey='rehab.tide.v3x.customThemes';
  const system=matchMedia('(prefers-color-scheme:dark)');
  const modes={light:'浅色',dark:'深色',auto:'跟随系统'};
  const ranges={opacity:['玻璃透明度',6,52,'%'],blur:['背景模糊',0,40,' px'],chroma:['色彩浓度',0,150,'%']};
  const legacy={blue:['蓝','#0061a4'],purple:['紫','#7b4f9d'],green:['绿','#386a20'],amber:['琥珀','#a4570d'],rose:['玫瑰','#b71c5c'],teal:['青绿','#006a6a'],orange:['橙','#9a4600']};
  const isColor=hex=>typeof hex==='string'&&/^#[\da-f]{6}$/i.test(hex);
  const preset=id=>({id,...presets[id]});
  const cloneObj=obj=>{try{return JSON.parse(JSON.stringify(obj))}catch{return obj}};
  function clean(v){
    const cfg=preset(Object.hasOwn(presets,v?.id)?v.id:'sage');
    if(isColor(v?.seed))cfg.seed=v.seed;
    for(const mode of ['light','dark']){
      for(const k of Object.keys(roleNames)){
        const val=v?.[mode]?.[k]??v?.[mode+'-'+k];
        if(isColor(val))cfg[mode]={...cfg[mode],[k]:val};
      }
    }
    for(const [k,[,a,b]] of Object.entries(ranges)){
      const lo=k==='opacity'?100-b:a,hi=k==='opacity'?100-a:b;
      if(Number.isInteger(v?.[k]))cfg[k]=Math.max(lo,Math.min(hi,v[k]));
    }
    return cfg;
  }
  function getCustomThemes(){
    try{
      const raw=JSON.parse(localStorage.getItem(customKey)||'[]');
      return Array.isArray(raw)?raw.filter(item=>item&&typeof item.id==='string'&&item.name):[];
    }catch{return []}
  }
  function writeCustomThemes(list){
    try{localStorage.setItem(customKey,JSON.stringify(list))}catch{}
  }
  const read=()=>{
    let v;
    try{v=JSON.parse(localStorage.getItem(key))}catch{ /* storage may be unavailable on file: */ }
    const cfg=clean(v?.cfg),library={};
    for(const id of Object.keys(presets)){
      if(v?.library?.[id]?.id===id)library[id]=clean(v.library[id]);
    }
    const customs=getCustomThemes();
    const activeCustom=typeof v?.activeCustomId==='string'&&customs.some(c=>c.id===v.activeCustomId)?v.activeCustomId:null;
    // 仅当当前处于预设模式时才把 cfg 同步给对应预设库；自定义命名主题绝不覆盖原预设
    if(!activeCustom)library[cfg.id]=cloneObj(cfg);
    return {cfg,library,mode:Object.hasOwn(modes,v?.mode)?v.mode:'auto',activeCustomId:activeCustom};
  };
  let state=read(), saved=cloneObj(state), dark, panel, preview, seedGuardEl, pendingSeed='';
  const persist=()=>{
    if(state.activeCustomId){
      const list=getCustomThemes();
      const idx=list.findIndex(x=>x.id===state.activeCustomId);
      if(idx>=0){
        list[idx]={...list[idx],cfg:cloneObj(state.cfg),mode:state.mode,basePresetId:state.cfg.id,updatedAt:Date.now()};
        writeCustomThemes(list);
      }
    }else{
      state.library={...state.library,[state.cfg.id]:cloneObj(state.cfg)};
    }
    saved=cloneObj(state);
    if(parent!==window){
      parent.postMessage({type:'rehab-request',cfg:state.cfg,mode:state.mode},'*');
      return;
    }
    try{localStorage.setItem(key,JSON.stringify(state))}catch{ /* in-memory preview */ }
  };
  function getActiveThemeInfo(){
    const custom=state.activeCustomId?getCustomThemes().find(x=>x.id===state.activeCustomId):null;
    return {
      kind:custom?'custom':'preset',
      id:custom?custom.id:state.cfg.id,
      customId:custom?custom.id:null,
      name:custom?custom.name:state.cfg.name,
      basePresetId:state.cfg.id,
      mode:state.mode,
      dark,
    };
  }
  function apply(){
    dark=state.mode==='auto'?system.matches:state.mode==='dark';
    root.dataset.theme=dark?'dark':'light';
    root.dataset.preset=state.cfg.id;
    const map=tokens(state.cfg,dark);
    for(const [prop,color] of Object.entries(map))root.style.setProperty(prop,color);
    window.dispatchEvent(new CustomEvent('rehab:palette',{detail:{...state,dark,activeTheme:getActiveThemeInfo()}}));
    if(panel)syncPanel();
  }
  function set(cfg,mode=state.mode,opts={}){
    const nextCfg=cloneObj(cfg);
    const nextCustomId=opts.customId!==undefined?opts.customId:state.activeCustomId;
    // 自定义命名主题独立保存，绝不回写 state.library[nextCfg.id] 覆写原预设
    const nextLibrary=nextCustomId?state.library:{...state.library,[nextCfg.id]:cloneObj(nextCfg)};
    state={cfg:nextCfg,mode,library:nextLibrary,activeCustomId:nextCustomId};
    apply();
  }
  function toggle(){set(state.cfg,dark?'light':'dark');persist()}
  function send(frame){frame.contentWindow?.postMessage({type:'rehab-theme',cfg:state.cfg,dark},'*')}
  system.addEventListener('change',()=>{if(state.mode==='auto')apply()});
  if(parent!==window)addEventListener('message',e=>{
    if(e.source!==parent||e.data?.type!=='rehab-theme')return;
    set(clean(e.data.cfg),e.data.dark?'dark':'light',{customId:null});
    saved=cloneObj(state);
  });
  function elem(tag,cls,label=''){
    const el=document.createElement(tag);el.className=cls;el.textContent=label;return el;
  }
  function button(cls,label,fn){const b=elem('button',cls,label);b.type='button';b.onclick=fn;return b}
  function link(label,url){const a=elem('a','reviewLink',label);a.href=url;return a}
  const presetButtons={},modeButtons={},controls={},wells={};
  let color,hex,description;
  function hideSeedGuard(){
    pendingSeed='';
    if(seedGuardEl)seedGuardEl.hidden=true;
  }
  function syncPanel(){
    const {cfg,mode,activeCustomId}=state;
    const activeCustom=activeCustomId?getCustomThemes().find(x=>x.id===activeCustomId):null;
    const custom=cfg.light||cfg.dark||Object.keys(ranges).concat('seed').some(k=>cfg[k]!==presets[cfg.id][k]);
    description.textContent=(activeCustom?`自定义「${activeCustom.name}」`:(cfg.name+(custom?' · 自定义':'')))+(dark?' / 深色':' / 浅色');
    for(const [id,btn] of Object.entries(presetButtons)){
      btn.setAttribute('aria-pressed',!activeCustom&&cfg.id===id);
      const colors=groups(state.library[id]||presets[id],dark);
      for(const el of btn.querySelectorAll('[data-stripe]'))el.style.background=colors[el.dataset.stripe];
    }
    const colors=groups(cfg,dark);
    for(const [k,el] of Object.entries(wells)){
      el.value=colors[k];
      el.title=roleNames[k]+' '+colors[k].toUpperCase();
    }
    for(const [id,btn] of Object.entries(modeButtons))btn.setAttribute('aria-pressed',mode===id);
    if(preview)preview.querySelector('.swap').textContent=dark?'看浅色':'看深色';
    color.value=cfg.seed;
    if(document.activeElement!==hex)hex.value=cfg.seed.toUpperCase();
    for(const [k,[input,value]] of Object.entries(controls)){
      input.value=k==='opacity'?100-cfg[k]:cfg[k];
      value.textContent=input.value+ranges[k][3];
      input.style.setProperty('--level',100*(input.value-input.min)/(input.max-input.min)+'%');
      input.setAttribute('aria-valuetext',value.textContent);
    }
  }
  function hasManualOverrides(cfg=state.cfg){
    return Boolean((cfg?.light && Object.keys(cfg.light).length) || (cfg?.dark && Object.keys(cfg.dark).length));
  }
  function applySeed(cfg,seed,keepManual=false){
    if(!isColor(seed))return cloneObj(cfg);
    const next=cloneObj(cfg);
    next.seed=seed.toLowerCase();
    if(!keepManual){delete next.dark;delete next.light;}
    return next;
  }
  function changeSeed(seed){
    if(!isColor(seed))return;
    const nextHex=seed.toLowerCase();
    if(hasManualOverrides(state.cfg)){
      pendingSeed=nextHex;
      if(seedGuardEl){seedGuardEl.hidden=false;return;}
    }
    hideSeedGuard();
    set(applySeed(state.cfg,nextHex,false));
  }
  // Keep the actual page scrollable while inspecting a draft. No duplicate
  // rendering or writes to the user's saved palette until they choose Save.
  function inspect(){
    const scroll=panel.querySelector('.designBody').scrollTop;
    const page=[document.querySelector('#bar'),document.querySelector('main')];
    panel.close();
    document.body.classList.add('inspecting');
    for(const el of page)el.inert=true;
    preview=elem('div','previewBar glass');
    preview.setAttribute('role','group');
    preview.setAttribute('aria-label','预览首页配色');
    function finish(save){
      document.removeEventListener('keydown',escape);
      preview.remove();preview=null;
      for(const el of page)el.inert=false;
      document.body.classList.remove('inspecting');
      if(save){persist();document.querySelector('#appearance').focus({preventScroll:true})}
      else {open();panel.querySelector('.designBody').scrollTop=scroll}
    }
    const escape=e=>{if(e.key==='Escape')finish(false)};
    document.addEventListener('keydown',escape);
    const edit=button('','继续编辑',()=>finish(false));
    preview.append(edit,button('swap',dark?'看浅色':'看深色',()=>set(state.cfg,dark?'light':'dark')),
      button('primary','保存主题',()=>finish(true)));
    document.body.append(preview);
    edit.focus({preventScroll:true});
  }
  function buildPanel(container,standalone){
    panel=container;panel.classList.add('studioPanel');
    const head=elem('div','designHead'),titles=elem('div','');
    const title=elem('h2','','主题与材质');title.id='designTitle';
    description=elem('small','');titles.append(title,description);
    head.append(titles);
    if(standalone)head.append(link('返回今日','index.html'));
    else head.append(button('inspect','预览首页',inspect),button('cancel','取消',cancel));
    const body=elem('div','designBody');
    const tabs=elem('div','designTabs');
    for(const [id,label] of Object.entries(modes)){
      const btn=button('',label,()=>set(state.cfg,id));
      btn.dataset.mode=id;modeButtons[id]=btn;tabs.append(btn);
    }
    const swatches=elem('div','swatches');
    for(const [id,cfg] of Object.entries(presets)){
      const btn=button('swatch',cfg.name,()=>{hideSeedGuard();set(cloneObj(state.library[id]||preset(id)),state.mode,{customId:null});});
      btn.dataset.style=id;
      const dot=elem('i','stripes');
      for(const name of Object.keys(roleNames)){
        const stripe=elem('b','');stripe.dataset.stripe=name;dot.append(stripe);
      }
      btn.prepend(dot);btn.title=id[0].toUpperCase()+id.slice(1);presetButtons[id]=btn;swatches.append(btn);
    }
    body.append(tabs,swatches);
    const seed=elem('div','seedRow');
    color=elem('input','picker');color.type='color';color.setAttribute('aria-label','选择主色');
    color.oninput=()=>changeSeed(color.value);
    hex=elem('input','hex');hex.setAttribute('aria-label','主色十六进制值');hex.maxLength=7;hex.spellcheck=false;
    hex.oninput=()=>{const val=hex.value.trim();if(/^#[0-9a-f]{6}$/i.test(val.startsWith('#')?val:'#'+val))changeSeed(val.startsWith('#')?val:'#'+val)};
    hex.onblur=()=>{hex.value=state.cfg.seed.toUpperCase()};
    const timed=button('tonal','按时段取色',()=>{
      changeSeed(['#2b74a1','#5e2ba1','#2ba153','#a1622b','#a12b66'][Math.floor(new Date().getHours()/5)]);
    });
    seed.append('自动配色',color,hex,timed);body.append(seed);

    // 共享手工 6 色保护栏：检测到存在手工微调时不再静默清除 light/dark
    seedGuardEl=elem('div','seedGuard');
    seedGuardEl.id='designerSeedGuard';
    seedGuardEl.hidden=true;
    const gMsg=elem('p','','当前存在手工微调的 6 色配置。直接按主色生成会重建明暗两套色板，请选择处理方式：');
    const gBtns=elem('div','seedGuardBtns');
    const keepBtn=button('','仅改主色，保留手工 6 色',()=>{
      if(!isColor(pendingSeed)){hideSeedGuard();return;}
      const next=applySeed(state.cfg,pendingSeed,true);
      const kind=dark?'dark':'light';
      next[kind]={...(next[kind]||{}),seed:pendingSeed};
      hideSeedGuard();
      set(next);
    });
    keepBtn.id='designerSeedKeepBtn';
    const regenBtn=button('primary','重算完整色板',()=>{
      if(!isColor(pendingSeed)){hideSeedGuard();return;}
      const target=pendingSeed;
      hideSeedGuard();
      set(applySeed(state.cfg,target,false));
    });
    regenBtn.id='designerSeedRegenBtn';
    const cancelGuardBtn=button('','取消',()=>{
      hideSeedGuard();
      syncPanel();
    });
    cancelGuardBtn.id='designerSeedCancelBtn';
    gBtns.append(keepBtn,regenBtn,cancelGuardBtn);
    seedGuardEl.append(gMsg,gBtns);
    body.append(seedGuardEl);

    const row=elem('div','wells');
    for(const [key,label] of Object.entries(roleNames)){
      const field=elem('label','');
      const picker=elem('input','picker');
      picker.type='color';picker.dataset.role=key;
      picker.oninput=()=>{
        const kind=dark?'dark':'light';
        set({...state.cfg,[kind]:{...state.cfg[kind],[key]:picker.value}});
      };
      wells[key]=picker;field.append(picker,label);row.append(field);
    }
    body.append(row,elem('p','hint','点色块单独调整当前模式。若已有手工微调，修改主色前会先确认是否保留色板。'));
    for(const [k,[label,min,max]] of Object.entries(ranges)){
      const line=elem('label','slider',label);
      const el=elem('input','');el.type='range';el.min=min;el.max=max;el.id=k;
      const value=elem('output','');value.htmlFor=k;
      el.oninput=()=>set({...state.cfg,[k]:k==='opacity'?100-Number(el.value):Number(el.value)});
      line.append(el,value);body.append(line);controls[k]=[el,value];
    }
    const originals=elem('details','classic');
    originals.append(elem('summary','','经典主色'));
    const dots=elem('div','classicDots');
    for(const [name,val] of Object.values(legacy)){
      const dot=button('','',()=>changeSeed(val));dot.style.background=val;
      dot.title=name;dot.setAttribute('aria-label',name);dots.append(dot);
    }
    originals.append(dots);body.append(originals);
    const footer=elem('div','designFoot');
    footer.append(button('reset','恢复预设默认值',()=>{
      hideSeedGuard();
      set(preset(state.cfg.id),state.mode,{customId:null});
    }));
    const save=button('primary','保存主题',()=>{
      hideSeedGuard();
      persist();
      if(!standalone)panel.close();
      else {
        if(location.search)history.replaceState(null,'',location.pathname);
        save.textContent='已保存';setTimeout(()=>save.textContent='保存主题',1600);
      }
    });
    footer.append(save);
    if(!standalone){
      const review=link('查看六个模块的配色  ↗','review.html');
      review.onclick=()=>{
        const {light,dark:night,...settings}=state.cfg;
        const params=new URLSearchParams({...settings,mode:state.mode});
        for(const [mode,values] of Object.entries({light,dark:night})){
          for(const [k,val] of Object.entries(values||{}))params.set(mode+'-'+k,val);
        }
        review.href='review.html?'+params;
      };
      if(parent===window)body.append(review);
      panel.oncancel=e=>{e.preventDefault();cancel()};
      panel.onclose=()=>{if(!panel.open)document.body.classList.remove('locked')};
      panel.onclick=e=>{
        const r=panel.getBoundingClientRect();
        if(e.target===panel&&(e.clientY<r.top||e.clientY>r.bottom||e.clientX<r.left||e.clientX>r.right))cancel();
      };
    }
    panel.append(head,body,footer);
    syncPanel();
  }
  function cancel(){hideSeedGuard();state=cloneObj(saved);apply();panel.close()}
  function saveCustomTheme(item){
    const list=getCustomThemes();
    const cleanedCfg=clean(item.cfg);
    const cleaned={
      id:String(item.id||('ct-'+Date.now()+'-'+Math.random().toString(36).slice(2,5))),
      name:String(item.name||'未命名主题').trim().slice(0,32),
      basePresetId:cleanedCfg.id,
      cfg:cleanedCfg,
      mode:Object.hasOwn(modes,item.mode)?item.mode:state.mode,
      updatedAt:Date.now(),
    };
    const idx=list.findIndex(x=>x.id===cleaned.id);
    if(idx>=0)list[idx]=cleaned;else list.unshift(cleaned);
    writeCustomThemes(list);
    return cloneObj(cleaned);
  }
  function renameCustomTheme(id,newName){
    const trimmed=String(newName||'').trim().slice(0,32);
    if(!trimmed)return null;
    const list=getCustomThemes();
    const idx=list.findIndex(x=>x.id===id);
    if(idx<0)return null;
    list[idx]={...list[idx],name:trimmed,updatedAt:Date.now()};
    writeCustomThemes(list);
    if(state.activeCustomId===id)apply();
    return cloneObj(list[idx]);
  }
  function duplicateCustomTheme(id,newName){
    const src=getCustomThemes().find(x=>x.id===id);
    if(!src)return null;
    return saveCustomTheme({
      id:'ct-'+Date.now()+'-'+Math.random().toString(36).slice(2,5),
      name:newName||`${src.name} 副本`,
      cfg:cloneObj(src.cfg),
      mode:src.mode,
    });
  }
  function applyPreset(id,mode=state.mode,opts={}){
    const validId=Object.hasOwn(presets,id)?id:'sage';
    const validMode=Object.hasOwn(modes,mode)?mode:state.mode;
    const nextCfg=cloneObj(state.library[validId]||preset(validId));
    set(nextCfg,validMode,{customId:null});
    if(!opts.previewOnly)persist();
    return cloneObj(nextCfg);
  }
  function applyCustomTheme(id,opts={}){
    const found=getCustomThemes().find(x=>x.id===id);
    if(!found)return null;
    const validMode=Object.hasOwn(modes,found.mode)?found.mode:state.mode;
    const nextCfg=clean(found.cfg);
    set(nextCfg,validMode,{customId:found.id});
    if(!opts.previewOnly)persist();
    return cloneObj(found);
  }
  function deleteCustomTheme(id){
    const list=getCustomThemes();
    const victim=list.find(x=>x.id===id);
    const next=list.filter(x=>x.id!==id);
    writeCustomThemes(next);
    if(state.activeCustomId===id){
      const fallbackId=victim?.basePresetId||state.cfg.id||'sage';
      const fallbackCfg=cloneObj(state.library[fallbackId]||preset(fallbackId));
      set(fallbackCfg,state.mode,{customId:null});
      if(saved.activeCustomId===id)persist();
    }
    return next;
  }
  function previewState(cfg,mode=state.mode,opts={}){
    const validMode=Object.hasOwn(modes,mode)?mode:state.mode;
    set(clean(cfg),validMode,opts);
  }
  function cancelPreview(){
    hideSeedGuard();
    state=cloneObj(saved);
    apply();
  }
  function commitState(cfg=state.cfg,mode=state.mode,opts={}){
    const validMode=Object.hasOwn(modes,mode)?mode:state.mode;
    set(clean(cfg),validMode,opts);
    persist();
  }
  function resetPreset(id=state.cfg.id,shouldPersist=false){
    const validId=Object.hasOwn(presets,id)?id:'sage';
    const next=preset(validId);
    set(next,state.mode,{customId:null});
    if(shouldPersist)persist();
    return next;
  }
  function getState(){return {...cloneObj(state),dark,activeTheme:getActiveThemeInfo()}}
  function getSavedState(){return cloneObj(state.activeCustomId!==saved.activeCustomId?saved:saved)}
  function open(){
    if(!panel)buildPanel(document.querySelector('#designer'),false);
    hideSeedGuard();
    document.body.classList.add('locked');
    panel.showModal();
    panel.querySelector('.designBody').scrollTop=0;
  }
  function initReview(container){
    const args=new URLSearchParams(location.search);
    if(args.has('id')){
      const raw=Object.fromEntries(args);
      for(const k of Object.keys(ranges))raw[k]=Number(raw[k]);
      set(clean(raw),Object.hasOwn(modes,raw.mode)?raw.mode:'auto',{customId:null});
    }
    buildPanel(container,true);
    const views=[...document.querySelectorAll('iframe')];
    addEventListener('message',e=>{
      if(e.source!==views[0].contentWindow||e.data?.type!=='rehab-request'||!Object.hasOwn(modes,e.data.mode))return;
      set(clean(e.data.cfg),e.data.mode,{customId:null});
      persist();
    });
    for(const el of views){el.onload=()=>send(el);send(el)}
    addEventListener('rehab:palette',()=>views.forEach(send));
  }
  window.TideStyle={
    toggle,open,initReview,send,
    getState,getSavedState,getActiveThemeInfo,
    preview:previewState,cancelPreview,commit:commitState,resetPreset,applyPreset,
    hasManualOverrides,applySeed,clean,preset,roleNames,modes,ranges,
    getCustomThemes,saveCustomTheme,applyCustomTheme,renameCustomTheme,duplicateCustomTheme,deleteCustomTheme,
  };
  apply();
})();
