(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const root = document.documentElement;

  // Training wFocus snapshot: 2 × 40 s per side. Only the work phases are sampled.
  function workout() {
    let segment = 0, seconds = 35, timer = null, deadline = 0;
    const toggle = $('#toggle');
    function clock() {
      $('#time').textContent = '00:' + String(seconds).padStart(2,'0');
      $('#arc').setAttribute('stroke-dashoffset', 100 - seconds * 2.5);
    }
    function render() {
      const finished = segment === 4;
      $('#step').textContent = `${Math.min(4,segment+1)} / 4 训练进度`;
      $('.rail i').style.width = Math.min(4,segment+1) * 25 + '%';
      $('#side').textContent = finished ? '本动作已结束' : `${segment%2?'右':'左'}侧 · 第 ${Math.floor(segment/2)+1} / 2 组`;
      $('#state').textContent = finished ? '训练结束' : timer ? '剩余时间' : seconds ? '已暂停' : '本侧完成';
      $('#prev').disabled = segment === 0 || finished;
      $('#advance').disabled = finished;
      toggle.disabled = finished || !seconds;
      toggle.setAttribute('aria-label',timer?'暂停':'继续');
      $('#toggle use').setAttribute('href',timer?'#pause':'#play');
      $('#end').hidden = finished;
      $('#complete').lastChild.textContent = finished ? '重新开始' : '完成本侧';
      clock();
    }
    function stop() {
      clearInterval(timer);
      timer = null;
    }
    function move(value) {
      stop();
      segment = value;
      seconds = segment === 4 ? 0 : 40;
      render();
    }
    toggle.onclick = () => {
      if (timer) stop();
      else {
        deadline = performance.now() + seconds * 1000;
        timer = setInterval(() => {
          seconds = Math.max(0, Math.ceil((deadline - performance.now())/1000));
          clock();
          if (!seconds) { stop(); render(); }
        }, 200);
      }
      render();
    };
    $('#prev').onclick = () => move(segment-1);
    $('#advance').onclick = $('#complete').onclick = () => move((segment+1)%5);
    $('#end').onclick = () => move(4);
    render();
  }

  function records() {
    const weights = [65.2,65.1,64.8,65,64.9,65.1,64.9,65,64.9,64.6,64.7,64.4,64.4,64.2];
    const buttons = [...document.querySelectorAll('.period button')];
    function svg(group, name, attrs, text) {
      const el = document.createElementNS('http://www.w3.org/2000/svg',name);
      for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
      el.textContent = text || '';
      $(group).append(el);
    }
    function draw(length) {
      const values = weights.slice(-length);
      const short = length === 7;
      const date = i => new Date(Date.UTC(2026,11,13-length+i)).toISOString().slice(5,10).replace('-','/');
      buttons.forEach((b,i) => b.setAttribute('aria-pressed',short === (i === 0)));
      $('#kg').textContent = values.at(-1).toFixed(1);
      $('#dates').textContent = date(0)+' – 12/12';
      $('#delta').textContent = '↓ '+(values[0]-values.at(-1)).toFixed(1)+' kg';
      $('#chart').setAttribute('aria-label',`近 ${length} 天体重（kg）`+values.join('、'));
      $('#points').replaceChildren();
      $('#grid').replaceChildren();
      for (let i = 0; i < 4; i++) {
        const y = 11 + i * 42;
        svg('#grid','text',{x:0,y:y+4},(65.5 - i * .5).toFixed(1));
        svg('#grid','line',{x1:36,x2:310,y1:y,y2:y});
      }
      const points = values.map((kg,i) => {
        const x = 48 + 252 * i/(length-1), y = 11 + (65.5 - kg)*84;
        if (short ? i%2 === 0 : [0,4,9,13].includes(i)) {
          svg('#grid','text',{x,y:164,'text-anchor':'middle'},date(i));
        }
        svg('#points','circle',{cx:x,cy:y,r:short?5.5:4});
        return `${x},${y}`;
      });
      const d = 'M'+points.join(' L');
      $('#curve').setAttribute('d',d);
      $('#area').setAttribute('d',d+' L300 137 H48 Z');
    }
    buttons.forEach((b,i) => b.onclick = () => draw(i ? 14 : 7));
    draw(7);
  }

  function coach() {
    const topics = [...document.querySelectorAll('.topics button')];
    const replies = [
      '近 7 天共训练 6 次，累计 109 分钟。最近一次是关节唤醒。',
      '近 7 天记录了 9,566 kcal、618 g 蛋白质。体重从 65.0 kg 变为 64.2 kg。',
      '复诊记录中，侧卧抬腿标为观察中，坐姿伸膝继续执行，单脚跳已停做。'
    ];
    topics.forEach((button,i) => {
      button.setAttribute('aria-pressed','false');
      button.onclick = () => {
        topics.forEach(b => b.setAttribute('aria-pressed',b === button));
        $('#answer strong').lastChild.textContent = button.textContent;
        $('#answer p').textContent = replies[i];
      };
    });
  }

  function studio() {
    const knee = ['rehab','康复','膝关节稳定训练','8 分钟'];
    const walk = ['cardio','有氧','轻快步行','15 分钟'];
    const upper = ['strength','力量','上肢力量','9 分 30 秒'];
    const schedule = [
      [['rehab','康复','关节唤醒','已完成'],knee,upper,walk],
      [],[knee],[[...upper.slice(0,3),'6 分钟']],[knee,[...walk.slice(0,3),'12 分钟']],[],[]
    ];
    function pick(i) {
      [...$('.days').children].forEach((b,k) => b.setAttribute('aria-pressed',i === k));
      $('#date').textContent = (i===0?'今天 · ':'')+`12月${12+i}日`;
      $('#count').textContent = schedule[i].length ? `${schedule[i].length} 项训练` : '休息日';
      $('#tasks').replaceChildren();
      for (const [role,type,name,time] of schedule[i]) {
        const row = document.createElement('li');
        const category = document.createElement('span');
        category.className = 'category '+role;
        category.textContent = type;
        const end = document.createElement('small');
        end.textContent = time;
        if (time==='已完成') end.className = 'active';
        row.append(category,name,end);
        $('#tasks').append(row);
      }
    }
    const minutesByDay = [40.5,0,8,6,20,0,0];
    const peak = Math.max(...minutesByDay);
    minutesByDay.forEach((minutes,i) => {
      const button = document.createElement('button');
      const track = document.createElement('span');
      const bar = document.createElement('i');
      bar.style.height = (minutes/peak*100)+'%';
      track.append(bar);
      button.append(minutes || '休',track,'今日一二三四五'[i]);
      button.setAttribute('aria-label',`12 月 ${12+i} 日 · ${minutes?minutes+' 分钟':'休息'}`);
      button.onclick = () => pick(i);
      $('.days').append(button);
    });
    pick(0);
  }

  const views = {hub:null, workout, records, 'ai-coach':coach, profile:null, studio};
  const key = new URLSearchParams(location.search).get('view');
  const view = Object.hasOwn(views,key) ? key : 'hub';
  if (view !== 'hub' && window.parent === window) {
    const back = document.createElement('a');
    back.className = 'hubBack';
    back.href = 'modules.html';
    back.textContent = '← 返回全模块入口';
    $('main').append(back);
  }
  $('main').append(document.getElementById(view).content.cloneNode(true));
  root.dataset.view = view;
  document.title = $('h1').textContent+' · Rehab';
  views[view]?.();
})();
