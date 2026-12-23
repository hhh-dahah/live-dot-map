const tourCopy = {
  welcome: '欢迎来到活点地图',
  intro: '把目标、尝试和结果画在一张图上。',
  start: '跟着做一遍',
  direct: '直接开始',
  login: '已有账号，登录',
  practice: '练习地图',
  localHelp: '本机帮助',
  example: '练习目标',
  exampleEdge: '练习方案',
  next: '下一步',
  back: '上一步',
  skip: '跳过',
  exit: '退出练习',
  help: '帮我做这一步',
  ok: '已完成',
  done: '学会了，开始你的第一张地图',
  create: '新建地图',
  loginCreate: '登录并新建',
  noLogin: '先不登录，直接用',
  saved: '以后可以在这里查看保存状态。练习不会保存。',
  concepts: [
    ['项目，是你要做的一件事', '比如做一个网站、写一篇论文。'],
    ['地图，是这件事的记忆', '目标、试过的方案和结果，都画在上面。'],
  ],
  steps: [
    ['拖动空白处，看看四周', '选手掌工具，按住左键拖动。平时也可以滚轮平移。', '单指拖动空白处，双指开合可以缩放。', 'pan'],
    ['添加一个目标', '选节点工具，再点击空白处。', '点节点工具，再轻点空白处。', 'tap'],
    ['从目标拉出一条方案线', '选方案线工具，从高亮目标拖到空白处。', '选方案线工具，从目标拖到空白处，也可长按目标新建方案线。', 'line'],
    ['标记这次尝试成功还是失败', '在详情中点击成功或失败。', '点详情里的成功或失败。', 'tap'],
    ['保存在哪里看', '点击顶栏的练习状态。', '轻点顶栏的练习状态。', 'tap'],
  ],
};

const TOUR_SEEN = 'dotmap-tour-seen:v1';
function hasSeenTour(){
  try { return localStorage.getItem(TOUR_SEEN) === '1'; } catch { return false; }
}
function markTourSeen(){
  try { localStorage.setItem(TOUR_SEEN, '1'); } catch { /* 隐私模式 */ }
}
function tourEntry(){
  const url = new URL(location.href);
  const cloud = url.searchParams.get('cloud');
  url.search = ''; url.hash = '';
  if (cloud) url.searchParams.set('cloud', cloud);
  const practice = new URL(url);
  practice.search = 'tour=1';
  if (location.protocol !== 'file:' && url.pathname === '/app.html'){
    practice.searchParams.set('next', url.pathname + url.search);
  }
  return practice;
}

function tourGraph(){
  return `<svg class="tour-graph" viewBox="0 0 180 58" aria-hidden="true">
    <path d="M35 37Q87 37 139 20" pathLength="1"/>
    <circle cx="35" cy="37" r="8"/><circle cx="139" cy="20" r="8"/>
  </svg>`;
}
function tourGesture(kind, touch){
  const pointer = touch
    ? '<circle cx="26" cy="28" r="9"/><circle cx="26" cy="28" r="2" fill="currentColor"/>'
    : '<path d="M24 20l16 12-8 1-4 7z" fill="var(--bg)"/>';
  const motion = kind === 'tap' ? ''
    : '<path class="tour-gesture-track" d="M26 28h43m-5-4 5 4-5 4"/>';
  const alternate = kind === 'pan'
    ? touch
      ? '<svg class="tour-gesture" viewBox="0 0 96 56"><circle class="tour-pinch-left" cx="36" cy="28" r="8"/><circle class="tour-pinch-right" cx="60" cy="28" r="8"/></svg>'
      : '<svg class="tour-gesture" viewBox="0 0 96 56"><rect x="34" y="8" width="28" height="40" rx="13"/><path class="tour-wheel" d="M48 16v8"/></svg>'
    : touch && kind === 'line'
      ? '<svg class="tour-gesture" viewBox="0 0 96 56"><circle cx="48" cy="28" r="8"/><circle class="tour-hold" cx="48" cy="28" r="16"/></svg>'
      : '';
  return `<svg class="tour-gesture ${kind}" viewBox="0 0 96 56">
    ${motion}<g class="tour-pointer">${pointer}</g>
  </svg>${alternate}`;
}
function showGuide(manual){
  const url = tourEntry();
  if (manual){
    markTourSeen();
    window.open(url.href, '_blank', 'noopener');
    return;
  }
  if ($('#tour-welcome')) return;
  window.LiveDotUI?.closeStatus?.();
  const card = document.createElement('dialog');
  card.id = 'tour-welcome'; card.className = 'tour-card';
  card.setAttribute('aria-labelledby', 'tour-welcome-title');
  card.innerHTML = `${tourGraph()}<h2 id="tour-welcome-title">${tourCopy.welcome}</h2><p>${tourCopy.intro}</p>
    <div class="tour-actions"><a data-action="start" class="tour-primary" autofocus>${tourCopy.start}</a>
    <button data-action="direct">${tourCopy.direct}</button><a data-action="login">${tourCopy.login}</a></div>`;
  card.querySelector('[data-action=start]').href = url.href;
  card.querySelector('[data-action=login]').href = LiveDotCloud.loginUrl('/cloud/#/maps');
  card.querySelector('[data-action=direct]').onclick = () => card.close();
  card.addEventListener('close', () => { markTourSeen(); card.remove(); });
  card.addEventListener('click', ev => { if (ev.target.closest('a')) markTourSeen(); });
  document.body.append(card);
  card.showModal();
}

