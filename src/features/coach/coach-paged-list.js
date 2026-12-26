/** @typedef {{ id: string | number, [key: string]: any }} CoachItem */
/**
 * Incremental Coach transcript with bounded, contiguous chunks. Uses explicit ID
 * anchors so loading history and growing a streamed message do not fight CSS
 * scroll anchoring. Data outside the mounted chunks stays searchable by ID.
 * @param {{viewport: HTMLElement, container?: HTMLElement, renderRow: (item: CoachItem) => HTMLElement,
 * patchRow?: (row: HTMLElement, item: CoachItem, previous: CoachItem) => boolean|void, shouldFollow?: () => boolean|undefined,
 * batchSize?: number, estimatedHeight?: number, maxChunks?: number, nearBottom?: number}} options
 */
export function createCoachPagedList({
  viewport, container = viewport, renderRow, patchRow, shouldFollow, batchSize = 30, estimatedHeight = 72, maxChunks = 6,
  nearBottom = 48
}) {
  batchSize = Math.max(1, Math.trunc(batchSize) || 30);
  maxChunks = Math.max(2, Math.trunc(maxChunks) || 6);
  const root = viewport.ownerDocument.createElement('div');
  root.style.overflowAnchor = 'none';
  const previousAnchor = viewport.style.overflowAnchor;
  viewport.style.overflowAnchor = 'none';
  root.dataset.coachPagedList = '';
  container.replaceChildren(root);

  /** @type {CoachItem[]} */
  let items = [];
  /** @type {{start:number,end:number,el:HTMLElement}[]} */
  let chunks = [];
  /** @type {Map<string, number>} */
  const indices = new Map();
  /** @type {Map<string, HTMLElement>} */
  const mounted = new Map();
  const key = id => String(id);
  const stick = () => { viewport.scrollTop = viewport.scrollHeight; };
  const follows = () => ((chunks.at(-1)?.end ?? 0) === items.length) && shouldFollow?.() !== false &&
    (shouldFollow?.() === true || viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= nearBottom);
  function addRow(chunk, index) {
    const row = renderRow(items[index]);
    const id = key(items[index].id);
    row.setAttribute('data-coach-paged-id', id);
    mounted.set(id, row);
    chunk.el.append(row);
  }
  function makeChunk(start, end) {
    const el = viewport.ownerDocument.createElement('div');
    el.style.display = 'flow-root';
    el.dataset.coachPagedChunk = '';
    const chunk = { start, end, el };
    for (let i = start; i < end; ++i) addRow(chunk, i);
    return chunk;
  }
  function syncVisibility() {
    for (let i = 0; i < chunks.length; ++i) {
      const c = chunks[i];
      c.el.style.contentVisibility = i === chunks.length - 1 ? 'visible' : 'auto';
      c.el.style.containIntrinsicBlockSize = 'auto ' + estimatedHeight * (c.end - c.start) + 'px';
    }
  }
  function removeChunk(chunk) {
    for (let i = chunk.start; i < chunk.end; ++i) mounted.delete(key(items[i].id));
    chunk.el.remove();
  }
  function anchor() {
    const top = viewport.getBoundingClientRect().top + viewport.clientTop;
    const chunk = chunks.find(c => c.el.getBoundingClientRect().bottom > top);
    if (!chunk) return null;
    // Only measure within the visible chunk, not every skipped older section.
    const node = Array.from(chunk.el.children).find(el => el.getBoundingClientRect().bottom > top);
    if (!node) return null;
    const id = node.getAttribute('data-coach-paged-id');
    return { id, node, top: node.getBoundingClientRect().top };
  }
  function restore(a) {
    if (!a || a.id === null) return;
    const row = mounted.get(a.id);
    if (row?.isConnected) viewport.scrollTop += row.getBoundingClientRect().top - a.top;
  }
  function reset(start, end) {
    mounted.clear(); chunks = []; root.replaceChildren();
    for (let i = start; i < end; i += batchSize) {
      const chunk = makeChunk(i, Math.min(end, i + batchSize));
      chunks.push(chunk); root.append(chunk.el);
    }
    syncVisibility();
  }
  /** @param {Iterable<CoachItem>} next @param {{follow?:boolean}} [options] */
  function setItems(next, options = {}) {
    const a = options.follow === false ? anchor() : null;
    const previousTop = viewport.scrollTop;
    items = Array.from(next);
    indices.clear();
    items.forEach((item, i) => indices.set(key(item.id), i));
    reset(Math.max(0, items.length - batchSize), items.length);
    if (options.follow !== false) stick();
    else if (a && a.id !== null && mounted.has(a.id)) restore(a);
    else viewport.scrollTop = previousTop;
  }
  function loadOlder() {
    const edge = chunks[0]?.start ?? 0;
    if (!edge) return false;
    const a = anchor(), tail = chunks.at(-1);
    if (chunks.length >= maxChunks && a && tail?.el.contains(a.node)) return false;
    const chunk = makeChunk(Math.max(0, edge - batchSize), edge);
    chunks.unshift(chunk); root.prepend(chunk.el);
    if (chunks.length > maxChunks) { const removed = chunks.pop(); if (removed) removeChunk(removed); }
    syncVisibility();
    restore(a);
    return true;
  }
  function loadNewer() {
    const edge = chunks.at(-1)?.end ?? 0;
    if (edge >= items.length) return false;
    const a = anchor();
    if (chunks.length >= maxChunks && a && chunks[0].el.contains(a.node)) return false;
    const chunk = makeChunk(edge, Math.min(items.length, edge + batchSize));
    chunks.push(chunk); root.append(chunk.el);
    if (chunks.length > maxChunks) { const removed = chunks.shift(); if (removed) removeChunk(removed); }
    syncVisibility();
    restore(a);
    return true;
  }
  /** Insert an older repository page (oldest to newest); overlapping IDs are not duplicated.
   * @param {Iterable<CoachItem>} previous
   */
  function prepend(previous) {
    const known = new Set(indices.keys()), novelty = [];
    for (const item of previous) {
      const id = key(item.id);
      if (known.has(id)) continue;
      known.add(id); novelty.push(item);
    }
    if (novelty.length) {
      items = novelty.concat(items);
      indices.clear();
      items.forEach((item, i) => indices.set(key(item.id), i));
      if (!chunks.length) {
        reset(0, Math.min(batchSize, items.length));
        return true;
      }
      for (const chunk of chunks) {
        chunk.start += novelty.length;
        chunk.end += novelty.length;
      }
    }
    return loadOlder();
  }
  /**
   * @param {Iterable<CoachItem>} next
   * @param {{follow?: boolean}} [options]
   */
  function append(next, options = {}) {
    const revealNewer = options.follow === false;
    const before = chunks.at(-1)?.end ?? 0;
    const follow = !revealNewer && follows(), a = follow ? null : anchor();
    for (const item of next) {
      const id = key(item.id);
      if (indices.has(id)) continue;
      const index = items.length;
      indices.set(id, index); items.push(item);
      const last = chunks.at(-1);
      // A history window does not mount the intervening newer transcript.
      if ((!last && index > 0) || (last && last.end !== index)) continue;
      if (last && chunks.length >= maxChunks && last.end - last.start >= batchSize &&
        !follow && a && chunks[0].el.contains(a.node)) continue;
      if (!last || last.end - last.start >= batchSize) {
        const chunk = makeChunk(index, index + 1);
        chunks.push(chunk); root.append(chunk.el);
        if (chunks.length > maxChunks) { const removed = chunks.shift(); if (removed) removeChunk(removed); }
      } else {
        addRow(last, index); ++last.end;
      }
    }
    syncVisibility();
    if (follow) stick(); else restore(a);
    // Repository paging may return IDs already known but outside the DOM window.
    if (revealNewer && before === (chunks.at(-1)?.end ?? 0)) loadNewer();
  }
  /** @param {CoachItem} item */
  function update(item) {
    const id = key(item.id), index = indices.get(id);
    if (index === undefined) return false;
    const prev = items[index];
    items[index] = item;
    const oldNode = mounted.get(id);
    if (!oldNode) return true;
    const follow = follows(), a = follow ? null : anchor();
    if (!patchRow || patchRow(oldNode, item, prev) === false) {
      const node = renderRow(item);
      oldNode.replaceWith(node);
      node.setAttribute('data-coach-paged-id', id);
      mounted.set(id, node);
    }
    if (follow) stick(); else restore(a);
    return true;
  }
  function jumpTo(id) {
    const normalized = key(id), index = indices.get(normalized);
    if (index === undefined) return false;
    if (!mounted.has(normalized)) {
      const start = Math.max(0, Math.min(index - Math.floor(batchSize / 3), items.length - batchSize));
      reset(start, Math.min(items.length, start + batchSize));
    }
    const node = mounted.get(normalized);
    // Force the target section to be measured even when it was skipped.
    const chunk = node?.parentElement;
    if (!chunk) return false;
    chunk.style.contentVisibility = 'visible';
    viewport.scrollTop += node.getBoundingClientRect().top - viewport.getBoundingClientRect().top - viewport.clientTop;
    syncVisibility();
    return true;
  }
  function destroy() {
    root.remove(); viewport.style.overflowAnchor = previousAnchor;
    items = []; chunks = []; mounted.clear(); indices.clear();
  }
  function getState() {
    const start = chunks[0]?.start ?? 0, end = chunks.at(-1)?.end ?? 0;
    return { start, end, total: items.length, mounted: mounted.size,
      firstId: end > start ? items[start].id : null, lastId: end > start ? items[end - 1].id : null,
      hasOlder: start > 0, hasNewer: end < items.length };
  }
  return { setItems, prepend, append, update, loadOlder, loadNewer, jumpTo, destroy, getState,
    getMountedNode: id => mounted.get(key(id)) ?? null };
}

