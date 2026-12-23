/* ---------- 触屏手势与手机适配 ---------- */
const touchState = { pts:new Map(), g:null, lastPointer:'', menuWasOpen:false, viewTouched:false, docKey:null };

const TOUCH_SLOP = 10, LONG_PRESS_MS = 500, TOUCH_HIT_R = 22;
const TOUCH_UI = '.chrome,#panel,#popover,.menu,.inline-edit';

function isTouchUI(){ return touchState.lastPointer === 'touch'; }
const phoneMedia = matchMedia('(pointer:coarse) and (max-width:940px), (pointer:coarse) and (max-height:500px)');
function isPhoneScreen(){ return phoneMedia.matches; }
function isSheetLayout(){ return matchMedia('(max-width:680px), (pointer:coarse) and (max-width:940px) and (max-height:500px)').matches; }
function syncTouchStatusFocus(){
  const dot = $('#sync-dot');
  if (!dot) return;
  dot.tabIndex = isPhoneScreen() ? -1 : 0;
  if (isPhoneScreen()) dot.setAttribute('aria-hidden', 'true');
  else dot.removeAttribute('aria-hidden');
}
phoneMedia.addEventListener('change', syncTouchStatusFocus);

/* ----- 视野 ----- */
function phoneFitArea(){
  const { left, right, bottom:barBottom } = $('#topbar').getBoundingClientRect();
  const top = Math.max(barBottom, $('#cloud-bar')?.getBoundingClientRect().bottom || 0) + 8;
  const bottom = $('#zoombar').getBoundingClientRect().top - touchZoomY - 8;
  return { l:left, t:top, w:Math.max(1, right - left), h:Math.max(1, bottom - top) };
}
/* 手机打开地图时不沿用文档里(通常是桌面存下的)视野;用户自己动过画布后,同一张图重载保留其视野。 */
function applyPhoneView(previous, source, doc){
  if (!isPhoneScreen()) return false;
  const key = JSON.stringify([source, doc.mapId, doc.mapDir, location.search]);
  const reload = key === touchState.docKey && (source === 'cloud' || source === 'bridge');
  if (reload && touchState.viewTouched && previous){ S.view = previous; applyView(); }
  else { touchState.viewTouched = false; fitView(); }
  touchState.docKey = key;
  return true;
}
function markViewTouched(){ touchState.viewTouched = true; }

let touchZoomFrame = 0, touchZoomX = 0, touchZoomY = 0;
function queueTouchZoomPlacement(){
  if (practiceMode || touchZoomFrame || (!isSheetLayout() && !touchZoomX && !touchZoomY)) return;
  touchZoomFrame = requestAnimationFrame(() => {
    touchZoomFrame = 0;
    const bar = $('#zoombar'), topbar = $('#topbar').getBoundingClientRect();
    const node = isSheetLayout() && S.sel?.kind === 'node'
      ? world.querySelector(`.node[data-id="${CSS.escape(S.sel.id)}"]`)?.getBoundingClientRect() : null;
    let dx = 0, dy = 0;
    if (node){
      const r = bar.getBoundingClientRect();
      const l = r.left - touchZoomX, t = r.top - touchZoomY, w = r.width, h = r.height;
      const gap = 6;
      const right = Math.max(l, topbar.right - w);
      const overlaps = (x,y) => x < node.right + gap && x+w > node.left-gap && y < node.bottom+gap && y+h > node.top-gap;
      if (overlaps(l,t)){
        const above = node.top - h - gap;
        const below = node.bottom + gap;
        const minTop = topbar.bottom + gap;
        const position = [[right,t],[l,above],[l,below]]
          .find(([x,y]) => y >= minTop && y <= t && !overlaps(x,y));
        if (position) [dx,dy] = [position[0] - l, position[1] - t];
        else [dx,dy] = [right - l, Math.min(0,minTop - t)];
      }
    }
    if (dx !== touchZoomX || dy !== touchZoomY){
      touchZoomX = dx; touchZoomY = dy;
      bar.style.translate = `${dx}px ${dy}px`;
    }
  });
}