let practicePanFinished = () => {};
let practiceCanHold = () => false;

function tourConceptArt(project){
  return `<svg class="tour-concept-art" viewBox="0 0 320 166" role="img"
    aria-label="${project ? '做一个网站的项目卡，里面是一张地图' : '目标节点连着两条方案线，实线方案成功，虚线方案失败'}">
    <rect class="concept-canvas" x="1" y="1" width="318" height="164" rx="12"/>
    ${project ? `<path class="concept-divider" d="M1 35h318"/>
      <path class="concept-folder" d="M14 15h6l2 2h7v10H14z"/>
      <text class="concept-project-name" x="38" y="24">做一个网站</text>` : ''}
    <g transform="${project ? 'translate(32 36) scale(.8)' : 'translate(0 8)'}">
      <path class="concept-success" d="M88 62Q132 34 182 34"/>
      <path class="concept-failed concept-dashed" d="M88 86Q132 114 182 114"/>
      <path class="concept-success" d="m177 30 5 4-5 4"/>
      <path class="concept-failed" d="m177 110 5 4-5 4"/>
      <circle class="concept-node" cx="62" cy="74" r="29"/>
      <text x="62" y="74" class="concept-goal">目标</text>
      <circle class="concept-success concept-end" cx="199" cy="34" r="12"/>
      <path class="concept-success" d="m194 34 3 3 6-6"/>
      <circle class="concept-failed concept-end" cx="199" cy="114" r="12"/>
      <path class="concept-failed" d="m195 110 8 8m0-8-8 8"/>
      <text x="222" y="34" class="concept-status">方案成功</text>
      <text x="222" y="114" class="concept-status">方案失败</text>
    </g>
  </svg>`;
}

function showTourConcepts(begin, exit){
  const card = document.createElement('dialog');
  card.id = 'tour-concept';
  card.className = 'tour-card';
  card.setAttribute('aria-labelledby', 'tour-concept-title');
  card.setAttribute('aria-describedby', 'tour-concept-desc');
  card.innerHTML = `<div class="tour-concept-picture"></div>
    <h2 id="tour-concept-title" tabindex="-1" autofocus></h2>
    <p id="tour-concept-desc"></p>
    <div class="tour-actions">
      <button type="button" data-action="back">${tourCopy.back}</button>
      <button type="button" data-action="skip">${tourCopy.skip}</button>
      <button type="button" data-action="next" class="tour-primary">${tourCopy.next}</button>
    </div>`;
  const title = card.querySelector('h2');
  const desc = card.querySelector('p');
  const picture = card.querySelector('.tour-concept-picture');
  const back = card.querySelector('[data-action=back]');
  let index = 0;
  function showConcept(page){
    index = page;
    const copy = tourCopy.concepts[index];
    title.textContent = copy[0];
    desc.textContent = copy[1];
    picture.innerHTML = tourConceptArt(index === 0);
    back.disabled = index === 0;
    title.focus({preventScroll:true});
  }
  function beginPractice(){
    card.close();
    card.remove();
    begin();
  }
  back.onclick = () => showConcept(0);
  card.querySelector('[data-action=skip]').onclick = beginPractice;
  card.querySelector('[data-action=next]').onclick = () => {
    if (index === 0) showConcept(1);
    else beginPractice();
  };
  card.addEventListener('cancel', event => {
    event.preventDefault();
    exit();
  });
  showConcept(0);
  document.body.append(card);
  card.showModal();
}

