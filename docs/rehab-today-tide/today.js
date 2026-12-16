(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const paths = {
    palette:'M20.7 9C18.8 2 10 1 5 5.7 0 10.5 2.8 20.9 10.9 21.4c2.7.2 3.9-1.4 2.8-3.2-1.4-2.4-.2-4.1 2.2-4.1h2.2Q22 14 20.7 9ZM7.6 9h.1m3.7-2.3h.1m4.4 1.9h.1M7 14h.1',
    home:'M3 10 10.4 3.7Q12 2.5 13.6 3.7L21 10v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z M9 16h6',
    dumbbell:'m6 18 12-12M3 14l7 7M14 3l7 7M2 17l5 5M17 2l5 5M5 12l7 7M12 5l7 7',
    bars:'M4 20V10M12 20V4M20 20v-7',
    spark:'M10 3c.9 6.2 2.3 7.6 8 9-5.7 1.4-7.1 2.8-8 9-1-6.2-2.4-7.6-8-9 5.6-1.4 7-2.8 8-9ZM19 2v5m-2.5-2.5h5M19 17v4m-2-2h4',
    user:'M16.2 7a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0ZM4 21a8 7 0 0 1 16 0Z',
    moon:'M21 14A9.2 9.2 0 0 1 10 3a9.2 9.2 0 1 0 11 11Z',
    sun:'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19',
    cloud:'M7 18H6a4.6 4.6 0 0 1-.7-9.2A7 7 0 0 1 19 10a4.3 4.3 0 0 1-1 8h-1m-8-5 2.2 2.2 4-4.3',
    clock:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 6.5V12l3.7 2.4',
    smile:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9.6v.5m6-.5v.5m-6.5 4a4 4 0 0 0 7 0',
    meal:'M4 3v5c0 4 7 4 7 0V3M7.5 3v18M19.5 21V3Q15 5 15 14h4.5',
    scale:'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM7 8q5-3 10 0l-2 4q-3-1.5-6 0ZM12 11l1-2',
    run:'M17 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 17 4ZM5 11l2-3 5-1 4 4h4m-8-4-2 6 5 2 1.5 6M3 18h4l2-3',
    calendar:'M7 2v4m10-4v4M3 10h18M6 4h12q3 0 3 3v11q0 3-3 3H6q-3 0-3-3V7q0-3 3-3Zm1 11h3',
    down:'M5 9l7 7 7-7', right:'m9 5 7 7-7 7', left:'m15 5-7 7 7 7', arrow:'M5 19 19 5M6 5h13v13',
    play:'M6 5q0-3 2.6-1.6l11 7q2.4 1.6 0 3.2l-11 7Q6 22 6 19Z', check:'m4.5 12 5 5 10-10', plus:'M12 3v18M3 12h18', close:'M5 5l14 14M5 19 19 5',
    bridge:'M7 14a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 14ZM4 18h16M6 17h3l6-9 4 9M9 17h4',
    leg:'M7 15a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 15ZM4 19h17M8 17h5l5-12M13 17l7-4',
    squat:'M13 5a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 5ZM11 9l-3 5 7 1-1 6m-3-12h8M4 5v14',
    stretch:'M13 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 4ZM11 8l-1 6-5 6m5-6 6 1 2 5M5 12l6-4 4 3 4-4',
  };
  const svgNS='http://www.w3.org/2000/svg';
  function icon(key,cls='') {
    const el=node('i',cls);
    el.dataset.icon=key;
    paint(el);
    return el;
  }
  function paint(el) {
    const key=el.dataset.icon;
    const svg=document.createElementNS(svgNS,'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svgNS,'path');
    Object.entries({fill:key==='play'?'currentColor':'none',stroke:'currentColor','stroke-width':key==='bars'?2.6:1.75,'stroke-linejoin':'round','stroke-linecap':'round',d:paths[key]}).forEach(([a,v])=>path.setAttribute(a,v));
    svg.append(path);
    el.replaceChildren(svg);
  }
  function node(tag,cls='',text='') {
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    el.textContent=text;
    return el;
  }
  function button(label,cls,click) {
    const el=node('button',cls,label);
    el.type='button';
    el.onclick=click;
    return el;
  }
  document.querySelectorAll('[data-icon]').forEach(paint);
  const date=new Date();
  const day=d=>`${d.getMonth()+1}月${d.getDate()}日 周${'日一二三四五六'[d.getDay()]}`;
  $('#date').textContent=day(date);
  $('#greeting').textContent=(date.getHours()<12?'早上好':date.getHours()<18?'下午好':'晚上好')+'，林夏';
  const task=(name,dose,min,symbol,color,done=false)=>({name,dose,min,symbol,color,done});
  const plans=[
    {name:'膝关节稳定训练',items:[
      task('仰卧直腿抬高','3 组 × 12 次',6,'leg','teal'),
      task('臀桥','3 组 × 10 次',5,'bridge','blue'),
      task('靠墙静蹲','3 组 × 40 秒',4,'squat','blue'),
      task('站姿提踵','2 组 × 12 次',3,'stretch','teal'),
      task('关节热身','2 组 × 60 秒',3,'run','teal',true),
      task('股四头肌等长收缩','2 组 × 10 次',4,'leg','blue',true)
    ]},
    {name:'低冲击有氧',items:[task('户外步行','持续计时',20,'run','cardio'),task('室内单车','持续计时',10,'run','cardio')]}
  ];
  let plan=plans[0], running=null, mood=0, pain=1, area='右膝';
  // Local profile fixture. A daily calorie budget alone doesn't imply a fat-loss goal.
  const profile={fatLossGoal:new URLSearchParams(location.search).get('goal')!=='none',dailyKcal:2000};
  const overviewTabs=[...document.querySelectorAll('[data-overview]')];
  let recovery;
  function selectOverview(tab){
    recovery=tab.dataset.overview==='recovery';
    for(const item of overviewTabs)item.setAttribute('aria-pressed',item===tab);
  }
  function prioritizeGoal(){
    const first=overviewTabs.find(tab=>tab.dataset.overview===(profile.fatLossGoal?'status':'recovery'));
    $('.segment').prepend(first);
    selectOverview(first);
  }
  const moods=['状态轻松','略有疲劳','有新不适'];
  const logs=[['12:30','午餐','820 kcal','diet'],['09:20','股四头肌等长收缩','4 分钟','training'],['09:15','关节热身','3 分钟','training'],['08:30','早餐','620 kcal','diet'],['07:30','体重','69.9 kg','weight']];
  let weight=69.9, kcal=1440, protein=108;
  const allItems=()=>plans.flatMap(p=>p.items);
  const doneCount=list=>list.filter(t=>t.done).length;
  const remaining=p=>p.items.filter(t=>!t.done).reduce((sum,t)=>sum+t.min,0);
  const next=()=>running||plan.items.find(t=>!t.done);
  function taskRow(t) {
    const row=button('',`row ${t.done?'done':t===next()?'first':''}`,()=>showTask(t));
    const body=node('span');
    body.append(node('strong','',t.name),node('small','',t.dose));
    row.append(icon(t.symbol,'emblem '+t.color),body,node('span','trail',t.done?'已完成':t===running?'进行中':t.min+' 分钟'),icon(t.done?'check':'play','end'));
    return row;
  }
  function renderPlan(){
    $('#headline').textContent=plan.name;
    $('#duration').textContent=remaining(plan)?`剩余 ${remaining(plan)} 分钟`:'计划已完成';
    $('#progress').textContent=`已完成 ${doneCount(plan.items)} / ${plan.items.length} 项`;
    $('#progress').style.setProperty('--pct',doneCount(plan.items)/plan.items.length*100+'%');
    $('#start').replaceChildren(icon(next()?'play':'check'),running?'继续训练':next()?'开始训练':'查看训练');
    $('#all').replaceChildren(`查看全部 ${plan.items.length} 项`,icon('right'));
    const sorted=[...plan.items].sort((a,b)=>Number(b===running)-Number(a===running)||Number(a.done)-Number(b.done));
    $('#tasks').replaceChildren(...sorted.slice(0,3).map(taskRow));
  }
  function ring(value,ratio){
    const label=node('span','ring',value);
    if(String(value).length>3)label.classList.add('long');
    const svg=document.createElementNS(svgNS,'svg');
    svg.setAttribute('viewBox','0 0 80 80');
    for(const foreground of [false,true]){
      const c=document.createElementNS(svgNS,'circle');
      Object.entries({cx:40,cy:40,r:36,fill:'none',stroke:foreground?'currentColor':'var(--line)','stroke-width':6,'stroke-linecap':'round',pathLength:100,'stroke-dasharray':foreground?`${Math.min(100,ratio)} 100`:'none'}).forEach(([k,v])=>c.setAttribute(k,v));
      svg.append(c);
    }
    label.append(svg);
    return label;
  }
  function overview(){
    const list=allItems(), done=doneCount(list);
    const total=done+' / '+list.length;
    const top=button('','metric',()=>recovery?showMood():route('records/diet'));
    const body=node('span');
    const heading=recovery?(mood===2?'已记录新不适':mood===1?'略有疲劳':'恢复状态良好'):`${kcal} kcal`;
    const percent=kcal/profile.dailyKcal*100;
    body.append(node('strong','',heading),node('small','secondary',recovery?'恢复指数 · 满分 100':`目标 ${profile.dailyKcal.toLocaleString('zh-CN')} kcal`));
    top.append(recovery?ring(86,86):ring(Math.round(percent)+'%',percent),body,icon('right','trail'));
    const stats=node('div','metrics');
    const values=recovery?[
      ['连续训练','6 天',()=>route('records/calendar')],['疼痛反馈',pain+' / 10',()=>showMood(true)]
    ]:[['体重',weight.toFixed(1)+' kg',()=>route('records/weight')],['蛋白质',protein+' g',()=>route('records/diet')]];
    for(const [label,val,click] of [...values,['全部计划',total,()=>choosePlan()]]){
      const item=button(label,'',click);
      item.append(node('strong','',val));
      stats.append(item);
    }
    $('#overview').replaceChildren(top,stats);
    const rates=[60,100,75,55,100,85,Math.round(done/list.length*100)];
    $('#chart').setAttribute('aria-label','近七天训练完成率：'+rates.join('%、')+'%。查看训练日历');
    $('#chart').replaceChildren(...rates.map((rate,i)=>{
      const col=node('span');
      const bar=node('i'),fill=node('b');
      const label=i===6?'今':'日一二三四五六'[(date.getDay()+i+1)%7];
      fill.style.height=rate+'%';
      bar.append(fill);
      col.append(node('small','',`${rate}%`),bar,label);
      col.title=`${label} · ${Math.round(rate)}%`;
      return col;
    }));
  }
  function render(){
    renderPlan();overview();
    $('#timeline').replaceChildren(...logs.slice(0,5).map(([time,label,value,type])=>{
      const row=button('','line',()=>route('records/'+type));
      row.append(node('time','',time),node('strong','',label),node('span','trail',value));
      return row;
    }));
    $('#insight').textContent=`今天已摄入 ${kcal} kcal、蛋白质 ${protein} g。${remaining(plan)?plan.name+'还剩 '+remaining(plan)+' 分钟。':plan.name+'已完成。'}`;
    showFeeling();
  }
  function showFeeling(){
    $('#feeling').textContent=moods[mood];
    const el=$('.mood');
    el.classList.toggle('caution',mood!==0);
    el.firstElementChild.replaceWith(icon(['smile','moon','plus'][mood]));
  }
  function modeIcon(){
    const dark=document.documentElement.dataset.theme==='dark';
    $('#theme').replaceChildren(icon(dark?'sun':'moon'));
    $('#theme').setAttribute('aria-label',dark?'切换浅色主题':'切换深色主题');
  }
  modeIcon();
  addEventListener('rehab:palette',modeIcon);
  $('#theme').onclick=()=>window.TideStyle.toggle();
  $('#appearance').onclick=()=>window.TideStyle.open();
  const dialog=$('dialog'), sheet=$('#sheet');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const animate=(el,frames,ms=350)=>{
    if(reduced.matches)return;
    return el.animate(frames,{duration:ms,easing:'cubic-bezier(.2,.78,.2,1)'});
  };
  let toastTimer, stack=[], dismissing=false, restore;
  function notify(text){
    clearTimeout(toastTimer);
    $('#toast').textContent=text;
    $('#toast').classList.add('visible');
    toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),2100);
  }
  function present(title,...items){
    if(dismissing)return;
    hideNav();
    if(dialog.open) stack.push({title:$('#sheetTitle').textContent,children:[...sheet.children],pos:sheet.scrollTop,focus:document.activeElement});
    else restore=document.activeElement;
    $('#sheetTitle').textContent=title;
    $('#back').hidden=!stack.length;
    sheet.replaceChildren(...items);
    sheet.scrollTop=0;
    if(!dialog.open){
      dialog.showModal();
      document.body.classList.add('locked');
      animate(dialog,[{transform:'translateY(42%)',opacity:0},{transform:'none',opacity:1}],390);
    }else animate(sheet,[{transform:'translateX(16px)',opacity:.3},{transform:'none',opacity:1}]);
    $('#close').focus({preventScroll:true});
  }
  function back(){
    if(!stack.length)return dismiss();
    const last=stack.pop();
    $('#sheetTitle').textContent=last.title;
    sheet.replaceChildren(...last.children);
    sheet.scrollTop=last.pos;
    $('#back').hidden=!stack.length;
    last.focus.focus({preventScroll:true});
    animate(sheet,[{transform:'translateX(-15px)',opacity:.4},{transform:'none',opacity:1}]);
  }
  async function dismiss(msg){
    if(dismissing||!dialog.open)return;
    dismissing=true;
    dialog.classList.add('leaving');
    const motion=animate(dialog,[{transform:getComputedStyle(dialog).transform,opacity:1},{transform:'translateY(28%)',opacity:0}],190);
    if(motion)await motion.finished.catch(()=>{});
    dialog.close();dialog.classList.remove('leaving');dialog.style.transform='';
    document.body.classList.remove('locked');
    stack=[];dismissing=false;
    if(restore?.isConnected)restore.focus({preventScroll:true});
    else $('#start').focus({preventScroll:true});
    if(msg) notify(msg);
  }
  $('#close').onclick=()=>dismiss();
  $('#back').onclick=back;
  dialog.oncancel=e=>{e.preventDefault();back()};
  dialog.onclick=e=>{
    if(e.target===dialog){
      const r=dialog.getBoundingClientRect();
      if(e.clientY<r.top||e.clientY>r.bottom||e.clientX<r.left||e.clientX>r.right)dismiss();
    }
  };
  const handle=$('#handle');
  handle.onpointerdown=e=>{
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove=m=>{dialog.style.transform=`translateY(${Math.max(0,m.clientY-e.clientY)}px)`};
    handle.onlostpointercapture=end=>{
      handle.onpointermove=null;
      if(end.clientY-e.clientY>72)return dismiss();
      animate(dialog,[{transform:dialog.style.transform},{transform:'none'}]);
      dialog.style.transform='';
    };
  };
  const note=text=>node('p','note',text);
  const action=(label,click)=>button(label,'primary submit',click);
  function option(key,title,subtitle,click,selected=false){
    const row=button('','option',click);
    const body=node('span');
    body.append(node('strong','',title));
    if(subtitle)body.append(node('small','secondary',subtitle));
    row.append(icon(key),body,icon(selected?'check':'right','trail'));
    if(selected)row.classList.add('chosen');
    return row;
  }
  function choosePlan(){
    present('切换今日计划',...plans.map(p=>option('dumbbell',p.name,`已完成 ${doneCount(p.items)} / ${p.items.length} 项 · 剩余 ${remaining(p)} 分钟`,()=>{
      if(running&&p!==plan){showTask(running);return;}
      plan=p;render();dismiss();
      animate($('.project'),[{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}],480);
    },p===plan)),option('calendar','进入 Plan Studio 工作台','查看周计划、多目标时间去重与调整审阅',()=>{location.href='plan-studio.html?from=today&view=week';}),option('calendar','近期计划','',week),option('plus','手动创建计划','',createPlan),option('spark','AI 安排今日计划','',adjust));
  }
  function showAll(){
    present(plan.name,note(`已完成 ${doneCount(plan.items)} / ${plan.items.length} 项 · 剩余 ${remaining(plan)} 分钟`),...plan.items.map(taskRow),option('calendar','管理计划','切换计划、手动创建或 AI 安排',choosePlan));
  }
  function week(){
    const days=[];
    for(let offset=-3;offset<=7;offset++){
      const d=new Date(date);
      d.setDate(d.getDate()+offset);
      const line=node('div','pair week');
      if(!offset){days.push(option('calendar','今天 · '+day(d),plans.map(p=>p.name).join('、'),choosePlan,true));continue;}
      line.append(node('span','',day(d)),node('span','secondary',offset<0?'已结束':offset%2?'低冲击有氧':'休息日'));
      days.push(line);
    }
    const weekly=button('','option',()=>{
      location.href='plan-studio.html?from=today&view=week';
    });
    weekly.append(icon('calendar'),'进入 Plan Studio · 完整周计划工作台',icon('right','trail'));
    present('近期计划',weekly,option('plus','手动创建计划','',createPlan),...days);
  }
  function addLog(label,value,type){
    logs.unshift([new Date().toTimeString().slice(0,5),label,value,type]);
    render();
  }
  function showTask(t){
    if(!t)return showAll();
    if(running&&running!==t&&!t.done)return present('训练进行中',note('已有一项训练正在进行，请先结束当前动作。'),action('继续 · '+running.name,()=>showTask(running)));
    const sub=node('div','feature');
    sub.append(icon(t.symbol,'emblem '+t.color),node('strong','',t.dose+' · '+t.min+' 分钟'));
    if(t.done)return present(t.name,sub,note('此动作已完成，已计入今日计划。'),action('完成',()=>dismiss()));
    if(t!==running){
      present(t.name,sub,note('本次演示仅更新今日进度。'),action('开始此项',()=>{
        running=t;renderPlan();dismiss('已开始 · '+t.name);
      }));
    }else{
      present('训练中 · '+t.name,sub,action('标记为已完成',()=>{
        t.done=true;running=null;
        addLog(t.name,t.min+' 分钟','training');
        dismiss(next()?'已完成 · 下一项 '+next().name:'本计划已全部完成');
      }),button('结束且不记录','more',()=>{running=null;renderPlan();dismiss('已结束训练')}));
    }
  }
  function showMood(feedback=false){
    if(feedback){
      const select=node('select');
      for(const s of ['右膝','左膝','髋部','踝部','腰背','肩颈','其他'])select.add(new Option(s,s,false,s===area));
      const range=node('input');
      range.type='range';range.min=0;range.max=10;range.value=pain;
      const info=node('span','','疼痛程度 · '+pain+' / 10');
      range.oninput=()=>info.textContent=`疼痛程度 · ${range.value} / 10`;
      present('记录不适',field('部位',select),field(info,range),action('保存反馈',()=>{
        area=select.value;pain=Number(range.value);mood=pain>0?2:0;
        addLog(area+' · 疼痛反馈',pain+' / 10','training');
        dismiss('已记录身体状态');
      }));
    } else present('今天感觉如何？',...moods.map((s,i)=>option(['smile','moon','plus'][i],s,i===2?'选择部位和疼痛程度':'',()=>{
      if(i===2)return showMood(true);
      mood=i;showFeeling();overview();dismiss('状态已更新');
    },i===mood)),note('身体感受单独记录，不改变已有训练计划。'));
  }
  function field(title,control){
    const label=node('label');
    label.append(title,control);
    return label;
  }
  function input(placeholder,max,step=1){
    const el=node('input');
    el.required=true;el.placeholder=placeholder;
    if(max){el.type='number';el.min=step;el.max=max;el.step=step;el.inputMode=step<1?'decimal':'numeric'}
    else {el.maxLength=32;el.pattern='.*\\S.*'}
    return el;
  }
  function form(title,contents,label,save){
    const el=node('form');
    el.append(...contents,node('button','primary submit',label));
    el.onsubmit=e=>{e.preventDefault();save()};
    present(title,el);
  }
  function createPlan(){
    const name=input('计划名称'),item=input('动作名称'),minutes=input('分钟',300);
    name.maxLength=10;item.maxLength=18;
    form('手动创建计划',[field('计划名称',name),field('首个动作',item),field('预计时长（分钟）',minutes)],'添加到今天',()=>{
      const p={name:name.value.trim(),items:[task(item.value.trim(),'持续计时',Number(minutes.value),'stretch','teal')]};
      plans.push(p);if(!running)plan=p;
      render();dismiss('已添加至今日计划');
    });
  }
  function log(kind){
    if(kind==='weight'){
      const val=input('例如 69.9',999,.1);
      form('记体重',[field('体重（kg）',val)],'保存记录',()=>{
        weight=Number(val.value);addLog('体重',weight.toFixed(1)+' kg','weight');dismiss('已记录体重');
      });return;
    }
    const food=kind==='diet';
    const name=input(food?'例如 晚餐':'例如 步行'),val=input(food?'千卡':'分钟',food?15000:1440),g=input('选填',1000);
    g.required=false;g.min=0;
    const fields=[field(food?'食物或餐次':'运动名称',name),field(food?'能量（kcal）':'时长（分钟）',val)];
    if(food)fields.push(field('蛋白质（g）',g));
    form(food?'记饮食':'记运动',fields,'保存记录',()=>{
      if(food){kcal+=Number(val.value);protein+=Number(g.value);}
      addLog(name.value.trim(),val.value+(food?' kcal':' 分钟'),food?'diet':'training');
      dismiss(food?'已记录饮食':'已记录运动');
    });
  }
  function adjust(){
    const list=plan.items.filter(t=>!t.done&&t!==running);
    const last=list.at(-1);
    if(!last||list.length<2)return present('AI 调整今日计划',note('可调整的动作不足两项。可以切换计划，或在教练中查看今日安排。'),action('切换计划',choosePlan),destination('ai-coach'));
    present('AI 调整今日计划',note('本地模拟 · 调整顺序，不改变动作和训练量。'),
      option('bars','预览调整','将「'+last.name+'」移至「'+list[0].name+'」之前',()=>{
        const order=plan.items.filter(t=>t!==last);
        order.splice(order.indexOf(list[0]),0,last);
        present('调整预览',note(`剩余 ${remaining(plan)} 分钟 · ${list.length} 项待开始`),...order.filter(t=>list.includes(t)).map((t,i)=>node('div','pair week',`${i+1} · ${t.name}`)),action('应用调整',()=>{
          plan.items=order;renderPlan();dismiss('训练顺序已更新');
        }));
      }),destination('ai-coach'));
  }
  function ask(){
    const insightText = $('#insight')?.textContent || '';
    present('问 AI',note('今日摘要 · 本地模拟'),node('p','excerpt',insightText),
      option('spark','进入 AI Coach 深入分析','携带今日 2026-12-14 上下文（不自动发送）',()=>{
        window.TideShell?.coachHandoff?.set({
          source: 'today',
          returnUrl: 'index.html',
          returnLabel: '返回今日',
          topic: '今日状态与训练安排',
          dateStart: '2026-12-14',
          dateEnd: '2026-12-14',
          contexts: { diet: true, training: true, weight: true, goal: true },
          summary: insightText,
          prompt: `结合今日（2026-12-14）的计划进度与洞察「${insightText.slice(0, 60)}」，帮我评估今天剩余安排和强度建议。`,
        });
        location.href = 'coach.html?from=today&date=2026-12-14';
      }),
      option('bars','调整今日计划',plan.name,adjust),destination('ai-coach'));
  }
  const quick=[['meal','记饮食','diet','food'],['scale','记体重','weight','blue'],['run','记运动','exercise','teal'],['spark','问 AI','ask','violet']];
  function showQuick(){
    present('快捷记录',...quick.map(([symbol,label,key,tone])=>{
      const row=option(symbol,label,'',actions[key]);
      row.classList.add('quickItem');
      row.style.setProperty('--action-color',`var(--${tone})`);
      return row;
    }));
  }
  const routes={workout:['训练','查看训练与动作库'],records:['记录','查看所有健康记录'],'ai-coach':['教练','与 AI 教练对话'],profile:['我的','个人资料和偏好设置'],'profile/sync':['同步设置','查看与管理数据同步'],'records/calendar':['训练日历','查看每日完成情况'],'records/weight':['体重记录','查看历史体重'],'records/diet':['饮食记录','查看饮食与营养'],'records/training':['运动记录','查看历史训练']};
  function destination(path){
    const link=node('a','option');
    link.target='_blank';link.rel='noopener';
    link.href='../../index.html#/'+(path==='ai-coach'?'ai/advice':path);
    link.append('在原应用打开'+routes[path][0],icon('arrow','trail'));
    return link;
  }
  function route(path){
    if(path==='records'){location.href='records.html';return;}
    if(path==='profile'){location.href='profile.html';return;}
    if(path==='profile/sync'){location.href='profile.html?section=sync';return;}
    if(path.startsWith('records/')){
      const sub=path.slice('records/'.length);
      const lens=['diet','weight','training','calendar','reports'].includes(sub)?sub:'overview';
      location.href=`records.html?lens=${lens}`;
      return;
    }
    present(routes[path][0],note(routes[path][1]+'。本页样例不会写入原应用。'),destination(path));
  }
  const nav=$('nav'), tabs=[...nav.querySelectorAll('button')];
  const pop=node('div','navCard glass');
  nav.after(pop);pop.hidden=true;
  function selectNav(index){
    tabs.forEach((tab,i)=>{
      if(i===index)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');
    });
    $('#navLens').style.transform=`translateX(${index*100}%)`;
  }
  function hideNav(){pop.hidden=true;selectNav(0)}
  function today(){hideNav();window.scrollTo({top:0,behavior:reduced.matches?'instant':'smooth'})}
  function goalSwitch(){
    const toggle=button('','option goalToggle',()=>{
      profile.fatLossGoal=!profile.fatLossGoal;
      const url=new URL(location.href);
      if(profile.fatLossGoal)url.searchParams.delete('goal');
      else url.searchParams.set('goal','none');
      history.replaceState(null,'',url);
      prioritizeGoal();
      overview();
      sync();
    });
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-label','减脂目标');
    const copy=node('span'),hint=node('small','secondary');
    copy.append(node('strong','','减脂目标'),hint);
    toggle.append(icon('scale'),copy,node('span','toggleTrack'));
    function sync(){
      toggle.setAttribute('aria-checked',profile.fatLossGoal);
      hint.textContent=profile.fatLossGoal?'首页优先显示今日状态':'首页优先显示今日恢复';
    }
    sync();
    return toggle;
  }
  const shortcuts={
    workout:['dumbbell','今日训练',showAll],records:['plus','快捷记录',()=>actions.quick()],
    'ai-coach':['spark','询问今日状态',ask],profile:['cloud','同步状态',()=>actions.sync()]
  };
  tabs.forEach((tab,index)=>tab.onclick=()=>{
    if(!index)return today();
    if(tab.dataset.nav==='workout'){location.href='workout.html';return;}
    if(tab.dataset.nav==='records'){location.href='records.html';return;}
    if(tab.dataset.nav==='ai-coach'){location.href='coach.html';return;}
    if(tab.dataset.nav==='profile'){location.href='profile.html';return;}
    if(tab.hasAttribute('aria-current'))return hideNav();
    const path=tab.dataset.nav;
    $('#toast').classList.remove('visible');
    const [symbol,label,fn]=shortcuts[path];
    selectNav(index);
    pop.replaceChildren(node('h2','',routes[path][0]),button('','navClose',hideNav),option(symbol,label,'',fn),destination(path));
    if(path==='profile')pop.lastChild.before(goalSwitch(),option('palette','主题与材质','',()=>{hideNav();window.TideStyle.open()}));
    pop.children[1].setAttribute('aria-label','返回今日');pop.children[1].append(icon('close'));
    pop.hidden=false;
    animate(pop,[{opacity:0,transform:'translateY(6px) scale(.96)'},{opacity:1,transform:'none'}]);
  });
  document.addEventListener('pointerdown',e=>{if(!pop.hidden&&!nav.contains(e.target)&&!pop.contains(e.target))hideNav()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!pop.hidden){hideNav();tabs[0].focus()}});
  const actions={today,week,switch:choosePlan,start:()=>showTask(next()),all:showAll,mood:()=>showMood(),ask,adjust,
    quick:showQuick,
    sync:()=>present('同步状态',note('本地演示 · 数据仅在当前页面有效，刷新后恢复样例。'),destination('profile/sync')),
    weight:()=>log('weight'),diet:()=>log('diet'),exercise:()=>log('exercise')};
  document.querySelectorAll('[data-action]').forEach(el=>el.onclick=actions[el.dataset.action]);
  document.querySelectorAll('[data-route]').forEach(el=>el.onclick=()=>route(el.dataset.route));
  overviewTabs.forEach(el=>el.onclick=()=>{
    if(el.getAttribute('aria-pressed')==='true')return;
    selectOverview(el);
    overview();
    animate($('#overview'),[{opacity:0,transform:`translateX(${el.previousElementSibling?12:-12}px)`},{opacity:1,transform:'none'}]);
  });
  prioritizeGoal();
  render();
})();