function placeTouchMenu(x, y){
  const { left, right, bottom } = $('#topbar').getBoundingClientRect();
  const top = Math.max(8, bottom + 6);
  menu.style.maxWidth = Math.max(180, right - left) + 'px';
  menu.style.maxHeight = Math.max(44, innerHeight - top - 12) + 'px';
  menu.style.left = Math.max(left, Math.min(x, right - menu.offsetWidth)) + 'px';
  menu.style.top = Math.max(top, Math.min(y, innerHeight - menu.offsetHeight - 12)) + 'px';
}

/* ----- 命中 ----- */
function touchHit(target, x, y){
  const nodeEl = target.closest('.node');
  const node = nodeEl && nodeById(nodeEl.dataset.id);
  if (node) return { kind:'node', obj:node };
  const annEl = target.closest('.ann');
  if (annEl) return { kind:'ann', obj:S.anns.find(a => a.id === annEl.dataset.ann) };
  // 缩小后节点在屏幕上不足 44px,按屏幕距离补足命中区
  let best = null, bestD = Infinity;
  for (const el of world.querySelectorAll('.node')){
    const n = nodeById(el.dataset.id); if (!n || n.archived || n.shelved) continue;
    const d = Math.hypot(n.x * S.view.k + S.view.x - x, n.y * S.view.k + S.view.y - y);
    if (Math.max(Math.abs(n.x * S.view.k + S.view.x - x), Math.abs(n.y * S.view.k + S.view.y - y)) <= TOUCH_HIT_R && d < bestD){ best = n; bestD = d; }
  }
  if (best) return { kind:'node', obj:best };
  const edgeEl = target.closest('[data-edge]');
  const edge = edgeEl && edgeById(edgeEl.dataset.edge);
  return edge ? { kind:'edge', obj:edge } : { kind:'canvas', obj:null };
}

