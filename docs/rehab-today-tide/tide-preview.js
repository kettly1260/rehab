/* 评审与截图预设注入：?preset=ocean&mode=dark
   必须在 palette.js 与 appearance.js 之前加载；无参数时不介入。 */
(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const preset = params.get('preset');
  const mode = params.get('mode');
  if (!preset && !mode) return;
  const key = 'rehab.tide.v3x.appearance';
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(key) || '{}') || {};
  } catch {
    saved = {};
  }
  if (!saved || typeof saved !== 'object') saved = {};
  if (preset) {
    saved.cfg = { id: preset };
    if (saved.library && typeof saved.library === 'object') delete saved.library[preset];
  }
  if (mode === 'light' || mode === 'dark' || mode === 'auto') saved.mode = mode;
  try {
    localStorage.setItem(key, JSON.stringify(saved));
  } catch {
    /* localStorage 不可用时退回 appearance.js 内存默认值 */
  }
})();
