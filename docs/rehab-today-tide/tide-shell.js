/* Tide 多模块共享运行时：图标系统、主题开关联动、5 栏导航胶囊与弹出卡、抽屉栈、轻提示与全局保活条。
   交互语义与 today.js 保持一致，不写入任何生产存储。 */
(() => {
  'use strict';

  const svgNS = 'http://www.w3.org/2000/svg';
  const $ = (sel, root = document) => root.querySelector(sel);

  const paths = {
    palette: 'M20.7 9C18.8 2 10 1 5 5.7 0 10.5 2.8 20.9 10.9 21.4c2.7.2 3.9-1.4 2.8-3.2-1.4-2.4-.2-4.1 2.2-4.1h2.2Q22 14 20.7 9ZM7.6 9h.1m3.7-2.3h.1m4.4 1.9h.1M7 14h.1',
    home: 'M3 10 10.4 3.7Q12 2.5 13.6 3.7L21 10v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z M9 16h6',
    dumbbell: 'm6 18 12-12M3 14l7 7M14 3l7 7M2 17l5 5M17 2l5 5M5 12l7 7M12 5l7 7',
    bars: 'M4 20V10M12 20V4M20 20v-7',
    spark: 'M10 3c.9 6.2 2.3 7.6 8 9-5.7 1.4-7.1 2.8-8 9-1-6.2-2.4-7.6-8-9 5.6-1.4 7-2.8 8-9ZM19 2v5m-2.5-2.5h5M19 17v4m-2-2h4',
    user: 'M16.2 7a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0ZM4 21a8 7 0 0 1 16 0Z',
    moon: 'M21 14A9.2 9.2 0 0 1 10 3a9.2 9.2 0 1 0 11 11Z',
    sun: 'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19',
    cloud: 'M7 18H6a4.6 4.6 0 0 1-.7-9.2A7 7 0 0 1 19 10a4.3 4.3 0 0 1-1 8h-1m-8-5 2.2 2.2 4-4.3',
    clock: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 6.5V12l3.7 2.4',
    smile: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9.6v.5m6-.5v.5m-6.5 4a4 4 0 0 0 7 0',
    meal: 'M4 3v5c0 4 7 4 7 0V3M7.5 3v18M19.5 21V3Q15 5 15 14h4.5',
    scale: 'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM7 8q5-3 10 0l-2 4q-3-1.5-6 0ZM12 11l1-2',
    run: 'M17 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 17 4ZM5 11l2-3 5-1 4 4h4m-8-4-2 6 5 2 1.5 6M3 18h4l2-3',
    calendar: 'M7 2v4m10-4v4M3 10h18M6 4h12q3 0 3 3v11q0 3-3 3H6q-3 0-3-3V7q0-3 3-3Zm1 11h3',
    down: 'M5 9l7 7 7-7',
    up: 'M5 15l7-7 7 7',
    right: 'm9 5 7 7-7 7',
    left: 'm15 5-7 7 7 7',
    arrow: 'M5 19 19 5M6 5h13v13',
    play: 'M6 5q0-3 2.6-1.6l11 7q2.4 1.6 0 3.2l-11 7Q6 22 6 19Z',
    pause: 'M9 5v14M15 5v14',
    stop: 'M6.5 6.5h11v11h-11z',
    skip: 'M6 5v14M9.5 6.5 18 12l-8.5 5.5z',
    prev: 'M18 5v14M14.5 6.5 6 12l8.5 5.5z',
    check: 'm4.5 12 5 5 10-10',
    plus: 'M12 3v18M3 12h18',
    minus: 'M4 12h16',
    close: 'M5 5l14 14M5 19 19 5',
    bridge: 'M7 14a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 14ZM4 18h16M6 17h3l6-9 4 9M9 17h4',
    leg: 'M7 15a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 15ZM4 19h17M8 17h5l5-12M13 17l7-4',
    squat: 'M13 5a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 5ZM11 9l-3 5 7 1-1 6m-3-12h8M4 5v14',
    stretch: 'M13 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 4ZM11 8l-1 6-5 6m5-6 6 1 2 5M5 12l6-4 4 3 4-4',
    shield: 'M12 3 20 6v6c0 5-3.4 7.6-8 9-4.6-1.4-8-4-8-9V6Zm-3 9 2.2 2.2L15.5 10',
    search: 'M20 20l-3.6-3.6M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    volume: 'M4 10v4h3l4 3V7L7 10H4Zm11-1a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11',
    mute: 'M4 10v4h3l4 3V7L7 10H4Zm11 0 4 4m0-4-4 4',
    screen: 'M3 5h18v11H3zM6 4v2m12-2v2M9 20h6',
    pip: 'M3 6h18v12H3zM13 12h6v4h-6z',
    list: 'M4 6h16M4 12h16M4 18h11',
    history: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7.5V12l3 1.8',
    edit: 'M4 20h4L18 10l-4-4L4 16zM14 6l4 4',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
    download: 'M12 4v11m0 0 4-4m-4 4-4-4M5 19h14',
    bookmark: 'M7 3h10v18l-5-4-5 4z',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5M12 8v.1',
    alert: 'M12 3 22 20H2zM12 9v5M12 17v.1',
    note: 'M6 3h9l4 4v14H6zM9 12h6M9 16h4',
    book: 'M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM17 4h2v16h-2',
    library: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4',
    arrowUp: 'M12 19V5m0 0 6 6m-6-6-6 6',
    arrowDown: 'M12 5v14m0 0 6-6m-6 6-6-6',
    more: 'M6 12h.1M12 12h.1M18 12h.1',
    wave: 'M3 14c2.6 0 2.6-3.4 5.2-3.4S10.8 14 13.4 14s2.6-3.4 5.2-3.4S21.2 14 24 14',
    camera: 'M4 8.5Q4 7 5.5 7h2.7l1.4-2h4.8l1.4 2h2.7Q20 7 20 8.5v9Q20 19 18.5 19h-13Q4 19 4 17.5Z M12 16a3.2 3.2 0 1 1 0-6.4 3.2 3.2 0 0 1 0 6.4Z',
    heart: 'M12 20.4 4.7 13.4a4.6 4.6 0 0 1 6.5-6.5L12 7.7l.8-.8a4.6 4.6 0 0 1 6.5 6.5Z',
    trophy: 'M7 4h10v5a5 5 0 0 1-10 0ZM7 6H4v2a3 3 0 0 0 3 3m10-5h3v2a3 3 0 0 1-3 3m-5 3v4m-3 2h6',
    flame: 'M12 2.8c2.6 3.1 6.2 5.7 6.2 10.2a6.2 6.2 0 1 1-12.4 0c0-2.5 1.1-4.8 2.8-6.4.1 1.7 1 2.7 2.2 3-.6-2-.1-4.6 1.2-6.8Z',
    bluetooth: 'm7 7.5 10 9-5 4.5V3l5 4.5-10 9',
    send: 'M21 3 10 14M21 3l-6.5 18-4-7.5L3 9.5 21 3Z',
    paperclip: 'M21.4 11.1 12.2 20.3a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5',
    image: 'M4 6q0-2 2-2h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2Zm4.5 3.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3ZM4 17l4.5-4.5 3.5 3.5 3-3 5 5',
    fileText: 'M6 3h8l5 5v13H6ZM14 3v5h5M9 13h6M9 17h4',
    globe: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19ZM2.8 12h18.4M12 2.5a14 14 0 0 1 0 19M12 2.5a14 14 0 0 0 0 19',
    star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
    starFilled: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
    copy: 'M9 9h10v11H9ZM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
    sliders: 'M4 7h7m5 0h4M11 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0ZM4 17h3m5 0h8M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z',
    panelLeft: 'M4 4h16v16H4ZM9.5 4v16',
    panelRight: 'M4 4h16v16H4ZM14.5 4v16',
    pin: 'm15 4 5 5-3.5 3.5 1 4.5-4.5-1L9 20l-2-2 4-4-1-4.5L13.5 6Z',
    pinFilled: 'm15 4 5 5-3.5 3.5 1 4.5-4.5-1L9 20l-2-2 4-4-1-4.5L13.5 6Z',
    cpu: 'M7 7h10v10H7ZM9.5 10.5h5v3h-5ZM9 3v4m6-4v4m-6 10v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4',
    layers: 'M12 3 3 8l9 5 9-5-9-5ZM3 13l9 5 9-5M3 17.5 12 22l9-4.5',
    undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
    lock: 'M7 11V7a5 5 0 0 1 10 0v4M5 11h14v9H5Z',
    key: 'M15 7a4 4 0 1 1-7.5 2L3 13.5V17h3v3h3l1.8-1.8A4 4 0 0 1 15 7Z',
    upload: 'M12 16V5m0 0-4 4m4-4 4 4M5 19h14',
    database: 'M12 4c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3Zm-8 3v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
    wifiOff: 'M2 2l20 20M8.5 16.5a5 5 0 0 1 6.3-.6M5 13a10 10 0 0 1 5.2-2.6m4.5.3a10 10 0 0 1 4.3 2.3M12 20h.1',
    wrench: 'M14.7 6.3a4.5 4.5 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4.5 4.5 0 0 0 5.4-5.4l-2.6 2.6-2-2 2.6-2.6Z',
    stethoscope: 'M6 4v5a4 4 0 0 0 8 0V4M10 13v2a5 5 0 0 0 10 0v-3m0 0a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0Z',
    eye: 'M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Zm10-2.8a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
    eyeOff: 'M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 2.8 2.8M6.5 6.8C4 8.5 2 12 2 12s3.8 6.5 10 6.5c2 0 3.7-.5 5.2-1.3M14.2 5.7A10.7 10.7 0 0 1 22 12s-1.2 2-3.4 3.8',
    hardDrive: 'M4 14h16v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5Zm0 0 2.2-8.2A2 2 0 0 1 8.1 4h7.8a2 2 0 0 1 1.9 1.8L20 14m-5 3.5h.1m-3.1 0h.1',
    smartphone: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm5 15h.1',
    tag: 'M3 11V4h7l9.5 9.5a2 2 0 0 1 0 2.8l-3.2 3.2a2 2 0 0 1-2.8 0L3 11Zm4.5-3.5h.1',
    checkCircle: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8.5 12.2l2.3 2.3 4.7-4.8',
    folder: 'M3 6.5A2.5 2.5 0 0 1 5.5 4h4l2 2.5h7A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z',
  };

  function el(tag, cls = '', text = '') {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function button(label, cls, onClick) {
    const node = el('button', cls, label);
    node.type = 'button';
    if (onClick) node.onclick = onClick;
    return node;
  }

  function paint(node) {
    const key = node.dataset.icon;
    if (!paths[key]) return;
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    const filled = key === 'play' || key === 'stop' || key === 'skip' || key === 'prev' || key === 'starFilled' || key === 'pinFilled';
    Object.entries({
      fill: filled ? 'currentColor' : 'none',
      stroke: 'currentColor',
      'stroke-width': key === 'bars' || key === 'more' ? 2.6 : 1.75,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
      d: paths[key],
    }).forEach(([k, v]) => path.setAttribute(k, v));
    svg.append(path);
    node.replaceChildren(svg);
  }

  function icon(key, cls = '') {
    const node = el('i', cls);
    node.dataset.icon = key;
    paint(node);
    return node;
  }

  const fmt = {
    clock(total) {
      const s = Math.max(0, Math.round(total));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    },
    day(date) {
      return `${date.getMonth() + 1}月${date.getDate()}日`;
    },
    weekday(date) {
      return `周${'日一二三四五六'[date.getDay()]}`;
    },
  };

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function animate(node, frames, ms = 340) {
    if (reduced.matches) return null;
    return node.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,.78,.2,1)' });
  }

  let toastTimer;
  function notify(text) {
    const box = $('#toast');
    if (!box) return;
    clearTimeout(toastTimer);
    box.textContent = text;
    box.classList.add('visible');
    toastTimer = setTimeout(() => box.classList.remove('visible'), 2200);
  }

  /* ---------- 抽屉栈（与 today.js 一致） ---------- */
  const dialog = $('dialog#quickSheet');
  const sheet = $('#sheet');
  let stack = [];
  let dismissing = false;
  let dismissAnim = null;
  let restore = null;

  function present(title, ...items) {
    if (!dialog) return;
    if (dismissing) {
      dismissAnim?.cancel();
      dismissAnim = null;
      dismissing = false;
      dialog.classList.remove('leaving');
      dialog.style.transform = '';
      if (dialog.open) dialog.close();
      stack = [];
    }
    hideNav();
    if (dialog.open) {
      stack.push({
        title: $('#sheetTitle').textContent,
        children: [...sheet.children],
        pos: sheet.scrollTop,
        focus: document.activeElement,
      });
    } else {
      restore = document.activeElement;
    }
    $('#sheetTitle').textContent = title;
    $('#back').hidden = !stack.length;
    sheet.replaceChildren(...items);
    sheet.scrollTop = 0;
    if (!dialog.open) {
      dialog.showModal();
      document.body.classList.add('locked');
      animate(dialog, [{ transform: 'translateY(42%)', opacity: 0 }, { transform: 'none', opacity: 1 }], 390);
    } else {
      animate(sheet, [{ transform: 'translateX(16px)', opacity: .3 }, { transform: 'none', opacity: 1 }], 240);
    }
    $('#close').focus({ preventScroll: true });
  }

  function back() {
    if (!stack.length) return dismiss();
    const last = stack.pop();
    $('#sheetTitle').textContent = last.title;
    sheet.replaceChildren(...last.children);
    sheet.scrollTop = last.pos;
    $('#back').hidden = !stack.length;
    last.focus?.focus({ preventScroll: true });
    animate(sheet, [{ transform: 'translateX(-15px)', opacity: .4 }, { transform: 'none', opacity: 1 }], 240);
  }

  async function dismiss(msg) {
    if (!dialog || dismissing || !dialog.open) return;
    dismissing = true;
    dialog.classList.add('leaving');
    dismissAnim = animate(dialog, [
      { transform: getComputedStyle(dialog).transform, opacity: 1 },
      { transform: 'translateY(28%)', opacity: 0 },
    ], 190);
    if (dismissAnim) await dismissAnim.finished.catch(() => {});
    if (!dismissing) return;
    dismissAnim = null;
    dialog.close();
    dialog.classList.remove('leaving');
    dialog.style.transform = '';
    document.body.classList.remove('locked');
    stack = [];
    dismissing = false;
    if (restore?.isConnected) restore.focus({ preventScroll: true });
    if (msg) notify(msg);
  }

  if (dialog) {
    $('#close')?.addEventListener('click', () => dismiss());
    $('#back')?.addEventListener('click', back);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); back(); });
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) dismiss();
    });
    const handle = $('#handle');
    if (handle) {
      handle.onpointerdown = (e) => {
        handle.setPointerCapture(e.pointerId);
        handle.onpointermove = (m) => { dialog.style.transform = `translateY(${Math.max(0, m.clientY - e.clientY)}px)`; };
        handle.onlostpointercapture = (end) => {
          handle.onpointermove = null;
          if (end.clientY - e.clientY > 72) return dismiss();
          animate(dialog, [{ transform: dialog.style.transform }, { transform: 'none' }], 220);
          dialog.style.transform = '';
        };
      };
    }
  }

  const note = (text) => el('p', 'note', text);
  const action = (label, click) => button(label, 'primary submit', click);
  function option(key, title, subtitle, click, selected = false) {
    const row = button('', 'option', click);
    const body = el('span');
    body.append(el('strong', '', title));
    if (subtitle) body.append(el('small', 'secondary', subtitle));
    row.append(icon(key), body, icon(selected ? 'check' : 'right', 'trail'));
    if (selected) row.classList.add('chosen');
    return row;
  }

  /* ---------- 导航与主题切换 ---------- */
  const modules = {
    today: { title: '今日', href: 'index.html', file: '../../index.html#/', hint: '今天的计划、状态与时间线', icon: 'home', ready: true },
    workout: { title: '训练', href: 'workout.html', file: '../../index.html#/workout', hint: '训练准备、执行与动作库', icon: 'dumbbell', ready: true },
    records: { title: '记录', href: 'records.html', file: '../../index.html#/records', hint: '饮食、体重、训练历史、日历与周月报', icon: 'bars', ready: true },
    'ai-coach': { title: 'AI 教练', href: 'coach.html', file: '../../index.html#/ai/advice', hint: '长期个人语境与证据式回答', icon: 'spark', ready: true },
    profile: { title: '我的', href: 'profile.html', file: '../../index.html#/profile', hint: '健康档案、AI 与数据管理', icon: 'user', ready: true },
    studio: { title: 'Plan Studio', href: 'plan-studio.html', file: '../../index.html#/plan', hint: '多目标训练计划与调整工作台', icon: 'calendar', ready: true },
  };

  const nav = $('nav');
  const tabs = nav ? [...nav.querySelectorAll('button[data-nav]')] : [];
  const currentMod = document.documentElement.dataset.module || 'today';
  const currentIdx = Math.max(0, tabs.findIndex((t) => t.dataset.nav === currentMod));
  let pop = null;

  function selectNav(index) {
    tabs.forEach((tab, i) => {
      if (i === index) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    const lens = $('#navLens');
    if (lens) lens.style.transform = `translateX(${index * 100}%)`;
  }

  function hideNav() {
    if (pop && !pop.hidden) {
      pop.hidden = true;
      selectNav(currentIdx);
    }
  }

  function destination(key) {
    const link = el('a', 'option');
    link.target = '_blank';
    link.rel = 'noopener';
    link.href = modules[key].file;
    link.append(`在原应用打开${modules[key].title}`, icon('arrow', 'trail'));
    return link;
  }

  function openModulePreview(key) {
    const info = modules[key];
    if (!info) return;
    if (info.ready) {
      location.href = info.href;
      return;
    }
    const frame = el('iframe', 'weeklyPreview');
    frame.title = `${info.title} · Tide 主题样本`;
    frame.onload = () => window.TideStyle?.send?.(frame);
    frame.src = info.preview;
    present(
      `${info.title} · 主题样本`,
      note('完整交互页将在后续阶段补齐；以下为共用 Tide 主题引擎的预览样本（独立演示数据）。'),
      frame,
      destination(key),
    );
  }

  if (nav) {
    pop = el('div', 'navCard glass');
    pop.hidden = true;
    nav.after(pop);
    selectNav(currentIdx);

    tabs.forEach((tab, index) => {
      tab.onclick = () => {
        const key = tab.dataset.nav;
        if (key === currentMod) {
          hideNav();
          window.scrollTo({ top: 0, behavior: reduced.matches ? 'instant' : 'smooth' });
          return;
        }
        if (modules[key]?.ready) {
          location.href = modules[key].href;
          return;
        }
        if (tab.hasAttribute('aria-current')) return hideNav();
        $('#toast')?.classList.remove('visible');
        selectNav(index);
        const info = modules[key];
        const closeBtn = button('', 'navClose', hideNav);
        closeBtn.setAttribute('aria-label', '收起导航');
        closeBtn.append(icon('close'));
        const items = [
          el('h2', '', info.title),
          closeBtn,
          option(info.icon, `预览${info.title}样本`, info.hint, () => openModulePreview(key)),
        ];
        if (key === 'profile') {
          const isDark = document.documentElement.dataset.theme === 'dark';
          items.push(
            option('palette', '主题与材质', '六套主题、色源与玻璃材质', () => {
              hideNav();
              window.TideStyle?.open();
            }),
            option(
              isDark ? 'sun' : 'moon',
              isDark ? '切换浅色主题' : '切换深色主题',
              '立即切换日/夜模式',
              () => {
                hideNav();
                window.TideStyle?.toggle();
              },
            ),
          );
        }
        items.push(destination(key));
        pop.replaceChildren(...items);
        pop.hidden = false;
        animate(pop, [{ opacity: 0, transform: 'translateY(6px) scale(.96)' }, { opacity: 1, transform: 'none' }], 240);
      };
    });

    document.addEventListener('pointerdown', (e) => {
      if (pop && !pop.hidden && !nav.contains(e.target) && !pop.contains(e.target)) hideNav();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && pop && !pop.hidden) {
        hideNav();
        tabs[currentIdx]?.focus();
      }
    });
  }

  function syncModeIcon() {
    const themeBtn = $('#theme');
    if (!themeBtn) return;
    const dark = document.documentElement.dataset.theme === 'dark';
    themeBtn.replaceChildren(icon(dark ? 'sun' : 'moon'));
    themeBtn.setAttribute('aria-label', dark ? '切换浅色主题' : '切换深色主题');
  }
  syncModeIcon();
  addEventListener('rehab:palette', syncModeIcon);
  $('#theme')?.addEventListener('click', () => window.TideStyle?.toggle());
  $('#appearance')?.addEventListener('click', () => window.TideStyle?.open());
  $('.brand')?.addEventListener('click', () => { location.href = 'index.html'; });
  document.querySelectorAll('[data-icon]').forEach(paint);

  /* ---------- 本页计时演示浮条（非跨模块持久化保活） ---------- */
  let sessionBar = null;
  function showSessionBar(info) {
    if (!sessionBar) {
      sessionBar = el('div', 'tideSessionBar');
      sessionBar.setAttribute('role', 'status');
      document.body.append(sessionBar);
    }
    const copy = el('div', 'tideSessionCopy');
    copy.append(el('strong', '', info.title), el('small', '', info.sub));
    const actions = el('div', 'tideSessionActions');
    if (typeof info.onTogglePause === 'function') {
      const paused = Boolean(info.paused);
      const pauseBtn = button('', `tideSessionIconBtn${paused ? ' is-paused' : ''}`, info.onTogglePause);
      pauseBtn.setAttribute('aria-label', paused ? '恢复计时' : '暂停计时');
      pauseBtn.title = paused ? '恢复计时' : '暂停计时';
      pauseBtn.setAttribute('aria-pressed', String(paused));
      pauseBtn.append(icon(paused ? 'play' : 'pause'));
      actions.append(pauseBtn);
    }
    const openBtn = button('回到执行', 'tideMiniBtn accent', info.onOpen);
    const stopBtn = button('', 'tideSessionIconBtn danger', info.onStop);
    stopBtn.setAttribute('aria-label', '结束训练');
    stopBtn.title = '结束训练';
    stopBtn.append(icon('stop'));
    actions.append(openBtn, stopBtn);
    const rail = el('div', 'tideSessionRail');
    rail.append(el('i'));
    rail.style.setProperty('--pct', info.pct || '0%');
    sessionBar.replaceChildren(icon('wave'), copy, actions, rail);
    sessionBar.hidden = false;
  }
  function hideSessionBar() {
    if (sessionBar) sessionBar.hidden = true;
  }

  const HANDOFF_KEY = 'rehab.tide.v3x.coachHandoff';
  const WORKOUT_DEMO_KEY = 'rehab.tide.v3x.activeWorkoutDemo';
  const PLAN_STUDIO_HANDOFF_KEY = 'rehab.tide.v3x.planStudioSnapshot';
  const DEMO_CONFIRMED_KEY = 'rehab.tide.v3x.demoConfig.v1';
  const DEMO_DRAFT_KEY = 'rehab.tide.v3x.demoDrafts.v1';
  const PLAN_STUDIO_STATE_KEY = 'rehab.tide.v3x.planStudioState.v1';
  const PLAN_PROPOSAL_QUEUE_KEY = 'rehab.tide.v3x.planProposals.v1';
  const WORKOUT_HANDOFF_KEY = 'rehab.tide.v3x.workoutHandoff.v1';
  const SENSITIVE_SNAPSHOT_KEY_RE = /"(?:maskedKey|apiKey|secretKey|accessKey|password|appPassword|baseUrl)"\s*:/i;

  function cloneJson(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v));
  }

  function assertNoSecrets(obj, label = 'Snapshot') {
    const serialized = JSON.stringify(obj);
    if (SENSITIVE_SNAPSHOT_KEY_RE.test(serialized)) {
      throw new Error(`${label} must not contain credentials or provider endpoints`);
    }
    return serialized;
  }

  /* ---------- 统一原型演示配置源（草稿 / 已确认配置 / 已应用计划 三层隔离，零凭据持久化） ---------- */
  const demoConfigStore = {
    STORAGE_KEY: DEMO_CONFIRMED_KEY,
    loadConfirmed() {
      try {
        const raw = localStorage.getItem(DEMO_CONFIRMED_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? cloneJson(parsed) : null;
      } catch {
        return null;
      }
    },
    hasSaved() {
      return Boolean(this.loadConfirmed());
    },
    saveConfirmed(state, meta = {}) {
      if (!state || typeof state !== 'object') return null;
      const bodyGoal = cloneJson(state.health?.bodyGoal || {});
      delete bodyGoal.previewPlan; // 预览草稿不写入已确认配置层
      const customActions = (state.library?.actions || []).slice(0, 20).map((a) => cloneJson(a));
      const sanitized = {
        schema: 'tide-demo-confirmed-v1',
        scenario: state.scenario || 'standard',
        today: state.today || '',
        savedAt: new Date().toISOString(),
        revSeq: Number(meta.revSeq || 0),
        lastDigest: String(meta.lastDigest || ''),
        currentRevisionId: String(meta.currentRevisionId || ''),
        health: {
          profile: cloneJson(state.health?.profile || {}),
          weights: cloneJson(state.health?.weights || []),
          bodyGoal,
          trainingGoals: cloneJson(state.health?.trainingGoals || []),
          weeklyAvailableMinutes: state.health?.weeklyAvailableMinutes ?? null,
          availability: cloneJson(state.health?.availability || null),
          weeklyActualStats: cloneJson(state.health?.weeklyActualStats || null),
        },
        prescriptions: {
          currentVersion: state.prescriptions?.currentVersion || '',
          weeks: cloneJson(state.prescriptions?.weeks || []),
          historyFacts: cloneJson(state.prescriptions?.historyFacts || []),
          sessionAdjustments: cloneJson(state.prescriptions?.sessionAdjustments || {}),
          auditLog: cloneJson(state.prescriptions?.auditLog || []),
          retroactiveCandidates: cloneJson(state.prescriptions?.retroactiveCandidates || []),
        },
        library: {
          coreActions: customActions,
          routines: cloneJson(state.library?.routines || []),
          customEquipment: cloneJson(state.library?.customEquipment || []),
          planPrefs: cloneJson(state.library?.planPrefs || {}),
        },
        ai: {
          globalDefault: cloneJson(state.ai?.globalDefault || null),
          taskRoutes: cloneJson(state.ai?.taskRoutes || {}),
          promptPrefs: cloneJson(state.ai?.promptPrefs || {}),
          longTermRules: cloneJson(state.ai?.longTermRules || []),
          requestConfig: cloneJson(state.ai?.requestConfig || {}),
        },
      };
      assertNoSecrets(sanitized, 'Confirmed prototype config');
      try { localStorage.setItem(DEMO_CONFIRMED_KEY, JSON.stringify(sanitized)); } catch {}
      return cloneJson(sanitized);
    },
    getRevMeta() {
      const saved = this.loadConfirmed();
      return {
        revSeq: Number(saved?.revSeq || 0),
        lastDigest: String(saved?.lastDigest || ''),
        currentRevisionId: String(saved?.currentRevisionId || ''),
      };
    },
    reset() {
      try { localStorage.removeItem(DEMO_CONFIRMED_KEY); } catch {}
      try { sessionStorage.removeItem(DEMO_DRAFT_KEY); } catch {}
      try { localStorage.removeItem(PLAN_STUDIO_HANDOFF_KEY); } catch {}
    },
  };

  const demoDraftStore = {
    get(scope) {
      try {
        const raw = sessionStorage.getItem(DEMO_DRAFT_KEY);
        const all = raw ? JSON.parse(raw) : {};
        return scope ? (all[scope] ? cloneJson(all[scope]) : null) : cloneJson(all);
      } catch {
        return null;
      }
    },
    set(scope, value) {
      if (!scope) return;
      try {
        const all = this.get() || {};
        if (value == null) delete all[scope];
        else {
          assertNoSecrets(value, 'Draft store');
          all[scope] = cloneJson(value);
        }
        sessionStorage.setItem(DEMO_DRAFT_KEY, JSON.stringify(all));
      } catch {}
    },
    clear(scope) {
      if (!scope) {
        try { sessionStorage.removeItem(DEMO_DRAFT_KEY); } catch {}
      } else {
        this.set(scope, null);
      }
    },
  };

  const planStudioStateStore = {
    STORAGE_KEY: PLAN_STUDIO_STATE_KEY,
    load() {
      try {
        const raw = localStorage.getItem(PLAN_STUDIO_STATE_KEY);
        return raw ? cloneJson(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    },
    save(state) {
      if (!state || typeof state !== 'object') return null;
      const cloned = cloneJson(state);
      assertNoSecrets(cloned, 'Plan Studio state');
      try { localStorage.setItem(PLAN_STUDIO_STATE_KEY, JSON.stringify(cloned)); } catch {}
      return cloned;
    },
    clear() {
      try { localStorage.removeItem(PLAN_STUDIO_STATE_KEY); } catch {}
    },
  };

  const planProposalQueue = {
    list() {
      try {
        const raw = localStorage.getItem(PLAN_PROPOSAL_QUEUE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? cloneJson(arr) : [];
      } catch {
        return [];
      }
    },
    enqueue(proposal) {
      if (!proposal || typeof proposal !== 'object') return null;
      const list = this.list();
      const item = {
        id: proposal.id || `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        source: String(proposal.source || 'ai-coach'),
        title: String(proposal.title || '来自跨模块的计划调整建议'),
        currentPlan: String(proposal.currentPlan || ''),
        suggestedPlan: String(proposal.suggestedPlan || ''),
        reason: String(proposal.reason || ''),
        targetsAndActions: Array.isArray(proposal.targetsAndActions) ? cloneJson(proposal.targetsAndActions) : [],
        guards: Array.isArray(proposal.guards) ? cloneJson(proposal.guards) : [],
        targetDate: String(proposal.targetDate || ''),
        status: 'queued',
        queuedAt: new Date().toISOString(),
      };
      if (!list.some((x) => x.title === item.title && x.suggestedPlan === item.suggestedPlan && x.status === 'queued')) {
        list.unshift(item);
        try { localStorage.setItem(PLAN_PROPOSAL_QUEUE_KEY, JSON.stringify(list.slice(0, 24))); } catch {}
      }
      return cloneJson(item);
    },
    markConsumed(id) {
      const list = this.list().map((x) => (x.id === id ? { ...x, status: 'consumed' } : x));
      try { localStorage.setItem(PLAN_PROPOSAL_QUEUE_KEY, JSON.stringify(list)); } catch {}
    },
    clear() {
      try { localStorage.removeItem(PLAN_PROPOSAL_QUEUE_KEY); } catch {}
    },
  };

  /* ---------- 模式感知的剂量完整性契约（严格对齐 training-dose-pure.js 语义，区分未知/零/不适用） ---------- */
  const doseContract = {
    classifyField(val, applicable = true) {
      if (!applicable) return 'not_applicable';
      if (val === undefined || val === null || val === '') return 'unknown';
      const n = Number(val);
      if (!Number.isFinite(n)) return 'unknown';
      if (n === 0) return 'zero';
      return n > 0 ? 'valid' : 'unknown';
    },
    evaluateDose(dose, status = '') {
      const st = String(status || '').toLowerCase();
      if (st === 'stopped') {
        return {
          complete: false,
          executable: false,
          reason: 'explicit_stopped',
          missingFields: [],
          stateByField: { sets: 'zero', reps: 'zero', work: 'zero' },
        };
      }
      if (st === 'needs_review') {
        return {
          complete: false,
          executable: false,
          reason: 'needs_review',
          missingFields: ['manual_review'],
          stateByField: { sets: 'unknown', reps: 'unknown', work: 'unknown' },
        };
      }
      if (!dose || typeof dose !== 'object') {
        return {
          complete: false,
          executable: false,
          reason: 'missing_dose',
          missingFields: ['sets', 'reps_or_work'],
          stateByField: { sets: 'unknown', reps: 'unknown', work: 'unknown' },
        };
      }
      const mode = String(dose.mode || 'reps').toLowerCase();
      const isHold = mode === 'hold' || mode === 'alt-hold' || mode === 'timed-set';
      const isRepeatedHold = mode === 'repeated-hold';
      const isPaced = mode === 'paced-reps';

      const setsState = this.classifyField(dose.sets, true);
      const repsState = this.classifyField(dose.reps, !isHold);
      const workVal = dose.setDurationSec ?? dose.holdSec ?? dose.repDurationSec ?? dose.work;
      const workApplicable = isHold || isRepeatedHold || isPaced;
      const workState = this.classifyField(workVal, workApplicable);

      const missingFields = [];
      if (setsState !== 'valid' || !Number.isInteger(Number(dose.sets)) || Number(dose.sets) < 1) {
        missingFields.push('sets');
      }
      if (!isHold) {
        if (repsState !== 'valid' || !Number.isInteger(Number(dose.reps)) || Number(dose.reps) < 1) {
          missingFields.push('reps');
        }
      }
      if (workApplicable && workState !== 'valid') {
        missingFields.push(isPaced ? 'repDurationSec' : isRepeatedHold ? 'holdSec' : 'work');
      }

      const complete = missingFields.length === 0;
      return {
        complete,
        executable: complete,
        reason: complete ? 'ok' : 'missing_required_fields',
        missingFields,
        stateByField: { sets: setsState, reps: repsState, work: workState },
      };
    },
  };

  /* ---------- 体型目标周期与可行性计算器（禁止强制最短两周或 7 天下限，严格区分目标速度与保证日期） ---------- */
  const bodyGoalCalc = {
    localDateKey(d = new Date()) {
      const dt = d instanceof Date ? d : new Date(d);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const day = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    },
    parseDate(str) {
      const m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return null;
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    },
    addDays(dateStr, days) {
      const d = this.parseDate(dateStr) || new Date();
      d.setDate(d.getDate() + Math.round(Number(days) || 0));
      return this.localDateKey(d);
    },
    diffDays(fromStr, toStr) {
      const a = this.parseDate(fromStr);
      const b = this.parseDate(toStr);
      if (!a || !b) return null;
      return Math.round((b.getTime() - a.getTime()) / 86400000);
    },
    evaluateBodyGoal({
      goalType = 'loss',
      currentWeightKg = null,
      currentWeightDate = '',
      targetWeightKg = null,
      desiredDurationDays = null,
      desiredTargetDate = '',
      baseDate = '',
      hasActiveRehabConstraint = false,
      maintainObserveDays = 28,
    } = {}) {
      const today = baseDate || this.localDateKey();
      if (goalType === 'maintain') {
        const obsDays = Math.max(1, Math.round(Number(maintainObserveDays) || 28));
        return {
          status: 'maintain',
          goalType: 'maintain',
          currentWeightKg,
          currentWeightDate: currentWeightDate || null,
          targetWeightKg,
          weightDeltaKg: 0,
          desiredDurationDays: obsDays,
          desiredTargetDate: this.addDays(today, obsDays),
          requiredWeeklyChangeKg: 0,
          aiRecommendedDays: obsDays,
          aiRecommendedWeeks: Number((obsDays / 7).toFixed(1)),
          feasibility: 'feasible',
          feasibilityLabel: '独立体重维持观察周期',
          reasons: ['维持阶段采用独立观察周期评估波动趋势，不强制套用减重或增肌公式。'],
          alternatives: [],
        };
      }

      const curW = currentWeightKg != null && currentWeightKg !== '' && Number.isFinite(Number(currentWeightKg)) ? Number(currentWeightKg) : null;
      const tgtW = targetWeightKg != null && targetWeightKg !== '' && Number.isFinite(Number(targetWeightKg)) ? Number(targetWeightKg) : null;
      if (curW == null || tgtW == null || curW <= 0 || tgtW <= 0) {
        return {
          status: 'insufficient_data',
          goalType,
          currentWeightKg: curW,
          currentWeightDate: currentWeightDate || null,
          targetWeightKg: tgtW,
          weightDeltaKg: null,
          desiredDurationDays: desiredDurationDays != null && Number(desiredDurationDays) >= 1 ? Math.round(Number(desiredDurationDays)) : null,
          desiredTargetDate: desiredTargetDate || '',
          requiredWeeklyChangeKg: null,
          aiRecommendedDays: null,
          aiRecommendedWeeks: null,
          feasibility: 'insufficient_data',
          feasibilityLabel: '缺少有效体重或目标数据',
          reasons: ['当前体重或目标体重缺失，暂不编造变化速度与热量方案。'],
          alternatives: [],
        };
      }

      const delta = Number((tgtW - curW).toFixed(2));
      const reached = (goalType === 'loss' && tgtW >= curW) || (goalType === 'gain' && tgtW <= curW);
      if (reached) {
        return {
          status: 'goal_reached',
          goalType,
          currentWeightKg: curW,
          currentWeightDate: currentWeightDate || null,
          targetWeightKg: tgtW,
          weightDeltaKg: delta,
          desiredDurationDays: desiredDurationDays != null && Number(desiredDurationDays) >= 1 ? Math.round(Number(desiredDurationDays)) : null,
          desiredTargetDate: desiredTargetDate || '',
          requiredWeeklyChangeKg: 0,
          aiRecommendedDays: 28,
          aiRecommendedWeeks: 4,
          feasibility: 'goal_reached',
          feasibilityLabel: '已达当前设定目标体重',
          reasons: [
            '当前测量体重已满足或超过目标体重。建议进入「维持体重」观察阶段或重新设定新目标。',
            '短期单次波动不等同于减脂或增肌完成，且不会自动关闭康复、力量或有氧目标。',
          ],
          alternatives: [],
        };
      }

      let days = desiredDurationDays != null && Number(desiredDurationDays) >= 1 ? Math.round(Number(desiredDurationDays)) : null;
      if (days == null && desiredTargetDate) {
        const diff = this.diffDays(today, desiredTargetDate);
        if (diff != null && diff >= 1) days = diff;
      }
      if (days == null || days < 1) days = 49;
      const targetDate = desiredTargetDate && this.diffDays(today, desiredTargetDate) === days
        ? desiredTargetDate
        : this.addDays(today, days);

      const weeklyChange = Number(((delta * 7) / days).toFixed(2));
      const absWeekly = Math.abs(weeklyChange);
      const absDelta = Math.abs(delta);
      const safeRefRate = goalType === 'gain' ? 0.3 : 0.5;
      const aiRecommendedDays = Math.max(1, Math.round((absDelta / safeRefRate) * 7));
      const aiRecommendedWeeks = Number((aiRecommendedDays / 7).toFixed(1));

      let feasibility = 'feasible';
      let feasibilityLabel = '目标周期合理可执行';
      const reasons = [];
      const alternatives = [];

      if (goalType === 'loss') {
        if (absWeekly > 0.75 && hasActiveRehabConstraint) {
          feasibility = 'conflict_rehab';
          feasibilityLabel = '期望周期过快，与当前康复恢复冲突';
          reasons.push(`所需平均速度 ${weeklyChange} kg/周（绝对值 > 0.75 kg/周），当前处于有效康复处方恢复期，激进热量缺口或加量冲击会增加组织修复与疲劳风险。`);
        } else if (absWeekly > 1.0) {
          feasibility = 'aggressive';
          feasibilityLabel = '期望周期偏激进，缺口压力较高';
          reasons.push(`所需平均变化 ${weeklyChange} kg/周 超过常规稳态范围（约 -0.25 ~ -0.75 kg/周），系统保留您的期望输入，但不会生成极端热量缺口或高冲击训练来硬凑。`);
        } else {
          reasons.push(`按期望 ${days} 天计算所需平均每周变化 ${weeklyChange} kg/周，处于可安全评估区间（仅为目标速度计算，非保证达成日期）。`);
        }
      } else if (absWeekly > 0.55) {
        feasibility = 'aggressive';
        feasibilityLabel = '增肌节奏偏快，脂肪增加风险高';
        reasons.push(`所需平均增重 +${absWeekly} kg/周 偏高，建议延长周期或分阶段推进，避免不必要体脂增长与膝负荷骤增。`);
      } else {
        reasons.push(`按期望 ${days} 天计算所需平均每周变化 +${absWeekly} kg/周，节奏稳健（目标速度计算，非实际肌肉增长保证）。`);
      }

      if (feasibility === 'conflict_rehab' || feasibility === 'aggressive') {
        const conservativeDays = Math.max(1, Math.round((absDelta / (goalType === 'gain' ? 0.2 : 0.35)) * 7));
        alternatives.push(
          { label: `AI 推荐周期：${aiRecommendedDays} 天（约 ${aiRecommendedWeeks} 周）`, days: aiRecommendedDays, rateLabel: `${goalType === 'gain' ? '+' : '-'}${safeRefRate} kg/周` },
          { label: `温和护膝周期：${conservativeDays} 天（约 ${(conservativeDays / 7).toFixed(1)} 周）`, days: conservativeDays, rateLabel: `${goalType === 'gain' ? '+0.20' : '-0.35'} kg/周` },
        );
      }

      return {
        status: 'evaluated',
        goalType,
        currentWeightKg: curW,
        currentWeightDate: currentWeightDate || null,
        targetWeightKg: tgtW,
        weightDeltaKg: delta,
        desiredDurationDays: days,
        desiredTargetDate: targetDate,
        requiredWeeklyChangeKg: weeklyChange,
        aiRecommendedDays,
        aiRecommendedWeeks,
        feasibility,
        feasibilityLabel,
        reasons,
        alternatives,
      };
    },
    buildBodyPlanPreview({
      mode = 'recommended',
      evalResult,
      goalType = 'loss',
      currentWeightKg,
      targetWeightKg,
      activityLevel = 'light',
      experience = 'intermediate',
      hasActiveRehabConstraint = false,
      baseDate = '',
    } = {}) {
      const today = baseDate || this.localDateKey();
      const curW = Number(currentWeightKg);
      const tgtW = Number(targetWeightKg);
      if (!Number.isFinite(curW) || !Number.isFinite(tgtW) || curW <= 0 || tgtW <= 0) {
        return null;
      }
      const actMult = { sedentary: 1.28, light: 1.4, moderate: 1.55, active: 1.72 }[activityLevel] || 1.4;
      const bmr = Math.round(10 * curW + 6.25 * 172 - 5 * 30 + 5);
      const tdee = Math.round(bmr * actMult);
      const absDelta = Math.abs(tgtW - curW);

      const requestParams = {
        mode,
        goalType,
        currentWeightKg: curW,
        targetWeightKg: tgtW,
        requestedDays: evalResult?.desiredDurationDays ?? null,
        requestedTargetDate: evalResult?.desiredTargetDate || '',
        requiredWeeklyChangeKg: evalResult?.requiredWeeklyChangeKg ?? null,
        activityLevel,
        experience,
      };

      if (goalType === 'maintain') {
        const obsDays = evalResult?.desiredDurationDays || 28;
        const pro = Math.round(curW * 1.9);
        const fat = Math.round((tdee * 0.28) / 9);
        const carb = Math.max(100, Math.round((tdee - pro * 4 - fat * 9) / 4));
        return {
          mode,
          requestParams,
          options: [
            {
              pace: 'maintain',
              source: mode === 'custom' ? 'user_custom_cycle' : 'ai_recommended',
              label: '稳态体重维持观察方案',
              weeklyChange: '±0.0 kg/周',
              estDays: obsDays,
              estWeeks: Number((obsDays / 7).toFixed(1)),
              targetDate: this.addDays(today, obsDays),
              dailyCal: tdee,
              pro,
              carb,
              fat,
              note: `独立观察周期 ${obsDays} 天（不套用减重公式），重点关注 7 日移动均线与蛋白摄入。`,
            },
          ],
        };
      }

      if (mode === 'custom' && evalResult?.status === 'evaluated') {
        const d = evalResult.desiredDurationDays;
        const rawDailyDelta = Math.round((evalResult.weightDeltaKg * 7700) / d);
        const safeMinCal = 1450;
        const safeMaxSurplus = 550;
        const cappedDailyCal = goalType === 'gain'
          ? Math.min(tdee + safeMaxSurplus, Math.max(tdee + 120, tdee + rawDailyDelta))
          : Math.max(safeMinCal, Math.min(tdee - 150, tdee + rawDailyDelta));
        const pro = Math.round(curW * (goalType === 'loss' ? 2.1 : 2.0));
        const fat = Math.round((cappedDailyCal * 0.28) / 9);
        const carb = Math.max(90, Math.round((cappedDailyCal - pro * 4 - fat * 9) / 4));
        const wasCapped = goalType === 'loss' ? (tdee + rawDailyDelta < safeMinCal) : (tdee + rawDailyDelta > tdee + safeMaxSurplus);
        const options = [
          {
            pace: 'custom',
            source: 'user_custom_cycle',
            label: `按我的目标周期（${d} 天 · 约 ${(d / 7).toFixed(1)} 周）`,
            weeklyChange: `${evalResult.requiredWeeklyChangeKg > 0 ? '+' : ''}${evalResult.requiredWeeklyChangeKg} kg/周`,
            estDays: d,
            estWeeks: Number((d / 7).toFixed(1)),
            targetDate: evalResult.desiredTargetDate,
            dailyCal: Math.round(cappedDailyCal),
            pro,
            carb,
            fat,
            feasibility: evalResult.feasibility,
            note: wasCapped
              ? `期望速度所需热量偏激进，已保护性钳制至安全下限 ${Math.round(cappedDailyCal)} kcal/日（不生成极端缺口或额外跳跃训练）。`
              : `基于您设定的 ${d} 天周期计算目标速度，实际进度将随体重记录动态校准（非保证日期）。`,
          },
        ];
        if (evalResult.feasibility === 'conflict_rehab' || evalResult.feasibility === 'aggressive') {
          const recRate = goalType === 'gain' ? 0.3 : 0.5;
          const recDays = Math.max(1, Math.round((absDelta / recRate) * 7));
          const recCal = goalType === 'gain' ? tdee + 330 : Math.max(safeMinCal, tdee - 550);
          options.push({
            pace: 'moderate',
            source: 'ai_recommended_alternative',
            label: `AI 推荐替代周期（${recDays} 天 · 约 ${(recDays / 7).toFixed(1)} 周）`,
            weeklyChange: `${goalType === 'gain' ? '+' : '-'}${recRate.toFixed(2)} kg/周`,
            estDays: recDays,
            estWeeks: Number((recDays / 7).toFixed(1)),
            targetDate: this.addDays(today, recDays),
            dailyCal: Math.round(recCal),
            pro,
            carb: Math.max(100, Math.round((recCal - pro * 4 - fat * 9) / 4)),
            fat,
            feasibility: 'feasible',
            note: hasActiveRehabConstraint ? '兼顾康复组织修复与稳定推进的可行替代方案。' : '稳健推进替代方案。',
          });
        }
        return { mode, requestParams, options };
      }

      const defs = goalType === 'gain' ? [
        { pace: 'conservative', label: '精益增肌（保守）', rate: 0.15, calOffset: 180 },
        { pace: 'moderate', label: '稳定增肌（推荐）', rate: 0.3, calOffset: 330 },
        { pace: 'aggressive', label: '进取增肌', rate: 0.45, calOffset: 480 },
      ] : [
        { pace: 'slow', label: '温和减脂（护膝友好）', rate: 0.25, calOffset: -275 },
        { pace: 'moderate', label: '稳步减脂（推荐）', rate: 0.5, calOffset: -550 },
        { pace: 'fast', label: '较快减脂（注意疲劳）', rate: 0.75, calOffset: -800 },
      ];

      const options = defs.map((def) => {
        const estDays = Math.max(1, Math.round((absDelta / def.rate) * 7));
        const dailyCal = Math.max(1450, Math.round(tdee + def.calOffset));
        const pro = Math.round(curW * (goalType === 'loss' ? 2.1 : 2.0));
        const fat = Math.round((dailyCal * 0.28) / 9);
        const carb = Math.max(95, Math.round((dailyCal - pro * 4 - fat * 9) / 4));
        return {
          pace: def.pace,
          source: 'ai_recommended',
          label: def.label,
          weeklyChange: `${goalType === 'gain' ? '+' : '-'}${def.rate.toFixed(2)} kg/周`,
          estDays,
          estWeeks: Number((estDays / 7).toFixed(1)),
          targetDate: this.addDays(today, estDays),
          dailyCal,
          pro,
          carb,
          fat,
          feasibility: def.rate > 0.65 && hasActiveRehabConstraint ? 'conflict_rehab' : 'feasible',
          note: `AI 推荐参考节奏，预计约 ${estDays} 天（约 ${(estDays / 7).toFixed(1)} 周，非保证达成日期）。`,
        };
      });

      return { mode, requestParams, options };
    },
  };

  const planStudioHandoff = {
    publish(snapshot) {
      if (!snapshot || typeof snapshot !== 'object') return null;
      const cloned = cloneJson(snapshot);
      assertNoSecrets(cloned, 'Plan Studio handoff snapshot');
      const envelope = {
        schema: 'tide-plan-studio-handoff-v1',
        publishedAt: new Date().toISOString(),
        revisionId: cloned.revisionId || '',
        configDigest: cloned.configDigest || '',
        snapshot: cloned,
      };
      try { localStorage.setItem(PLAN_STUDIO_HANDOFF_KEY, JSON.stringify(envelope)); } catch {}
      return cloneJson(envelope);
    },
    readEnvelope() {
      try {
        const raw = localStorage.getItem(PLAN_STUDIO_HANDOFF_KEY);
        return raw ? cloneJson(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    },
    read() {
      const env = this.readEnvelope();
      return env?.snapshot ? cloneJson(env.snapshot) : null;
    },
    checkFreshness(loadedRevisionId) {
      const env = this.readEnvelope();
      if (!env || !env.revisionId) {
        return { status: 'missing', loadedRevisionId: loadedRevisionId || '', latestRevisionId: '', publishedAt: '' };
      }
      const stale = Boolean(loadedRevisionId) && env.revisionId !== loadedRevisionId;
      return {
        status: stale ? 'stale' : 'fresh',
        loadedRevisionId: loadedRevisionId || '',
        latestRevisionId: env.revisionId,
        publishedAt: env.publishedAt || '',
      };
    },
    reload() {
      const env = this.readEnvelope();
      return env ? { revisionId: env.revisionId, publishedAt: env.publishedAt, snapshot: cloneJson(env.snapshot) } : null;
    },
    clear() {
      try { localStorage.removeItem(PLAN_STUDIO_HANDOFF_KEY); } catch {}
    },
  };

  const coachHandoff = {
    set(payload = {}) {
      const data = {
        source: String(payload.source || ''),
        returnUrl: String(payload.returnUrl || ''),
        returnLabel: String(payload.returnLabel || '返回来源'),
        topic: String(payload.topic || ''),
        dateStart: String(payload.dateStart || ''),
        dateEnd: String(payload.dateEnd || ''),
        recordId: String(payload.recordId || ''),
        reportKey: String(payload.reportKey || ''),
        reportVersion: String(payload.reportVersion || ''),
        rxVersion: String(payload.rxVersion || ''),
        prompt: String(payload.prompt || ''),
        summary: String(payload.summary || ''),
        contexts: payload.contexts && typeof payload.contexts === 'object' ? { ...payload.contexts } : null,
        createdAt: Date.now(),
      };
      try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(data)); } catch {}
      return data;
    },
    peek() {
      let stored = null;
      try {
        const raw = sessionStorage.getItem(HANDOFF_KEY);
        if (raw) stored = JSON.parse(raw);
      } catch {}
      try {
        const q = new URLSearchParams(location.search);
        const from = q.get('from');
        if (from && (!stored || (q.get('topic') && q.get('topic') !== stored.topic))) {
          return {
            source: from,
            returnUrl: q.get('returnUrl') || (from === 'records' ? 'records.html' : from === 'workout' ? 'workout.html' : 'index.html'),
            returnLabel: from === 'records' ? '返回记录' : from === 'workout' ? '返回训练' : '返回今日',
            topic: q.get('topic') || '',
            dateStart: q.get('start') || q.get('date') || '',
            dateEnd: q.get('end') || q.get('date') || '',
            recordId: q.get('recordId') || '',
            reportKey: q.get('reportKey') || '',
            reportVersion: q.get('reportVer') || '',
            rxVersion: q.get('rxVersion') || '',
            prompt: q.get('prompt') || '',
            summary: q.get('summary') || '',
            contexts: null,
          };
        }
      } catch {}
      return stored;
    },
    clear() {
      try { sessionStorage.removeItem(HANDOFF_KEY); } catch {}
    },
  };

  const workoutDemoSession = {
    get() {
      try {
        const raw = sessionStorage.getItem(WORKOUT_DEMO_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    set(info) {
      try {
        if (!info) sessionStorage.removeItem(WORKOUT_DEMO_KEY);
        else sessionStorage.setItem(WORKOUT_DEMO_KEY, JSON.stringify({ ...info, updatedAt: Date.now() }));
      } catch {}
    },
  };

  const workoutHandoff = {
    set(payload) {
      if (!payload || typeof payload !== 'object') return null;
      const normalized = {
        schema: 'tide-workout-handoff-v1',
        source: String(payload.source || 'plan-studio'),
        planId: String(payload.planId || ''),
        planName: String(payload.planName || ''),
        planVersion: Number(payload.planVersion || 1),
        rxVersion: String(payload.rxVersion || 'R8'),
        rxWeekStart: String(payload.rxWeekStart || ''),
        rxFollowUpDate: String(payload.rxFollowUpDate || ''),
        rxSourceLabel: String(payload.rxSourceLabel || ''),
        date: String(payload.date || ''),
        stoppedNames: Array.isArray(payload.stoppedNames) ? cloneJson(payload.stoppedNames) : [],
        pendingNames: Array.isArray(payload.pendingNames) ? cloneJson(payload.pendingNames) : [],
        items: Array.isArray(payload.items) ? cloneJson(payload.items) : [],
        createdAt: Date.now(),
      };
      assertNoSecrets(normalized, 'Workout handoff');
      try { sessionStorage.setItem(WORKOUT_HANDOFF_KEY, JSON.stringify(normalized)); } catch {}
      return cloneJson(normalized);
    },
    get() {
      try {
        const raw = sessionStorage.getItem(WORKOUT_HANDOFF_KEY);
        return raw ? cloneJson(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    },
    clear() {
      try { sessionStorage.removeItem(WORKOUT_HANDOFF_KEY); } catch {}
    },
  };

  window.TideShell = {
    el, button, icon, paint, fmt, animate, notify,
    sheet: { present, back, dismiss, note, action, option },
    sessionBar: { show: showSessionBar, hide: hideSessionBar },
    coachHandoff,
    workoutDemoSession,
    workoutHandoff,
    planStudioHandoff,
    demoConfigStore,
    demoDraftStore,
    planStudioStateStore,
    planProposalQueue,
    doseContract,
    bodyGoalCalc,
    openModulePreview, hideNav,
  };
})();