/* ----- 手势 ----- */
function newDanglingEdge(from){
  const count = S.edges.filter(o => o.from === from.id).length + 1;
  const id = 'e' + S.nextEdge;
  return { id, from:from.id, to:null, name:`方案${count}`, status:'pending', route:from.route, md:mdPath('routes', id), dx:0, dy:0 };
}
function addDanglingEdge(from){
  const e = newDanglingEdge(from);
  const ang = avoidAngleDeg(Math.atan2(40, 150) * 180 / Math.PI, e) * Math.PI / 180;
  const len = Math.hypot(150, 40);
  e.dx = len * Math.cos(ang); e.dy = len * Math.sin(ang);
  pushHistory();
  S.nextEdge++;
  S.edges.push(e); select('edge', e.id);
}
function panGesture(id, x, y){
  return { type:'pan', id, sx:x, sy:y, ox:S.view.x, oy:S.view.y };
}
function startTouchDrag(g){
  const { kind, obj } = g.hit;
  const editable = !IO.readOnly;
  if (editable && kind === 'node' && S.tool === 'edge'){
    const edge = newDanglingEdge(obj);
    Object.assign(g, { type:'edge', edge, from:obj });
  } else if (editable && kind === 'node' && (S.tool === 'select' || S.tool === 'node')){
    Object.assign(g, { type:'node', n:obj, ox:obj.x, oy:obj.y });
  } else if (editable && kind === 'ann' && obj && S.tool === 'select'){
    Object.assign(g, { type:'ann', a:obj, ox:obj.dx || 0, oy:obj.dy || 0 });
  } else {
    Object.assign(g, panGesture(g.id, g.sx, g.sy));
  }
}
function moveTouchGesture(g, x, y){
  const dx = x - g.sx, dy = y - g.sy;
  if (g.type === 'pan'){
    S.view.x = g.ox + dx; S.view.y = g.oy + dy; applyView(); markViewTouched();
  } else if (g.type === 'node'){
    g.after = { x:g.ox + dx / S.view.k, y:g.oy + dy / S.view.k };
    previewTouchDrag(g);
  } else if (g.type === 'ann'){
    g.after = { dx:g.ox + dx / S.view.k, dy:g.oy + dy / S.view.k };
    previewTouchDrag(g);
  } else if (g.type === 'edge'){
    const w = toWorld(x, y);
    g.edge.dx = w.x - g.from.x; g.edge.dy = w.y - g.from.y;
    g.snap = nodeAt(w.x, w.y, g.from.id);
    previewTouchDrag(g);
  }
}
// 预览只在一帧的同步渲染期间生效，避免前一次编辑的保存定时器写入未落定的拖动。
function previewTouchDrag(g){
  if (g.frame) return;
  g.frame = requestAnimationFrame(() => {
    g.frame = 0;
    if (g.type === 'edge'){
      S.edges.push(g.edge); S.drawingEdge = g.edge.id; S.snapTo = g.snap?.id || null;
      try{ renderNow(); } finally {
        S.edges.pop(); edgeIndex.delete(g.edge.id); S.drawingEdge = null; S.snapTo = null;
      }
      return;
    }
    const obj = g.n || g.a;
    const before = Object.fromEntries(Object.keys(g.after).filter(k => k in obj).map(k => [k, obj[k]]));
    Object.assign(obj, g.after);
    try{ renderNow(); } finally {
      for (const k in g.after) if (!(k in before)) delete obj[k];
      Object.assign(obj, before);
    }
  });
}
function stopTouchGesture(g){
  if (!g) return;
  clearTimeout(g.timer);
  cancelAnimationFrame(g.frame);
  if (g.type === 'node' || g.type === 'ann' || g.type === 'edge') renderNow();
}
function commitTouchGesture(g){
  if (IO.readOnly) return;
  if (practiceMode && g.type === 'pan' && Math.hypot(S.view.x - g.ox, S.view.y - g.oy) >= TOUCH_SLOP) practicePanFinished();
  if (g.type === 'node' || g.type === 'ann'){
    if ((g.after.x ?? g.after.dx) === g.ox && (g.after.y ?? g.after.dy) === g.oy) return;
    pushHistory();
    Object.assign(g.n || g.a, g.after); render();
  } else if (g.type === 'edge'){
    const { edge, snap } = g;
    pushHistory();
    S.nextEdge++;
    if (snap){ delete edge.dx; delete edge.dy; edge.to = snap.id; edge.status = 'success'; }
    S.edges.push(edge); select('edge', edge.id);
  }
}
function touchTap(g){
  const { kind, obj } = g.hit;
  const w = toWorld(g.sx, g.sy);
  if (!IO.readOnly && S.tool === 'node' && kind !== 'node'){ pushHistory(); addNodeAt(w.x, w.y); setTool('select'); return; }
  if (!IO.readOnly && S.tool === 'ann'){
    if (kind === 'node' || kind === 'edge'){ select(kind, obj.id); addAnnotation(kind, obj.id); }
    else addAnnotation('canvas', null, w);
    setTool('select'); return;
  }
  if (S.tool === 'edge'){ if (kind === 'node' && !IO.readOnly) addDanglingEdge(obj); return; }
  if (kind === 'node'){ S.selAnn = null; select('node', obj.id, true); }
  else if (kind === 'edge') select('edge', obj.id);
  else if (kind === 'ann' && obj){
    if (!IO.readOnly && S.selAnn === obj.id){ editAnnByTouch(obj); return; }
    S.selAnn = obj.id; S.sel = null; clearMulti(); renderPanel(); render();
  } else {
    S.sel = null; S.selAnn = null; clearMulti(); renderPanel(); render();
  }
}
function touchLongPress(g){
  const { kind, obj } = g.hit;
  g.type = 'done';
  if (practiceMode){
    if (kind === 'node' && practiceCanHold(obj)){
      openMenu(touchMenuItems('node', obj).filter(item => item.id === 'add-edge'), g.sx, g.sy);
    }
    return;
  }
  if (kind === 'node'){ select('node', obj.id); nodeMenu(obj, g.sx, g.sy); }
  else if (kind === 'edge'){ select('edge', obj.id); edgeMenu(obj, g.sx, g.sy); }
  else if (kind === 'ann' && obj && !IO.readOnly){
    openMenu([
      { id:'rename', icon:I.ann, label:'改文字', fn(){ editAnnByTouch(obj); } },
      { id:'del', icon:I.trash, label:'删除', danger:true, fn(){ pushHistory(); S.anns = S.anns.filter(a => a.id !== obj.id); S.selAnn = null; render(); renderPanel(); } }
    ], g.sx, g.sy);
  } else canvasMenu(g.sx, g.sy);
}

