async function boot(){
  syncBadge();
  if (!hasFS) return;
  let dir = null;
  try{ dir = await idbGet('dotmap-dir'); }catch{}
  if (!dir) return;
  try{
    const p = await dir.queryPermission({ mode:'readwrite' });
    if (p === 'granted') await attachDir(dir);
    else toast('点左上角「选择项目」继续上次项目。');
  }catch{ /* 句柄失效,忽略 */ }
}

/* ---------- 新手引导与三分钟教程 ---------- */
function overlayCard(html, width){
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;z-index:80;background:rgba(27,27,31,.36);display:flex;align-items:center;justify-content:center';
  const card = document.createElement('div');
  card.style.cssText = `background:var(--bg);border-radius:14px;box-shadow:var(--shadow);width:min(${width||520}px,92vw);max-height:84vh;overflow:auto;padding:26px 28px`;
  card.innerHTML = html;
  ov.appendChild(card);
  ov.addEventListener('pointerdown', e => { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
  return ov;
}
const GUIDE_BTN = 'display:block;width:100%;padding:11px 14px;margin-top:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--fg);font:inherit;font-size:14px;text-align:left;cursor:pointer';
async function showFirstMapGuide(){
  let ov = $('#first-map-guide'); if (!ov) return;
  window.LiveDotUI?.closeStatus?.();
  const choices = $('#first-guide-choices'); if (!choices) return;
  const seen = () => { try{ localStorage.setItem('dotmap-guide-seen','1'); }catch{} };
  const close = () => ov.classList.remove('on');
  ov.classList.add('on');
  choices.textContent = '';
  const bridge = window.LiveDotBridge;
  let recent = [];
  if (bridge?.active && typeof bridge.recentProjects === 'function'){
    try { recent = await bridge.recentProjects(); } catch { recent = []; }
  }
  const makeChoice = (key, strong, span) => {
    const b = document.createElement('button');
    b.className = 'choice'; b.dataset.firstChoice = key;
    const s = document.createElement('strong'); s.textContent = strong;
    const p = document.createElement('span'); p.textContent = span;
    b.append(s, p); choices.appendChild(b);
    return b;
  };
  // 第一入口：选择项目…（桥模式：最近项目 + 本机选择器；无桥：连接文件夹）
  if (bridge?.active || hasFS){
    const pickBtn = makeChoice('pick', '选择项目…',
      bridge?.active ? '打开最近项目或本机文件夹，Agent 与你看同一张地图' : '选择项目文件夹，地图自动存进项目');
    pickBtn.onclick = async () => {
      seen();
      if (!bridge?.active){ close(); openProjectFolder(); return; }
      choices.textContent = '';
      if (recent.length){
        const head = document.createElement('div'); head.className = 'mhead'; head.textContent = '最近项目';
        choices.appendChild(head);
        for (const root of recent.slice(0, 6)){
          const b = document.createElement('button'); b.className = 'choice';
          const s = document.createElement('strong'); s.textContent = root.split(/[\\/]/).filter(Boolean).pop() || root;
          const p = document.createElement('span'); p.textContent = root;
          b.append(s, p);
          b.onclick = () => { close(); void switchProjectFlow(root); };
          choices.appendChild(b);
        }
        const sep = document.createElement('div'); sep.className = 'msep';
        choices.appendChild(sep);
      }
      const other = makeChoice('pick-other', '选择其他项目…', '使用本机文件夹选择器');
      other.onclick = () => { close(); void pickProjectFlow(); };
      const back = document.createElement('button'); back.className = 'choice back-choice';
      back.textContent = '← 返回';
      back.onclick = () => { void showFirstMapGuide(); };
      choices.appendChild(back);
    };
  }
  // 第二入口：空白开始
  const blankBtn = makeChoice('blank', '空白开始', '自己添加目标、问题和方案线');
  blankBtn.onclick = () => { seen(); close(); newBlankMap(); };
  // 第三入口：看看简单示例
  const demoBtn = makeChoice('demo', '看看简单示例', '只加载内置示例，不读取你的项目文件');
  demoBtn.onclick = () => { seen(); close(); void loadDemoMap(); };
  // 独立底部入口：登录 / 云端地图（不影响前三项 data-first-choice 顺序）
  let cloudWrap = ov.querySelector('#first-guide-cloud');
  if (!cloudWrap){
    cloudWrap = document.createElement('div');
    cloudWrap.id = 'first-guide-cloud';
    choices.parentElement?.appendChild(cloudWrap);
  }
  cloudWrap.textContent = '';
  const cloudLink = document.createElement('a');
  cloudLink.className = 'choice';
  cloudLink.href = '/cloud/#/maps';
  cloudLink.dataset.cloudEntry = '1';
  const cloudStrong = document.createElement('strong');
  cloudStrong.textContent = '登录 / 云端地图';
  const cloudSpan = document.createElement('span');
  cloudSpan.textContent = '登录后把地图保存在服务器，换设备也能继续';
  cloudLink.append(cloudStrong, cloudSpan);
  cloudLink.addEventListener('click', () => { seen(); });
  cloudWrap.appendChild(cloudLink);
  const help = document.createElement('button');
  help.type = 'button'; help.className = 'choice'; help.textContent = tourCopy.localHelp;
  help.onclick = showLocalHelp;
  cloudWrap.appendChild(help);
}
async function loadDemoMap(){
  if (typeof hasExistingCanvasContent === 'function' && hasExistingCanvasContent() && typeof confirmDialog === 'function'){
    const ok = await confirmDialog({
      title: '打开简单示例',
      body: '当前画布已有内容，打开示例会替换当前内容。\n确认继续吗？',
      confirmLabel: '打开示例',
      cancelLabel: '取消',
      danger: true,
    });
    if (!ok) return;
  }
  IO.sourceDocument = null; IO.sourceVersion = null; IO.readOnly = false; IO.mapFile = null; IO.mapId = null;
  currentMapDir = '.live-dot-map';
  S = seed(); undoStack = []; redoStack = [];
  applyName(); render(); fitView(); syncBadge(); toast('已加载简单示例（不会读取项目文件）');
}
function showLocalHelp(){
  const ov = overlayCard(`
    <div style="font-size:16px;font-weight:700">${tourCopy.localHelp}</div>
    <ol style="margin:14px 0 0;padding-left:20px;font-size:13px;line-height:1.9;color:var(--fg)">
      <li><b>画布</b>：滚轮平移，Ctrl / ⌘ 加滚轮缩放，空格或中键拖拽平移。快捷键 V 选择、N 建节点、L 拉方案线、M 加便签。</li>
      <li><b>节点与方案</b>：节点只写目标/问题/结果；每一次尝试是一条方案线——绿=成功，红=失败，灰=待验证。成功了顺手打个分（0–100），以后一眼看出哪条最值。</li>
      <li><b>文件夹即存档</b>：选择项目后，改动自动存进项目，详情写在 Markdown 里。不用的方案可以归档——只是淡出，不删数据。</li>
      <li><b>Agent 接入</b>：把 <span class="mono">agent-kit/AGENTS.snippet.md</span> 的内容追加到项目 AGENTS.md，Agent 每次会话开始就会先读地图、主动汇报「等你判断的清单」。</li>
      <li><b>安全边界</b>：Agent 只能读写当前项目文件夹；删除节点与方案线前会先问你。</li>
    </ol>
    <p style="margin-top:12px;color:var(--muted)">本地模式下文件都在你自己的文件夹里，不上传；云端地图会保存在服务器。</p>
    <button data-g="done" style="${GUIDE_BTN};text-align:center;font-weight:600;border-color:var(--accent)">开始用</button>
  `, 520);
  ov.querySelector('[data-g="done"]').onclick = () => ov.remove();
}

/* ---------- 启动 ---------- */
// PWA:注册 service worker(file:// 双击打开时自动跳过)
// 本地桥 loopback 页面不注册：SW 会拦截 /api/v1/*（Firefox 的 EventSource 尤其受影响），
// 且本地协作页面的应用壳应始终来自当前桥版本，不需要离线缓存。
if (!practiceMode && 'serviceWorker' in navigator && window.LiveDotEnv?.isOnline?.()){
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
const q = new URLSearchParams(location.search);
if (q.get('blank') === '1' || q.get('empty') === '1'){
  // 空画布:工具可用,无中央输入
  S.nodes = []; S.edges = []; S.anns = []; S.routes = [{id:'r1', name:'主路线', source:null, main:true, createdAt:today(), updatedAt:today()}];
}
if (q.get('demo') === '1'){
  S = seed();
}
if (!practiceMode && q.get('stress')){
  // 性能压测:?stress=N 生成 N 节点 + 2N 方案线(只在内存,不写文件)
  const N = Math.max(10, +q.get('stress') || 200);
  S.nodes = []; S.edges = []; S.anns = [];
  S.routes = [{id:'r1', name:'压测路线', source:null, main:true, createdAt:today(), updatedAt:today()}];
  for (let i = 0; i < N; i++){
    const col = i % 20, row = (i / 20) | 0;
    S.nodes.push({ id:'n'+(i+1), num:String(i+1).padStart(2,'0'), name:'节点'+(i+1),
      type: i%7===0 ? '问题' : (i%3===0 ? '结果' : '目标'), route:'r1',
      x:col*260, y:row*220, r:34, md:null, createdAt:today(), updatedAt:today() });
  }
  for (let i = 0; i < N*2; i++){
    const f = (i % N) + 1, t = ((i*7+3) % N) + 1;
    const e = { id:'e'+(i+1), from:'n'+f, to: i%4===0 ? null : 'n'+t,
      name:'方案'+(i+1), status:['success','failed','pending'][i%3], route:'r1',
      md:null, createdAt:today(), updatedAt:today() };
    if (!e.to){ e.dx = 120 + (i%5)*30; e.dy = 90 - (i%3)*60; }
    S.edges.push(e);
  }
  S.nextNum = N+1; S.nextEdge = N*2+1;
}
if (practiceMode){
  startPracticeTour();
} else if (window.LiveDotCloud?.isCloudEntry?.()){
  render();
  fitView();
  const projNameEl = $('#proj-name');
  if (projNameEl) projNameEl.textContent = '正在打开…';
  document.title = '活点地图 — 正在打开…';
  // 云端模式：只走云端读取与自动保存，不连本地桥、不轮询本地文件、不弹首次引导
  void window.LiveDotCloud.boot();
} else {
  render();
  fitView();
  applyName();
  if (q.get('from') === 'agent'){
    agentWork('正在建立地图…', () => { render(); }, 1400);
  }
  function runLocalDraftRestoreAndGuide(){
    const restoreRes = window.LiveDotLocalDraft?.tryRestore?.();
    if (window.LiveDotEnv?.isOnline?.() && !IO.mapFile && !q.has('demo') && !q.has('stress') && q.get('from') !== 'agent'){
      if (window.LiveDotCanvasAccount?.isSignedIn()) window.LiveDotLocalDraft?.associateCanvasDraft?.();
      else window.LiveDotLocalDraft?.enableCanvasAuth?.(!restoreRes?.restored && !hasExistingCanvasContent());
    }
    if (restoreRes?.restored){
      document.querySelector('#first-map-guide')?.classList.remove('on');
      return;
    }
    if (IO.mapFile || q.get('blank') || q.get('empty') || q.get('demo') || q.get('stress') || q.get('from') === 'agent' || S.nodes.length) return;
    if (window.LiveDotEnv?.isOnline?.()){
      if (!hasSeenTour()) showGuide(false);
      return;
    }
    let guideSeen = false;
    try { guideSeen = localStorage.getItem('dotmap-guide-seen') === '1'; } catch { /* 隐私模式 */ }
    if (!guideSeen && !window.LiveDotBridge?.active){
      void showFirstMapGuide();
    }
  }
  boot().then(() => { // 首次使用且未自动连上项目文件夹时,先尝试恢复本地草稿，无草稿再显示新手引导
    if (window.LiveDotLocalDraft?.tryRestore){
      runLocalDraftRestoreAndGuide();
    } else {
      window.addEventListener('dotmap:local-draft-ready', runLocalDraftRestoreAndGuide, { once: true });
    }
  });
}

/* ---------- 连接状态弹窗(T9:正常/断线两态,文案定稿见 8-20 讨论 T9) ---------- */
const LiveDotUI = (() => {
  const ONLINE = new Set(['draft', 'saving', 'saved']);
  let current = 'saved';
  let episodeOpen = false; // 同一次断线只自动弹一次,恢复后才复位
  let ov = null;
  let statusPop = null;
  let popCleanup = null;
  let standaloneSeen = false;
  if (!practiceMode) try { standaloneSeen = localStorage.getItem('dotmap-standalone-seen') === '1'; } catch { /* 隐私模式 */ }

  function isFirstGuideVisible(){
    return Boolean(document.querySelector('#first-map-guide.on,#tour-welcome[open]'));
  }

  function closePopoverStatus(){
    if (popCleanup){ popCleanup(); popCleanup = null; }
    statusPop?.remove();
    statusPop = null;
  }

  function close(){
    ov?.remove();
    ov = null;
    closePopoverStatus();
  }

  function dialog({ title, body, primary, footnote }){
    close();
    ov = document.createElement('div'); ov.className = 'ld-dialog-ov';
    const card = document.createElement('div'); card.className = 'ld-dialog';
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', title);
    const h = document.createElement('div'); h.className = 'ld-dialog-title'; h.textContent = title;
    const p = document.createElement('div'); p.className = 'ld-dialog-body'; p.textContent = body;
    card.append(h, p);
    if (primary){
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ld-dialog-primary'; btn.textContent = primary.label;
      btn.addEventListener('click', () => void primary.onClick(btn));
      card.appendChild(btn);
    }
    if (footnote){ const f = document.createElement('div'); f.className = 'ld-dialog-foot'; f.textContent = footnote; card.appendChild(f); }
    ov.appendChild(card);
    ov.addEventListener('pointerdown', e => { if (e.target === ov) close(); });
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    document.body.appendChild(ov);
    (card.querySelector('.ld-dialog-primary') || card).focus();
  }

  function showOffline(){
    dialog({
      title: '已断线',
      body: '画布和电脑的连接断了。你写的内容都在，恢复后会自动保存。',
      footnote: '还是连不上？双击桌面上的「活点地图」图标，再回来点这里。',
      primary: { label: '重新连接', async onClick(btn){
        btn.disabled = true; btn.textContent = '正在连接…';
        let ok = false;
        try { ok = Boolean(await window.LiveDotBridge?.reconnect?.()); } catch { ok = false; }
        // 成功时桥会回置正常状态,onStatusChange 负责关弹窗;失败则恢复按钮,小字继续指路。
        if (!ok && ov){ btn.disabled = false; btn.textContent = '重新连接'; }
      } }
    });
  }

  function showStandalone(){
    dialog({
      title: '仅存本机',
      body: '现在内容能保存在这个文件里，但 Agent 看不到。想让 Agent 看到，双击桌面上的「活点地图」图标打开。',
      primary: { label: '知道了', onClick(){ close(); } }
    });
  }

  function showOnlineUnauth(triggerEl, toggle = true){
    if (statusPop){
      if (toggle) closePopoverStatus();
      return;
    }
    close();
    $('#canvas-login-hint')?.remove();
    const pop = document.createElement('div');
    pop.id = 'status-popover';
    pop.className = 'status-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'false');
    pop.setAttribute('aria-label', '还没有保存到云端');

    const title = document.createElement('div');
    title.className = 'sp-title';
    title.textContent = '还没有保存到云端';

    const body = document.createElement('div');
    body.className = 'sp-body';
    body.textContent = '登录后可以保存这张地图，换手机或电脑也能继续。';

    const note = document.createElement('div');
    note.className = 'sp-note';
    const draftStatus = window.LiveDotLocalDraft?.getStatus?.();
    if (draftStatus?.conflict){
      note.textContent = draftStatus.corrupt
        ? '原草稿数据已损坏，为避免覆盖原数据，本次改动暂未写入。'
        : '另一个标签页已更新此地图，本页改动未覆盖它。';
    } else if (draftStatus && (draftStatus.failed || !draftStatus.canSave)){
      note.textContent = '现在刷新页面会丢失内容。';
    } else {
      note.textContent = '内容只存在这个浏览器里。';
    }

    const actions = document.createElement('div');
    actions.className = 'sp-actions';

    const primary = document.createElement('button');
    primary.type = 'button';
    primary.className = 'sp-btn primary';
    primary.textContent = '登录 / 注册';
    primary.addEventListener('click', () => {
      const targetUrl = window.LiveDotLocalDraft?.canvasAuthUrl?.(hasExistingCanvasContent());
      if (targetUrl === null){
        note.textContent = '本地草稿未能保存，请先导出文件。';
        return;
      }
      closePopoverStatus();
      location.assign(targetUrl || '/cloud/#/login');
    });

    const secondary = document.createElement('button');
    secondary.type = 'button';
    secondary.className = 'sp-btn';
    secondary.textContent = '先不登录';
    secondary.addEventListener('click', () => {
      closePopoverStatus();
      triggerEl?.focus?.();
    });

    const exportButton = document.createElement('button');
    exportButton.type = 'button';
    exportButton.className = 'sp-btn';
    exportButton.textContent = '导出文件';
    exportButton.addEventListener('click', () => { void exportMap(); });

    actions.append(primary, exportButton, secondary);
    pop.append(title, body, note, actions);
    document.body.appendChild(pop);
    statusPop = pop;

    const anchor = triggerEl || document.querySelector('#project-pill');
    if (anchor){
      const rect = anchor.getBoundingClientRect();
      const popWidth = Math.min(312, Math.max(220, window.innerWidth - 16));
      pop.style.width = `${popWidth}px`;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - popWidth - 8));
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.round($('#topbar').getBoundingClientRect().bottom + 6)}px`;
    }

    const onOutside = (e) => {
      const t = e.target;
      if (pop.contains(t) || triggerEl?.contains(t) || t === document.querySelector('#sync-dot') || t === document.querySelector('#sync-label')) return;
      closePopoverStatus();
    };
    const onKey = (e) => {
      if (e.key === 'Escape'){
        closePopoverStatus();
        triggerEl?.focus?.();
      }
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onKey);
    popCleanup = () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
    primary.focus();
  }

  function hasLocalDraftKeySync(){
    try {
      if (window.LiveDotLocalDraft?.hasPendingDraft?.()) return true;
      const params = new URLSearchParams(location.search);
      if (params.get('cloud')?.trim() || params.get('blank') === '1' || params.get('empty') === '1' || params.get('demo') === '1' || params.get('stress') || params.get('from') === 'agent') return false;
      const raw = localStorage.getItem('live-dot-map:map');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.schema === 1 && parsed.document && typeof parsed.document === 'object' && parsed.metadata?.demoOnly !== true);
    } catch { return false; }
  }

  function showDraftIssueDialog(draftStatus){
    if (draftStatus?.conflict){
      dialog({
        title: '草稿冲突',
        body: draftStatus.corrupt
          ? '原草稿数据已损坏，为避免覆盖原数据，本次改动暂未写入。'
          : '另一个标签页刚更新了这张地图。为避免覆盖对方的新内容，本页改动暂未写入。刷新可查看最新草稿。',
        primary: { label: '知道了', onClick(){ close(); } }
      });
      return;
    }
    dialog({
      title: '未能保存',
      body: '浏览器禁止存储或空间已满，现在刷新页面会丢失内容。',
      primary: { label: '知道了', onClick(){ close(); } }
    });
  }

  function onStatusChange(state){
    if (window.LiveDotCloud?.isCloudEntry?.()) return;
    current = state;
    if (ONLINE.has(state)){ episodeOpen = false; close(); return; }
    // 首次引导显示期间不弹任何状态弹窗，也不提前消耗单机提示标记。
    if (isFirstGuideVisible()) return;
    if (state === 'readonly' || state === 'conflict') return;
    // 线上未登录不自动弹窗；本机直开文件仅首次提示，且恢复本地草稿时不弹提示打断。
    if (state === 'fallback'){
      if (window.LiveDotEnv?.isOnline?.()) return;
      if (window.LiveDotLocalDraft?.wasRestored?.() || hasLocalDraftKeySync()) return;
      if (!window.LiveDotBridge?.active && !standaloneSeen){
        standaloneSeen = true;
        try { localStorage.setItem('dotmap-standalone-seen', '1'); } catch { /* 隐私模式 */ }
        showStandalone();
      }
      return;
    }
    if ((state === 'offline' || state === 'error') && !episodeOpen){
      episodeOpen = true;
      showOffline();
    }
  }

  /* 点状态灯或状态文字:线上未登录打开贴顶栏小面板,本机打开说明,断线重开指引 */
  function openStatus(triggerEl){
    if (ONLINE.has(current) || current === 'conflict' || current === 'readonly') return false;
    if (current === 'fallback'){
      if (window.LiveDotEnv?.isOnline?.()){
        showOnlineUnauth(triggerEl || document.querySelector('#sync-label') || document.querySelector('#sync-dot'));
        return true;
      }
      if (!window.LiveDotBridge?.active){
        const draftStatus = window.LiveDotLocalDraft?.getStatus?.();
        if (draftStatus && (draftStatus.conflict || draftStatus.failed || !draftStatus.canSave)){
          showDraftIssueDialog(draftStatus);
          return true;
        }
        showStandalone();
        return true;
      }
      return false;
    }
    showOffline();
    return true;
  }

  return { onStatusChange, openStatus, closeStatus: close, showOnlineUnauth };
})();
window.LiveDotUI = LiveDotUI;

const CanvasAccount = (() => {
  const online = Boolean(window.LiveDotEnv?.isOnline?.()) && !practiceMode;
  const cloud = Boolean(window.LiveDotCloud?.isCloudEntry?.());
  document.documentElement.classList.toggle('online-mode', (online || cloud) && !practiceMode);
  let signedIn = false;
  let noticeShown = false;
  let button = null;
  const offersLoginHint = () => online && !cloud && !signedIn && !q.has('demo') && !q.has('stress');
  if (online){
    const home = document.createElement('a');
    home.id = 'canvas-home';
    home.href = '/';
    home.setAttribute('aria-label', '首页');
    home.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9"/>
    </svg><span>首页</span>`;
    $('#project-pill').before(home);
    const guardMarkdownLink = (event, link) => {
      if (!mdSession?.dirty() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
      event.preventDefault();
      void leaveDocumentMarkdown().then(ok => { if (ok) link.click(); });
      return true;
    };
    home.addEventListener('click', event => guardMarkdownLink(event, home));
    button = document.createElement('a');
    button.id = 'canvas-account';
    button.className = 'sp-btn primary';
    button.textContent = '登录 / 注册';
    button.href = cloud ? window.LiveDotCloud.loginUrl() : '/cloud/#/login';
    button.addEventListener('click', event => {
      if (guardMarkdownLink(event, button)) return;
      if (signedIn || cloud) return;
      event.preventDefault();
      LiveDotUI.showOnlineUnauth(button);
    });
    $('#project-pill').after(button);
    function checkSession(){
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      fetch('/api/auth/me', { credentials:'same-origin', cache:'no-store', signal:controller.signal })
        .then(response => response.ok ? response.json() : null)
        .then(user => {
          if (user?.id){
            window.LiveDotCanvasAccount?.signedIn();
            return;
          }
          signedIn = false;
          button.textContent = '登录 / 注册';
          button.href = '/cloud/#/login';
        })
        .catch(() => {})
        .finally(() => clearTimeout(timer));
    }
    if (!cloud) checkSession();
    window.addEventListener('pageshow', event => {
      if (!event.persisted || cloud) return;
      window.LiveDotLocalDraft?.resetCanvasAuth?.();
      checkSession();
    });
  }
  return {
    signedIn(){
      signedIn = true;
      if (online && !cloud) window.LiveDotLocalDraft?.associateCanvasDraft?.();
      $('#canvas-login-hint')?.remove();
      if (!button) return;
      button.textContent = '我的地图';
      button.href = '/cloud/#/maps';
    },
    isSignedIn: () => signedIn,
    saveShortcut(){
      if (!online || cloud || signedIn) return false;
      LiveDotUI.showOnlineUnauth(button, false);
      return true;
    },
    offersLoginHint,
    nodeAdded(){
      if (!offersLoginHint() || noticeShown || S.nodes.length !== 3) return;
      try {
        if (localStorage.getItem('dotmap-third-node-login') === '1') return;
        localStorage.setItem('dotmap-third-node-login', '1');
      } catch { /* At most once per page if browser storage is disabled. */ }
      noticeShown = true;
      const hint = document.createElement('div');
      hint.id = 'canvas-login-hint';
      hint.className = 'status-popover';
      const text = document.createElement('span');
      text.setAttribute('role', 'status');
      text.textContent = '登录后可以保存这张地图。';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'sp-btn';
      dismiss.textContent = '关闭';
      dismiss.addEventListener('click', () => hint.remove());
      hint.append(text, dismiss);
      document.body.append(hint);
    },
  };
})();
window.LiveDotCanvasAccount = CanvasAccount;