function startPracticeTour(){
  const online = window.LiveDotEnv.isOnline();
  const rawNext = new URLSearchParams(location.search).get('next');
  const cleanEntry = new URL(location.href);
  cleanEntry.search = ''; cleanEntry.hash = '';
  const validated = LiveDotCloud.safeNextPath(rawNext || cleanEntry.pathname);
  const destination = new URL(validated, location.href);
  const exit = () => location.replace(location.protocol === 'file:' || destination.searchParams.has('tour')
    ? cleanEntry.href : destination.href);
  markTourSeen();
  showTourConcepts(() => startPracticeSteps(online, cleanEntry, exit), exit);
}

function startPracticeSteps(online, cleanEntry, exit){
  S = blankMapState();
  S.name = tourCopy.practice;
  const example = {id:'n1', num:'01', name:tourCopy.example, type:'目标', kind:'goal', route:'r1', x:0, y:0, r:34};
  const exampleEdge = {id:'e1', from:example.id, to:null, name:tourCopy.exampleEdge, status:'pending', route:'r1', dx:110, dy:30};
  S.nodes.push(example); S.edges.push(exampleEdge); S.nextNum++; S.nextEdge++;
  applyName(); syncBadge(); render();

  const root = document.createElement('div');
  root.id = 'practice-tour';
  root.innerHTML = `<div class="tour-shade" aria-hidden="true">
    <svg><path fill-rule="evenodd"/></svg><div class="tour-outline"></div>
  </div><section class="tour-card tour-step" aria-labelledby="tour-title">
    <div class="tour-step-header"><span id="tour-progress"></span>
      <button type="button" data-action="exit">${tourCopy.exit}</button></div>
    <div class="tour-instruction" aria-live="polite" aria-atomic="true">
      <h2 id="tour-title" tabindex="-1"></h2><p></p>
    </div><div class="tour-art" aria-hidden="true"></div>
    <div class="tour-actions">
      <button type="button" data-action="back">${tourCopy.back}</button>
      <button type="button" data-action="skip">${tourCopy.skip}</button>
      <button type="button" data-action="help" class="tour-primary" hidden>${tourCopy.help}</button>
    </div></section>`;
  document.body.append(root);
  const card = root.querySelector('.tour-card');
  const title = root.querySelector('h2');
  const desc = root.querySelector('p');
  const get = action => root.querySelector(`[data-action="${action}"]`);
  const shape = root.querySelector('.tour-shade path');
  const outline = root.querySelector('.tour-outline');
  const panel = $('#panel');
  const toolbar = $('#toolbar');
  const label = $('#sync-label');
  const zoom = $('#zoombar');
  for (const el of document.body.children){
    if (!el.matches('#viewport,#topbar,#panel,#zoombar,#menu,#practice-tour,#crosshair,#toast,#tool-hint,script')) el.inert = true;
  }
  for (const el of $('#project-pill').querySelectorAll('button')){
    if (el !== label) el.inert = true;
  }
  let step = 0, done = false, advancing = false, frame = 0, timer = 0, assist = 0;
  let targetNode = example, targetEdge = exampleEdge, baseline, startStatus;
  const nodeTarget = () => world.querySelector(`.node[data-id="${CSS.escape(targetNode.id)}"]`);
  const canvasBox = () => {
    const top = Math.max($('#project-pill').getBoundingClientRect().bottom, toolbar.getBoundingClientRect().bottom) + 10;
    const bottom = isSheetLayout() ? Math.min(card.getBoundingClientRect().top, zoom.getBoundingClientRect().top) - 8 : innerHeight - 70;
    const right = !isSheetLayout() && step !== 3 ? card.getBoundingClientRect().left - 12 : innerWidth - 8;
    return {left:8, top, right, bottom};
  };
  function centerTarget(){
    const b = canvasBox(), n = step === 2 ? targetNode : example;
    S.view = {k:1, x:(b.left+b.right)/2 - n.x, y:(b.top+b.bottom)/2 - n.y};
    applyView();
  }
  function refresh(){
    frame = 0;
    if (done) return;
    if (!advancing){
      if (step === 1){
        const created = S.nodes.find(n => !baseline.has(n.id));
        if (created){ targetNode = created; checked(); }
      }
      if (step === 2 && !drag && !touchState.g){
        const created = S.edges.find(e => !baseline.has(e.id) && e.from === targetNode.id);
        if (created){ targetEdge = created; checked(); }
      }
      if (step === 3 && targetEdge.status !== startStatus && targetEdge.status !== 'pending') checked();
    }
    const canvas = canvasBox();
    let target;
    let area = false;
    if (step === 0){
      target = isPhoneScreen() || S.tool === 'hand' ? canvas : toolbar.querySelector('[data-tool=hand]');
      area = target === canvas;
    } else if (step === 1){
      target = S.tool === 'node' ? canvas : toolbar.querySelector('[data-tool=node]');
      area = target === canvas;
    } else if (step === 2){
      target = S.tool === 'edge' ? nodeTarget() : toolbar.querySelector('[data-tool=edge]');
    } else if (step === 3){
      target = panel.querySelector('.seg[data-edge]');
    } else target = label;
    const r = target?.getBoundingClientRect?.() || target;
    if (!r || r.bottom <= r.top || r.right <= r.left){
      if (!advancing) go(step + 1);
      return;
    }
    const pad = area ? 0 : 5;
    const l = Math.max(0,r.left-pad), t = Math.max(0,r.top-pad), w = Math.min(innerWidth,r.right+pad)-l, h = Math.min(innerHeight,r.bottom+pad)-t;
    if ((w <= 0 || h <= 0) && !drag && !touchState.g && !advancing){
      go(step + 1);
      return;
    }
    shape.setAttribute('d', `M0 0H${innerWidth}V${innerHeight}H0Z${w > 0 && h > 0 ? `M${l} ${t}h${w}v${h}h${-w}Z` : ''}`);
    outline.hidden = area || w <= 0 || h <= 0;
    if (!outline.hidden) Object.assign(outline.style, {left:`${l}px`,top:`${t}px`,width:`${w}px`,height:`${h}px`});
  }
  function queue(){
    if (!done && !frame) frame = requestAnimationFrame(refresh);
  }
  function updateLayout(){
    const touch = isPhoneScreen();
    if (!advancing){
      root.querySelector('.tour-art').innerHTML = tourGesture(tourCopy.steps[step][3], touch);
      desc.textContent = tourCopy.steps[step][touch ? 2 : 1];
    }
    document.documentElement.style.setProperty('--tour-card-height', `${Math.ceil(innerHeight-card.getBoundingClientRect().top)}px`);
  }
  function checked(){
    if (done || advancing) return;
    advancing = true;
    clearTimeout(assist);
    get('help').hidden = true;
    desc.textContent = step === 4 ? tourCopy.saved : tourCopy.ok;
    root.querySelector('.tour-art').innerHTML = '<svg class="tour-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
    timer = setTimeout(() => go(step + 1), step === 4 ? 1000 : 420);
  }
  function go(next){
    clearTimeout(timer); clearTimeout(assist);
    if (next >= tourCopy.steps.length){ finish(); return; }
    step = Math.max(0,next); advancing = false;
    closeMenu(); closePopover();
    root.dataset.step = document.body.dataset.tourStep = String(step + 1);
    get('back').disabled = step === 0;
    get('help').hidden = true;
    root.querySelector('#tour-progress').textContent = `${step + 1} / ${tourCopy.steps.length}`;
    title.textContent = tourCopy.steps[step][0];
    setTool('select');
    if (!S.nodes.includes(targetNode)) targetNode = example;
    if (!S.edges.includes(targetEdge)) targetEdge = exampleEdge;
    if (step === 1) baseline = new Set(S.nodes.map(n => n.id));
    if (step === 2) baseline = new Set(S.edges.map(e => e.id));
    if (step === 3){
      startStatus = targetEdge.status;
      select('edge', targetEdge.id);
    } else select(null);
    viewport.inert = step > 2;
    panel.inert = step !== 3;
    label.inert = step !== 4;
    zoom.inert = step > 2;
    const tool = ['hand','node','edge'][step];
    for (const b of toolbar.querySelectorAll('button')) b.inert = b.dataset.tool !== tool;
    updateLayout();
    if (step === 0 || step === 2) centerTarget();
    title.focus({preventScroll:true});
    assist = setTimeout(() => { get('help').hidden = false; updateLayout(); queue(); }, 5500);
    queue();
  }
  async function finish(){
    done = true;
    for (const el of [viewport, $('#topbar'), panel, zoom]) el.inert = true;
    closeMenu();
    document.body.dataset.tourStep = 'done';
    root.querySelector('.tour-shade').remove();
    root.classList.add('tour-complete');
    card.innerHTML = `${tourGraph()}<h2 tabindex="-1">${tourCopy.done}</h2><div class="tour-actions">
      ${online ? '<a class="tour-primary" data-action="account" hidden></a>' : ''}
      <a data-action="local">${online ? tourCopy.noLogin : tourCopy.create}</a></div>`;
    card.querySelector('h2').focus();
    const local = card.querySelector('[data-action=local]');
    local.href = online ? cleanEntry.href : new URL('?blank=1', cleanEntry).href;
    if (!online) return;
    const auth = card.querySelector('[data-action=account]');
    let signedIn = false;
    try{
      const response = await fetch('/api/auth/me', {credentials:'same-origin', signal:AbortSignal.timeout(3500)});
      signedIn = response.ok;
    } catch { /* 网络不可用时仍可打开本机画布 */ }
    const maps = '/cloud/#/maps?new=1';
    auth.href = signedIn ? maps : LiveDotCloud.loginUrl(maps);
    auth.addEventListener('click', () => {
      try { sessionStorage.setItem('dotmap-tour-create', String(Date.now())); }
      catch { /* 没有会话存储时仍能打开地图列表 */ }
    });
    auth.textContent = signedIn ? tourCopy.create : tourCopy.loginCreate;
    auth.hidden = false;
    local.hidden = signedIn;
  }
  function help(){
    const b = canvasBox();
    const w = toWorld((b.left+b.right)/2 + 65, (b.top+b.bottom)/2 - 24);
    if (step === 0){ S.view.x += 44; applyView(); checked(); }
    else if (step === 1){ pushHistory(); addNodeAt(w.x,w.y); }
    else if (step === 2){ pushHistory(); addEdge(targetNode.id,null,{x:targetNode.x+100,y:targetNode.y+38}); }
    else if (step === 3){ setEdgeStatus(targetEdge, startStatus === 'success' ? 'failed' : 'success'); }
    else label.click();
    queue();
  }
  get('exit').onclick = exit;
  get('back').onclick = () => go(step - 1);
  get('skip').onclick = () => go(step + 1);
  get('help').onclick = help;
  label.addEventListener('click', () => { if (step === 4) checked(); });
  practicePanFinished = () => { if (step === 0) checked(); };
  practiceCanHold = node => !done && step === 2 && !advancing && node === targetNode;

  window.addEventListener('keydown', ev => {
    if (ev.key === 'Escape'){ ev.preventDefault(); ev.stopImmediatePropagation(); exit(); return; }
    if (ev.key === 'Tab'){
      const controls = [...document.querySelectorAll('#practice-tour :is(button,a[href]),#toolbar button,#sync-label,#zoombar button,#panel [data-status],#menu.on button')]
        .filter(el => !el.disabled && !el.closest('[inert]') && el.getClientRects().length);
      const index = controls.indexOf(document.activeElement);
      if (controls.length){
        ev.preventDefault();
        controls[index < 0 ? (ev.shiftKey ? controls.length-1 : 0) : (index + controls.length + (ev.shiftKey ? -1 : 1)) % controls.length].focus();
      }
    }
    ev.stopImmediatePropagation();
  }, true);
  addEventListener('resize', () => {
    if (done) return;
    updateLayout();
    if (step === 2) centerTarget();
    queue();
  });
  for (const event of ['click','pointermove','pointerup','wheel']) addEventListener(event, queue);
  const observer = new MutationObserver(queue);
  observer.observe(world,{subtree:true,childList:true,attributes:true});
  observer.observe(panel,{subtree:true,childList:true,attributes:true});
  go(0);
}