/* ----- 改名与快捷操作 ----- */
function editAnnByTouch(a){
  const el = world.querySelector(`.ann[data-ann="${CSS.escape(a.id)}"]`); if (!el) return;
  popInlineEdit(el.getBoundingClientRect(), a.text, v => {
    if (v && v !== a.text){ pushHistory(); a.text = v; }
    render(); renderPanel();
  });
}
function renameByTouch(kind, obj){
  if (kind === 'node'){
    const el = world.querySelector(`.node[data-id="${CSS.escape(obj.id)}"]`);
    if (el) editNodeName(obj, el);
    return;
  }
  const p = bezPt(.5, edgeCurve(obj));
  const x = p.x * S.view.k + S.view.x, y = p.y * S.view.k + S.view.y;
  popInlineEdit({ left:x - 80, top:y - 22, width:160, height:44 }, obj.name, v => {
    if (v && v !== obj.name){ pushHistory(); obj.name = v; obj.md ||= mdPath('routes', obj.id); }
    render(); renderPanel();
  });
}
/* 触屏没有双击和快捷键,右键菜单里补上改名与添加;鼠标打开的菜单保持原样。 */
function touchMenuItems(kind, obj){
  if (!isTouchUI() || IO.readOnly) return [];
  return [
    { id:'rename', icon:I.md, label:'改名', fn(){ renameByTouch(kind, obj); } },
    ...(kind === 'node' ? [{ id:'add-edge', icon:I.route, label:'新建方案线', fn(){ addDanglingEdge(obj); } }] : []),
    { sep:true }
  ];
}
function renderQuickActs(){
  const box = $('#panel-quick-acts'); if (!box) return;
  const sel = S.sel;
  const obj = sel && (sel.kind === 'node' ? nodeById(sel.id) : edgeById(sel.id));
  if (!obj || IO.readOnly){ box.innerHTML = ''; return; }
  const add = sel.kind === 'node' ? ['add-edge', '新建方案线'] : obj.to ? ['add-ann', '添加标注'] : ['add-node', '新建连接节点'];
  box.innerHTML = [['rename', '改名'], add, ['del', '删除']]
    .map(([id, label]) => `<button type="button" data-quick="${id}"${id === 'del' ? ' class="danger"' : ''}>${label}</button>`).join('');
}
function runQuickAct(id){
  const sel = S.sel; if (!sel || IO.readOnly) return;
  const obj = sel.kind === 'node' ? nodeById(sel.id) : edgeById(sel.id); if (!obj) return;
  if (id === 'rename') renameByTouch(sel.kind, obj);
  else if (id === 'add-edge') addDanglingEdge(obj);
  else if (id === 'add-node') createTargetNode(obj);
  else if (id === 'add-ann') addAnnotation(sel.kind, obj.id);
  else if (id === 'del'){
    // 删除语义(悬空边处理等)只维护一份,直接执行菜单里的删除项
    (sel.kind === 'node' ? nodeMenu : edgeMenu)(obj, 0, 0);
    const item = $('#menu')._items.find(i => i.id === 'del');
    closeMenu(); item?.fn();
  }
}

/* ----- 软键盘 ----- */
function keepInputAboveKeyboard(){
  const vv = window.visualViewport; if (!vv || !isPhoneScreen()) return;
  const kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
  document.documentElement.style.setProperty('--kb', kb + 'px');
  const el = document.activeElement;
  if (!el || !el.matches('input, textarea, [contenteditable="true"]')) return;
  if (el.style.position !== 'fixed'){
    const rect = el.getBoundingClientRect();
    if (kb && (rect.bottom > vv.offsetTop + vv.height || rect.top < vv.offsetTop)) el.scrollIntoView({ block:'nearest' });
    return;
  }
  el.dataset.cx ??= parseFloat(el.style.left); el.dataset.cy ??= parseFloat(el.style.top);
  const halfW = el.offsetWidth / 2, halfH = el.offsetHeight / 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  el.style.left = clamp(+el.dataset.cx, vv.offsetLeft + halfW + 8, vv.offsetLeft + vv.width - halfW - 8) + 'px';
  const top = Math.max(vv.offsetTop + 8, $('#topbar').getBoundingClientRect().bottom + 8);
  const bottom = vv.offsetTop + vv.height - halfH - 8;
  el.style.top = Math.min(bottom, Math.max(top + halfH, +el.dataset.cy)) + 'px';
}

function abortTouch(){
  const { pts, g } = touchState;
  stopTouchGesture(g);
  touchState.g = null;
  for (const id of pts.keys()) if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id);
  pts.clear();
}

/* ----- 事件 ----- */
function initTouch(){
  addEventListener('pointerdown', ev => {
    touchState.lastPointer = ev.pointerType;
    // 须早于 document 捕获阶段的关菜单逻辑,才能知道这次点按是不是只为关菜单
    touchState.menuWasOpen = $('#menu').classList.contains('on') || $('#popover').classList.contains('on');
    if (ev.pointerType === 'touch' && !viewport.contains(ev.target) && touchState.pts.size) abortTouch();
  }, true);

  viewport.addEventListener('touchstart', ev => {
    // 阻止浏览器合成的 click/dblclick/contextmenu 和页面滚动
    if (!ev.target.closest(TOUCH_UI)) ev.preventDefault();
  }, { passive:false });

  viewport.addEventListener('pointerdown', ev => {
    if (ev.pointerType !== 'touch' || ev.target.closest(TOUCH_UI)) return;
    const { pts } = touchState;
    if (pts.size >= 2) return;
    const x = ev.clientX, y = ev.clientY;
    const hit = pts.size ? null : touchHit(ev.target, x, y);
    const focused = document.activeElement;
    if (focused?.matches('input, textarea, [contenteditable="true"]')) focused.blur();
    try{ viewport.setPointerCapture(ev.pointerId); }catch{ /* 指针已结束 */ }
    pts.set(ev.pointerId, { x, y });
    if (pts.size === 1){
      const g = { type:'pending', id:ev.pointerId, sx:x, sy:y, hit, menuWasOpen:touchState.menuWasOpen };
      g.timer = setTimeout(() => { if (touchState.g === g && g.type === 'pending') touchLongPress(g); }, LONG_PRESS_MS);
      touchState.g = g;
      return;
    }
    stopTouchGesture(touchState.g);
    closeMenu();
    const [a, b] = [...pts.values()];
    const mid = toWorld((a.x + b.x) / 2, (a.y + b.y) / 2);
    touchState.g = { type:'pinch', d0:Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), k0:S.view.k, wx:mid.x, wy:mid.y };
  });

  viewport.addEventListener('pointermove', ev => {
    const { pts, g } = touchState;
    if (ev.pointerType !== 'touch' || !pts.has(ev.pointerId) || !g) return;
    const x = ev.clientX, y = ev.clientY;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight){
      abortTouch(); return;
    }
    pts.set(ev.pointerId, { x, y });
    if (g.type === 'pinch'){
      const [a, b] = [...pts.values()];
      const k = Math.min(Math.max(2.5, g.k0), Math.max(Math.min(.2, g.k0), g.k0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0));
      S.view = { k, x:(a.x + b.x) / 2 - g.wx * k, y:(a.y + b.y) / 2 - g.wy * k };
      applyView(); markViewTouched();
      return;
    }
    if (g.id !== ev.pointerId || g.type === 'done') return;
    if (g.type === 'pending'){
      if (Math.hypot(x - g.sx, y - g.sy) < TOUCH_SLOP) return;
      clearTimeout(g.timer);
      startTouchDrag(g);
    }
    moveTouchGesture(g, x, y);
  });

  const end = (ev, cancelled) => {
    const { pts } = touchState;
    if (ev.pointerType !== 'touch' || !pts.has(ev.pointerId)) return;
    if (cancelled || ev.clientX < 0 || ev.clientY < 0 || ev.clientX >= innerWidth || ev.clientY >= innerHeight){
      abortTouch(); return;
    }
    pts.delete(ev.pointerId);
    const g = touchState.g;
    if (!g){ return; }
    if (g.type === 'pinch'){
      const rest = [...pts][0];
      // 抬起一指后剩下的手指接着平移,画面不跳
      touchState.g = rest ? panGesture(rest[0], rest[1].x, rest[1].y) : null;
      return;
    }
    if (g.id === ev.pointerId){
      clearTimeout(g.timer);
      if (g.type === 'pending'){ if (!g.menuWasOpen) touchTap(g); }
      else if (g.type !== 'done'){
        moveTouchGesture(g, ev.clientX, ev.clientY); stopTouchGesture(g); commitTouchGesture(g);
      }
      g.type = 'done';
    }
    if (!pts.size) touchState.g = null;
  };
  viewport.addEventListener('pointerup', ev => end(ev, false));
  viewport.addEventListener('pointercancel', ev => end(ev, true));
  viewport.addEventListener('lostpointercapture', ev => end(ev, true));
  addEventListener('blur', abortTouch);
  document.addEventListener('visibilitychange', () => { if (document.hidden) abortTouch(); });

  viewport.addEventListener('wheel', markViewTouched, { passive:true });
  $('#zoombar').addEventListener('click', ev => { if (ev.target.closest('#zoom-in,#zoom-out,#zoom-val')) markViewTouched(); });
  let viewportWidth = innerWidth;
  addEventListener('resize', () => {
    queueTouchZoomPlacement();
    if (innerWidth === viewportWidth) return;
    viewportWidth = innerWidth;
    abortTouch();
    if (isPhoneScreen() && !touchState.viewTouched) fitView();
  });

  $('#panel-quick-acts').addEventListener('click', ev => {
    const b = ev.target.closest('[data-quick]'); if (b) runQuickAct(b.dataset.quick);
  });
  $('#panel-sheet-toggle').addEventListener('click', () => {
    const expanded = $('#panel').classList.toggle('sheet-expanded');
    $('#panel-sheet-toggle').setAttribute('aria-expanded', String(expanded));
    $('#panel-sheet-toggle').setAttribute('aria-label', expanded ? '收起侧栏' : '展开侧栏');
  });
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--sheet-height', $('#panel').offsetHeight + 'px');
    queueTouchZoomPlacement();
  }).observe($('#panel'));
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--topbar-bottom', $('#topbar').getBoundingClientRect().bottom + 'px');
    queueTouchZoomPlacement();
  }).observe($('#topbar'));
  new ResizeObserver(queueTouchZoomPlacement).observe($('#zoombar'));

  window.visualViewport?.addEventListener('resize', keepInputAboveKeyboard);
  window.visualViewport?.addEventListener('scroll', keepInputAboveKeyboard);
  document.addEventListener('focusin', () => { if (isPhoneScreen()) requestAnimationFrame(keepInputAboveKeyboard); });
}
initTouch();
