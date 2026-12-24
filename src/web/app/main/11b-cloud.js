/* ---------- 云端模式（?cloud=<id>）：读取、防抖自动保存、本机暂存、冲突处理 ---------- */
const LiveDotCloud = (() => {
  const CLOUD_URL_MAPS = '/cloud/#/maps';
  const CLOUD_URL_LOGIN = '/cloud/#/login';
  const sharedDraft = window.LiveDotCloudDraft;
  const DRAFT_PREFIX = sharedDraft?.DRAFT_PREFIX || 'ldm-cloud-draft:v1:';
  const SAVE_DEBOUNCE_MS = 800;
  const KEEPALIVE_MAX_BYTES = 60 * 1024;
  const REQUEST_TIMEOUT_MS = 30 * 1000;
  const BOOT_TIMEOUT_MS = 65 * 1000;
  const SLOW_BOOT_HINT_MS = 1500;
  const RETRY_BASE_MS = 1000;
  const RETRY_MAX_DELAY_MS = 30 * 1000;
  const MAX_AUTO_RETRIES = 6;
  const RETRY_AFTER_MAX_MS = 120 * 1000;
  const MAX_UNACKED_HASHES = 8;
  const CLOUD_ID_PARAM = new URLSearchParams(location.search).get('cloud');
  const ENTRY_MAP_ID = typeof CLOUD_ID_PARAM === 'string' ? CLOUD_ID_PARAM.trim() : '';
  const tabId = stateTabId();
  let logoutSnapshot;
  const requests = new Set();

  function stateTabId(){
    return globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
  }

  const state = {
    entry: !practiceMode && ENTRY_MAP_ID.length > 0,
    active: false,
    userId: '',
    username: '',
    mapId: ENTRY_MAP_ID,
    title: '',
    version: 0,
    cloudUpdatedAt: '',
    status: 'loading', // loading | saved | saving | dirty | offline | auth | conflict | error | notfound
    detail: '',
    halted: '',        // '' | 'conflict' | 'auth' | 'fatal'
    inFlight: false,
    saveTimer: 0,
    retryTimer: 0,
    retryAttempts: 0,
    lastRetryStatus: 0,
    nextRetryAt: 0,
    retryHint: '',
    dirtySeq: 0,
    savedSeq: 0,
    lastSavedHash: '',
    unackedHashes: new Set(),
    draftFailed: false,
    skipLeaveGuard: false,
    loggedOut: false,
    currentConflictDoc: null,
    listenersBound: false,
    barDismissedKey: '',
    barEl: null,
    modalEl: null,
    renameInFlight: false,
    pendingRenameTitle: null,
    renamePromise: null,
    syncedTitle: '',
    renameRetryTimer: 0,
    renameRetryAttempts: 0,
    renameLastRetryStatus: 0,
    renameNextRetryAt: 0,
    renameRetryExhausted: false,
    renameHint: '',
    renameError: '',
  };

  function safeNextPath(raw){
    const fallback = CLOUD_URL_MAPS;
    if (typeof raw !== 'string') return fallback;
    const val = raw.trim();
    if (!val || val.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(val)) return fallback;
    try{
      const parsed = new URL(val, location.origin);
      if (parsed.origin !== location.origin) return fallback;
      const p = parsed.pathname;
      if (p === '/app.html' || p === '/cloud/' || p.startsWith('/cloud/')){
        return parsed.pathname + parsed.search + parsed.hash;
      }
      return fallback;
    }catch{
      return fallback;
    }
  }

  function currentNextUrl(){
    return safeNextPath(location.pathname + location.search + location.hash);
  }

  function loginUrl(nextRaw){
    const next = safeNextPath(nextRaw ?? currentNextUrl());
    return `${CLOUD_URL_LOGIN}?next=${encodeURIComponent(next)}`;
  }

  function goTo(url){
    location.assign(url);
  }

  function clearSaveTimer(){
    if (state.saveTimer){
      clearTimeout(state.saveTimer);
      state.saveTimer = 0;
    }
  }

  function clearRetryTimer(){
    if (state.retryTimer){
      clearTimeout(state.retryTimer);
      state.retryTimer = 0;
    }
    state.nextRetryAt = 0;
    state.retryHint = '';
  }

  function clearRenameRetryTimer(){
    if (state.renameRetryTimer){
      clearTimeout(state.renameRetryTimer);
      state.renameRetryTimer = 0;
    }
    state.renameNextRetryAt = 0;
    state.renameHint = '';
  }

  function resetRenameState(){
    clearRenameRetryTimer();
    state.pendingRenameTitle = null;
    state.renameRetryAttempts = 0;
    state.renameLastRetryStatus = 0;
    state.renameRetryExhausted = false;
    state.renameError = '';
  }

  function publishUnsaved(){
    sharedDraft?.markCloudUnsaved(state.userId, tabId, state.mapId, hasUnsavedChanges());
  }

  function checkExplicitLogout(){
    if (state.loggedOut) return true;
    if (!state.userId || !logoutSnapshot || !sharedDraft.cloudLogoutChanged(state.userId, logoutSnapshot)) return false;
    state.loggedOut = true;
    state.skipLeaveGuard = true;
    state.halted = 'auth';
    state.draftFailed = false;
    state.currentConflictDoc = null;
    clearSaveTimer();
    clearRetryTimer();
    resetRenameState();
    for (const controller of requests) controller.abort();
    closeModal();
    state.status = 'auth';
    setCloudStatus('auth', STATUS_META.auth[1]);
    return true;
  }

  function draftKeyFor(userId, mapId){
    return sharedDraft.draftKeyFor(userId, mapId);
  }

  function readDraft(userId, mapId){
    return sharedDraft.readDraft(userId, mapId);
  }

  function writeDraft(doc, override){
    if (checkExplicitLogout() || !state.userId || !state.mapId || !doc || typeof doc !== 'object') return false;
    return sharedDraft.writeDraft({
      userId: state.userId,
      mapId: state.mapId,
      title: override?.title ?? state.title ?? doc.name ?? '未命名地图',
      baseVersion: Number.isInteger(override?.baseVersion) ? override.baseVersion : state.version,
      cloudUpdatedAt: override?.cloudUpdatedAt ?? state.cloudUpdatedAt ?? '',
      savedAt: new Date().toISOString(),
      document: doc,
    });
  }

  function persistDraft(doc, override){
    const ok = writeDraft(doc, override);
    if (state.loggedOut) return false;
    state.draftFailed = !ok;
    if (!ok) state.barDismissedKey = '';
    return ok;
  }

  function clearDraft(userId = state.userId, mapId = state.mapId){
    if (checkExplicitLogout() || !userId || !mapId) return;
    sharedDraft.removeDraft(userId, mapId);
    if (userId === state.userId && mapId === state.mapId) state.draftFailed = false;
  }

  function clearCloudDrafts(userId){
    return sharedDraft.clearCloudDrafts(userId);
  }

  function draftStatusMessage(msg){
    const text = String(msg || '');
    if (!state.draftFailed) return text;
    const sanitized = text
      .replace(/当前改动已暂存在本机[。！]?/g, '')
      .replace(/改动已暂存在本机[，。！]?/g, '')
      .replace(/已暂存在本机[，。！]?/g, '')
      .replace(/恢复后将自动重试[。！]?/g, '')
      .trim();
    const warning = '没能暂存，请不要关闭页面，建议立即导出当前地图备份。';
    if (!sanitized) return warning;
    if (sanitized.includes('没能暂存')) return sanitized;
    return `${sanitized} ${warning}`;
  }

  function exportCurrentMapBackup(){
    if (typeof exportMap === 'function'){
      exportMap();
      return;
    }
    toast('当前环境暂不支持导出，请不要关闭页面。');
  }

  function recordUnackedHash(hash){
    if (!hash) return;
    state.unackedHashes.delete(hash);
    state.unackedHashes.add(hash);
    while (state.unackedHashes.size > MAX_UNACKED_HASHES){
      const oldest = state.unackedHashes.values().next().value;
      if (oldest === undefined) break;
      state.unackedHashes.delete(oldest);
    }
  }

  /* 语义规范化比较：忽略每次保存都会刷新的时间戳/revision，避免误判未保存差异 */
  function semanticKey(doc){
    if (!doc || typeof doc !== 'object') return '';
    try{
      const stripMeta = obj => {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map(stripMeta);
        const out = {};
        for (const k of Object.keys(obj).sort()){
          if (k === 'updatedAt' || k === 'createdAt' || k === 'updatedRevision' || k === 'revision') continue;
          out[k] = stripMeta(obj[k]);
        }
        return out;
      };
      return JSON.stringify(stripMeta(doc));
    }catch{
      return '';
    }
  }

  function extractErrorMessage(body, fallback){
    const msg = body?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 200);
    return fallback;
  }

  function extractErrorCode(body){
    const code = body?.error?.code;
    return typeof code === 'string' ? code : '';
  }

  function parseRetryAfterMs(raw){
    if (typeof raw !== 'string') return null;
    const val = raw.trim();
    if (!val) return null;
    if (/^\d+(?:\.\d+)?$/.test(val)){
      const ms = Math.round(Number(val) * 1000);
      if (Number.isFinite(ms) && ms >= 0) return Math.min(RETRY_AFTER_MAX_MS, ms);
      return null;
    }
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)){
      return Math.max(0, Math.min(RETRY_AFTER_MAX_MS, parsed - Date.now()));
    }
    return null;
  }

  async function apiFetch(path, options = {}){
    if (checkExplicitLogout()) throw new Error();
    const method = (options.method || 'GET').toUpperCase();
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') headers['X-LDM-Request'] = '1';
    let body;
    if (options.rawBody !== undefined){
      headers['Content-Type'] = 'application/json';
      body = options.rawBody;
    } else if (options.body !== undefined){
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : REQUEST_TIMEOUT_MS;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) requests.add(controller);
    let timedOut = false;
    const timer = controller ? setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs) : 0;

    try{
      const resp = await fetch(path, {
        method,
        headers,
        body,
        credentials: 'same-origin',
        cache: 'no-store',
        keepalive: Boolean(options.keepalive),
        signal: controller?.signal,
      });
      const retryAfterMs = parseRetryAfterMs(resp.headers?.get?.('Retry-After'));
      let json = null;
      let parseError = false;
      if (resp.status !== 204){
        const text = await resp.text().catch(() => {
          parseError = true;
          return '';
        });
        if (text){
          try{ json = JSON.parse(text); }catch{ json = null; parseError = true; }
        }
      }
      if (checkExplicitLogout()) throw new Error();
      return { ok: resp.ok, status: resp.status, body: json, retryAfterMs, parseError };
    }catch(err){
      checkExplicitLogout();
      if (timedOut){
        const timeoutErr = new Error('请求超时');
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    }finally{
      requests.delete(controller);
      if (timer) clearTimeout(timer);
    }
  }

  function hasPendingChanges(){
    return state.dirtySeq > state.savedSeq || state.status === 'offline' || state.status === 'error' || state.status === 'dirty';
  }

  function hasUnsavedChanges(){
    if (!state.active || state.skipLeaveGuard) return false;
    return state.dirtySeq > state.savedSeq
      || state.status === 'dirty'
      || state.inFlight
      || state.saveTimer !== 0
      || state.retryTimer !== 0
      || state.renameInFlight
      || state.renameRetryTimer !== 0
      || state.pendingRenameTitle !== null
      || state.status === 'conflict'
      || state.status === 'auth'
      || state.status === 'offline'
      || state.status === 'error';
  }

  function ensureStatusElements(){
    let dot = $('#sync-dot');
    if (!dot){
      dot = document.createElement('button');
      dot.id = 'sync-dot';
      dot.type = 'button';
      dot.setAttribute('aria-label', '查看连接状态');
      dot.style.cssText = 'width:8px;height:8px;border-radius:50%;flex:none';
      dot.addEventListener('click', () => {
        if (state.entry){ onStatusDotClick(); return; }
        if (!window.LiveDotUI?.openStatus?.()) toast(dot.title || '连接状态');
      });
      $('#sync-status').append(dot);
      syncTouchStatusFocus();
    }
    let label = $('#sync-label');
    if (!label){
      label = document.createElement('button');
      label.id = 'sync-label';
      label.type = 'button';
      label.addEventListener('click', () => {
        if (state.entry){ onStatusDotClick(); return; }
        if (!window.LiveDotUI?.openStatus?.(label)) toast(dot.title || label.title || '连接状态');
      });
      $('#sync-status').append(label);
    }
    return { dot, label };
  }

  const STATUS_META = {
    loading:  ['var(--warn)',    '正在连接'],
    saved:    ['var(--success)', '已保存'],
    saving:   ['var(--warn)',    '保存中'],
    dirty:    ['var(--warn)',    '未保存'],
    offline:  ['var(--danger)',  '未保存'],
    auth:     ['var(--danger)',  '需要重新登录'],
    conflict: ['var(--danger)',  '有冲突'],
    error:    ['var(--danger)',  '未保存'],
    notfound: ['var(--danger)',  '未找到'],
  };

  function setCloudStatus(nextStatus, detail = ''){
    if (state.loggedOut && nextStatus !== 'auth') return;
    state.status = nextStatus;
    state.detail = state.loggedOut ? STATUS_META.auth[1] : String(detail || '');
    const { dot, label } = ensureStatusElements();
    const meta = STATUS_META[nextStatus] || ['var(--warn)', '未知状态'];
    dot.style.background = meta[0];
    label.textContent = meta[1];
    dot.title = state.detail ? `${meta[1]}：${state.detail}` : meta[1];
    label.title = dot.title;
    label.setAttribute('aria-label', '状态：' + meta[1]);
    publishUnsaved();
    renderCloudBar();
  }

  function syncBadge(){
    if (!state.entry) return;
    setCloudStatus(state.status, state.detail);
    syncProjectPill();
  }

  function goToLoginWithDraft(){
    if (checkExplicitLogout()){
      goTo(loginUrl());
      return true;
    }
    let doc;
    try{
      doc = safeSerializeCurrent();
    }catch{
      state.draftFailed = true;
      state.barDismissedKey = '';
      setCloudStatus('auth', '没能暂存，请不要关闭页面，建议立即导出当前地图备份后再重新登录。');
      toast('没能暂存，请不要关闭页面');
      return false;
    }
    const ok = persistDraft(doc);
    if (!ok){
      setCloudStatus('auth', '没能暂存，请不要关闭页面，建议立即导出当前地图备份后再重新登录。');
      toast('没能暂存，请不要关闭页面');
      return false;
    }
    clearSaveTimer();
    clearRetryTimer();
    clearRenameRetryTimer();
    state.skipLeaveGuard = true;
    publishUnsaved();
    goTo(loginUrl());
    return true;
  }

  function retrySaveNow({ allowFatal = false } = {}){
    if (!state.active || state.skipLeaveGuard) return;
    if (allowFatal && state.halted === 'fatal') state.halted = '';
    if (state.halted) return;
    clearRetryTimer();
    state.retryAttempts = 0;
    state.lastRetryStatus = 0;
    state.barDismissedKey = '';
    renderCloudBar();
    void flushSaveNow();
  }

  function onStatusDotClick(){
    if (state.status === 'auth'){
      goToLoginWithDraft();
      return;
    }
    if (state.status === 'offline' || state.status === 'error'){
      retrySaveNow({ allowFatal: true });
      return;
    }
    if (state.status === 'conflict'){
      state.barDismissedKey = '';
      renderCloudBar();
      return;
    }
    toast(state.detail || (STATUS_META[state.status]?.[1] || '云端状态'));
  }

  const cloudBarObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty('--cloud-bar-height', `${entry.target.offsetHeight}px`);
  }) : null;

  function ensureCloudBar(){
    if (state.barEl) return state.barEl;
    const bar = document.createElement('div');
    bar.id = 'cloud-bar';
    bar.setAttribute('role', 'status');
    document.body.appendChild(bar);
    cloudBarObserver?.observe(bar);
    state.barEl = bar;
    return bar;
  }

  function removeCloudBar(){
    cloudBarObserver?.disconnect();
    document.documentElement.style.removeProperty('--cloud-bar-height');
    state.barEl?.remove();
    state.barEl = null;
  }

  function makeBarButton(text, cls, onClick){
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = cls;
    btn.textContent = text;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderCloudBar(){
    const st = state.status;
    const hasRenameIssue = state.pendingRenameTitle !== null && Boolean(state.renameError || state.renameHint);
    if (st === 'saved' || st === 'saving' || st === 'loading' || st === 'notfound'){
      if (st === 'saved' && hasRenameIssue){
        const bar = ensureCloudBar();
        bar.textContent = '';
        bar.dataset.state = 'error';
        bar.dataset.rename = '1';
        const msg = document.createElement('span');
        msg.className = 'msg';
        msg.textContent = state.renameError || '标题修改尚未同步到云端列表。';
        bar.append(msg);
        if (state.renameHint){
          const hint = document.createElement('span');
          hint.className = 'retry-hint';
          hint.textContent = state.renameHint;
          bar.append(hint);
        }
        const actions = document.createElement('span');
        actions.className = 'acts';
        actions.append(makeBarButton('重试', 'btn primary', () => { retryRenameNow(); }));
        bar.append(actions);
        return;
      }
      removeCloudBar();
      return;
    }
    if (st === 'dirty' && !state.draftFailed){
      removeCloudBar();
      return;
    }
    const barKey = `${st}:${state.detail}:${state.retryHint}:${state.draftFailed ? 1 : 0}`;
    if ((st === 'offline' || st === 'error') && !state.draftFailed && state.barDismissedKey === barKey){
      removeCloudBar();
      return;
    }
    const bar = ensureCloudBar();
    bar.textContent = '';
    bar.dataset.state = st;
    delete bar.dataset.rename;

    const msg = document.createElement('span');
    msg.className = 'msg';
    const actions = document.createElement('span');
    actions.className = 'acts';

    if (st === 'conflict'){
      msg.textContent = draftStatusMessage(state.detail || '这张地图已在别处更新，自动保存已暂停。');
      actions.append(
        makeBarButton('载入云端最新版', 'btn', () => { void resolveLoadLatest(); }),
        makeBarButton('另存为新云端地图', 'btn primary', () => { void saveAsNewCloudMap(); }),
      );
      if (state.draftFailed){
        actions.append(makeBarButton('导出当前地图', 'btn', exportCurrentMapBackup));
      }
    } else if (st === 'auth'){
      msg.textContent = draftStatusMessage(state.detail || (state.draftFailed ? '登录已过期。' : '登录已过期，当前改动已暂存在本机。'));
      if (state.draftFailed){
        actions.append(makeBarButton('导出当前地图', 'btn', exportCurrentMapBackup));
      }
      actions.append(
        makeBarButton('重新登录', 'btn primary', () => { goToLoginWithDraft(); }),
      );
    } else if (st === 'dirty' && state.draftFailed){
      msg.textContent = draftStatusMessage(state.detail || '改动尚未保存到云端。');
      actions.append(
        makeBarButton('导出当前地图', 'btn primary', exportCurrentMapBackup),
        makeBarButton('立即重试', 'btn', () => { retrySaveNow({ allowFatal: true }); }),
      );
    } else if (st === 'offline' || st === 'error'){
      msg.textContent = draftStatusMessage(state.detail || (state.draftFailed ? '保存失败。' : '保存失败，改动已暂存在本机。'));
      actions.append(
        makeBarButton('重试', 'btn primary', () => { retrySaveNow({ allowFatal: true }); }),
      );
      if (state.draftFailed){
        actions.append(makeBarButton('导出当前地图', 'btn', exportCurrentMapBackup));
      }
      actions.append(
        makeBarButton('×', 'later', () => {
          state.barDismissedKey = barKey;
          removeCloudBar();
        }),
      );
      actions.lastChild.setAttribute('aria-label', '关闭提示');
      actions.lastChild.title = '关闭提示（状态灯仍会保留未保存提醒）';
    }
    bar.append(msg);
    if ((st === 'offline' || st === 'error') && state.retryHint){
      const hint = document.createElement('span');
      hint.className = 'retry-hint';
      hint.textContent = state.retryHint;
      bar.append(hint);
    }
    bar.append(actions);
  }

  function closeModal(){
    state.modalEl?.remove();
    state.modalEl = null;
  }

  /* 非阻断加载/404/错误提示卡（纯 DOM textContent，绝不拼 innerHTML） */
  function showStateOverlay({ title, body, actions = [] }){
    closeModal();
    const ov = document.createElement('div');
    ov.className = 'ld-dialog-ov';
    ov.id = 'cloud-state-overlay';
    const card = document.createElement('div');
    card.className = 'ld-dialog';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', title);

    const h = document.createElement('div');
    h.className = 'ld-dialog-title';
    h.textContent = title;
    const p = document.createElement('div');
    p.className = 'ld-dialog-body';
    p.textContent = body;

    const actBox = document.createElement('div');
    actBox.className = 'ld-dialog-actions';
    for (const act of actions){
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = act.primary ? 'ld-dialog-primary' : 'mdv-btn';
      btn.textContent = act.label;
      btn.addEventListener('click', () => {
        if (act.keepOpen !== true) closeModal();
        act.onClick?.();
      });
      actBox.appendChild(btn);
    }

    card.append(h, p, actBox);
    ov.appendChild(card);
    document.body.appendChild(ov);
    state.modalEl = ov;
    (actBox.querySelector('.ld-dialog-primary') || actBox.querySelector('button') || card).focus();
  }

  function applyCloudDocument(doc, title){
    // acceptMapDocument 传 'cloud'，不触发单机模式 fallback 状态提示
    acceptMapDocument(doc, 'cloud');
    S.name = String(title || S.name || '未命名地图');
    applyName();
    state.title = S.name;
    syncProjectPill();
  }

  function safeSerializeCurrent(){
    return serializeForSave();
  }

  function snapshotDocOnly(doc){
    return JSON.parse(JSON.stringify(doc));
  }

  function scheduleAutoRetry({ status, retryAfterMs, baseMessage, baseStatus = 'error' }){
    clearSaveTimer();
    clearRetryTimer();
    if (!state.active || state.halted || state.skipLeaveGuard) return;

    if (state.retryAttempts >= MAX_AUTO_RETRIES){
      state.lastRetryStatus = status || 0;
      state.retryHint = `已自动重试 ${MAX_AUTO_RETRIES} 次仍未成功，请稍后手动重试`;
      setCloudStatus(baseStatus, draftStatusMessage(baseMessage));
      return;
    }

    const delayMs = status === 429 && Number.isFinite(retryAfterMs)
      ? retryAfterMs
      : Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_MS * (2 ** state.retryAttempts));
    state.retryAttempts += 1;
    state.lastRetryStatus = status || 0;
    state.nextRetryAt = Date.now() + delayMs;
    const secs = Math.max(1, Math.ceil(delayMs / 1000));
    state.retryHint = status === 429
      ? `将在 ${secs} 秒后按服务器要求自动重试`
      : `将在 ${secs} 秒后自动重试`;

    state.retryTimer = setTimeout(() => {
      state.retryTimer = 0;
      state.nextRetryAt = 0;
      if (!state.active || state.halted || state.skipLeaveGuard || state.inFlight) return;
      void flushSaveNow();
    }, delayMs);

    setCloudStatus(baseStatus, draftStatusMessage(baseMessage));
  }

  function tryImmediateResumeRetry(){
    if (checkExplicitLogout() || !state.active || state.skipLeaveGuard || state.halted || state.inFlight) return;
    if (!hasPendingChanges()) return;
    if (state.lastRetryStatus === 429 && state.nextRetryAt && Date.now() < state.nextRetryAt) return;
    clearRetryTimer();
    state.retryAttempts = 0;
    state.lastRetryStatus = 0;
    void flushSaveNow();
  }

  function bindGlobalListeners(){
    if (state.listenersBound) return;
    state.listenersBound = true;
    window.addEventListener('storage', event => {
      if (state.userId && event.key === sharedDraft.cloudLogoutKey(state.userId)) checkExplicitLogout();
    });
    window.addEventListener('pageshow', () => {
      if (!checkExplicitLogout()) publishUnsaved();
    });

    window.addEventListener('online', () => {
      tryImmediateResumeRetry();
      tryImmediateResumeRename();
    });

    const handleLeaveAttempt = () => {
      if (checkExplicitLogout() || !state.active || state.skipLeaveGuard) return;
      if (state.dirtySeq <= state.savedSeq && !state.inFlight && state.saveTimer === 0 && state.retryTimer === 0) return;

      let doc;
      try{
        doc = snapshotDocOnly(safeSerializeCurrent());
      }catch{
        state.draftFailed = true;
        state.barDismissedKey = '';
        if (state.halted === 'conflict' || state.halted === 'auth'){
          setCloudStatus(state.halted, '没能暂存，请不要关闭页面，建议立即导出当前地图备份。');
        } else {
          setCloudStatus('error', '没能暂存，请不要关闭页面，建议立即导出当前地图备份。');
        }
        return;
      }

      // 同步暂存，确保关闭或切后台不会丢改动；失败时如实标记
      const draftOk = persistDraft(doc);
      if (state.halted === 'conflict' || state.halted === 'auth' || state.halted === 'fatal'){
        if (!draftOk){
          setCloudStatus(state.status, draftStatusMessage(state.detail || '当前改动未能保存。'));
        }
        return;
      }
      if (!draftOk){
        setCloudStatus(state.status === 'saved' ? 'error' : state.status, draftStatusMessage(state.detail || '尚未保存到云端。'));
      }
      if (state.inFlight || !navigator.onLine) return;

      const encoded = JSON.stringify({ baseVersion: state.version, document: doc });
      const byteLength = new TextEncoder().encode(encoded).byteLength;
      if (byteLength > KEEPALIVE_MAX_BYTES){
        // 超过 keepalive 上限：不发 keepalive PUT，已写本机暂存，回到前台后立即重试
        clearSaveTimer();
        clearRetryTimer();
        setCloudStatus(
          draftOk ? 'dirty' : 'error',
          draftOk
            ? '内容较大，已暂存在本机，回到前台后将自动重试保存。'
            : '内容较大且没能暂存，请不要关闭页面，建议立即导出当前地图备份。',
        );
        return;
      }

      // 走统一单飞保存入口，保证 keepalive 保存也占用 inFlight 并正确更新版本号与后续改动
      void flushSaveNow({
        keepalive: true,
        preSerializedDoc: doc,
        preEncodedBody: encoded,
      });
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden'){
        handleLeaveAttempt();
      } else if (document.visibilityState === 'visible'){
        if (checkExplicitLogout()) return;
        tryImmediateResumeRetry();
        tryImmediateResumeRename();
      }
    });
    window.addEventListener('pagehide', () => {
      handleLeaveAttempt();
      sharedDraft.markCloudUnsaved(state.userId, tabId, state.mapId, false);
    });
    window.addEventListener('beforeunload', ev => {
      if (checkExplicitLogout() || !state.active || state.skipLeaveGuard) return;
      if (hasUnsavedChanges()){
        try{
          const ok = persistDraft(safeSerializeCurrent());
          if (!ok){
            setCloudStatus(state.status === 'saved' ? 'error' : state.status, draftStatusMessage(state.detail || '当前改动尚未保存。'));
          }
        }catch{
          state.draftFailed = true;
          state.barDismissedKey = '';
          setCloudStatus(state.status === 'saved' ? 'error' : state.status, '没能暂存，请不要关闭页面，建议立即导出当前地图备份。');
        }
        ev.preventDefault();
        ev.returnValue = '';
      }
    });
  }

  function scheduleSave(){
    if (checkExplicitLogout() || !state.active || state.skipLeaveGuard) return;
    if (state.halted === 'conflict'){
      state.dirtySeq += 1;
      try{ persistDraft(safeSerializeCurrent()); }catch{ state.draftFailed = true; state.barDismissedKey = ''; }
      setCloudStatus('conflict', draftStatusMessage(state.detail || '这张地图已在别处更新，自动保存已暂停。'));
      return;
    }
    if (state.halted === 'auth'){
      state.dirtySeq += 1;
      try{ persistDraft(safeSerializeCurrent()); }catch{ state.draftFailed = true; state.barDismissedKey = ''; }
      setCloudStatus('auth', draftStatusMessage(state.detail || '登录已过期，当前改动已暂存在本机。'));
      return;
    }
    if (state.halted === 'fatal'){
      state.dirtySeq += 1;
      try{ persistDraft(safeSerializeCurrent()); }catch{ state.draftFailed = true; state.barDismissedKey = ''; }
      setCloudStatus('error', draftStatusMessage(state.detail || '保存失败，请点击重试或导出备份。'));
      return;
    }
    state.dirtySeq += 1;
    // 用户重新编辑时清掉退避重试计时器并重置计数，按防抖立即再试一次
    if (state.retryTimer && !(state.lastRetryStatus === 429 && state.nextRetryAt && Date.now() < state.nextRetryAt)){
      clearRetryTimer();
      state.retryAttempts = 0;
      state.lastRetryStatus = 0;
    }
    clearSaveTimer();
    if (!(state.lastRetryStatus === 429 && state.nextRetryAt && Date.now() < state.nextRetryAt)){
      state.saveTimer = setTimeout(() => {
        state.saveTimer = 0;
        void flushSaveNow();
      }, SAVE_DEBOUNCE_MS);
    }
    if (!state.inFlight) setCloudStatus('dirty', '等待自动保存');
  }

  function applySavedSuccess({ doc, docHash, seq, nextVersion, nextUpdatedAt }){
    state.version = nextVersion;
    if (typeof nextUpdatedAt === 'string' && nextUpdatedAt) state.cloudUpdatedAt = nextUpdatedAt;
    if (IO.sourceDocument && typeof IO.sourceDocument === 'object'){
      IO.sourceDocument = snapshotDocOnly(doc);
      IO.sourceVersion = doc.version;
    }
    state.savedSeq = Math.max(state.savedSeq, seq);
    state.lastSavedHash = docHash;
    if (docHash) state.unackedHashes.delete(docHash);
    state.halted = '';
    state.barDismissedKey = '';
    state.retryAttempts = 0;
    state.lastRetryStatus = 0;
    clearRetryTimer();
  }

  async function reconcileConflict({ doc, docHash, seq, baseVersion }){
    let getRes;
    try{
      getRes = await apiFetch(`/api/maps/${encodeURIComponent(state.mapId)}`);
    }catch(err){
      if (state.skipLeaveGuard){ state.inFlight = false; return; }
      const draftOk = persistDraft(doc, { baseVersion });
      state.inFlight = false;
      const reason = err?.isTimeout
        ? '核对云端版本超时'
        : '核对云端版本时网络异常';
      scheduleAutoRetry({
        status: 0,
        baseStatus: err?.isTimeout ? 'error' : 'offline',
        baseMessage: `${reason}，${draftOk ? '改动已暂存在本机' : '没能暂存，请不要关闭页面'}`,
      });
      return;
    }

    if (state.skipLeaveGuard){ state.inFlight = false; return; }

    if (getRes.status === 401){
      const draftOk = persistDraft(doc, { baseVersion });
      state.halted = 'auth';
      state.inFlight = false;
      clearRetryTimer();
      setCloudStatus('auth', draftOk ? '登录已过期，当前改动已暂存在本机。' : '登录已过期，没能暂存，请不要关闭页面，建议立即导出当前地图备份。');
      return;
    }

    if (getRes.status === 404){
      const draftOk = persistDraft(doc, { baseVersion });
      state.halted = 'fatal';
      state.inFlight = false;
      clearRetryTimer();
      setCloudStatus('error', draftStatusMessage(extractErrorMessage(getRes.body, `云端地图不存在或无权访问，${draftOk ? '改动已暂存在本机。' : ''}`)));
      return;
    }

    if (!getRes.ok || !getRes.body?.document || typeof getRes.body.document !== 'object'){
      const draftOk = persistDraft(doc, { baseVersion });
      state.inFlight = false;
      const nonRetryable = getRes.status === 400 || getRes.status === 403 || getRes.status === 413;
      const baseMsg = extractErrorMessage(
        getRes.body,
        `核对云端版本失败（${getRes.status || '异常'}），${draftOk ? '改动已暂存在本机。' : '没能暂存，请不要关闭页面。'}`,
      );
      if (nonRetryable){
        state.halted = 'fatal';
        clearRetryTimer();
        setCloudStatus('error', draftStatusMessage(baseMsg));
        return;
      }
      scheduleAutoRetry({
        status: getRes.status,
        retryAfterMs: getRes.retryAfterMs,
        baseStatus: 'error',
        baseMessage: baseMsg,
      });
      return;
    }

    const cloudVersion = Number.isInteger(getRes.body.version)
      ? getRes.body.version
      : (Number(getRes.body.version) || baseVersion);
    const cloudUpdatedAt = typeof getRes.body.updatedAt === 'string' ? getRes.body.updatedAt : state.cloudUpdatedAt;
    const cloudHash = semanticKey(getRes.body.document);
    const matchesCurrent = Boolean(cloudHash) && cloudHash === docHash;
    const matchesUnacked = Boolean(cloudHash) && state.unackedHashes.has(cloudHash);

    if (matchesCurrent || matchesUnacked){
      if (matchesCurrent){
        applySavedSuccess({
          doc,
          docHash,
          seq,
          nextVersion: cloudVersion,
          nextUpdatedAt: cloudUpdatedAt,
        });
        state.inFlight = false;
        if (state.dirtySeq > state.savedSeq){
          void flushSaveNow();
          return;
        }
        state.unackedHashes.clear();
        clearDraft();
        setCloudStatus('saved', `已保存 · 版本 ${state.version}`);
        return;
      }
      // 云端已经是自己上一次发出的改动，采用云端版本号，继续保存剩余本地改动
      state.version = cloudVersion;
      if (cloudUpdatedAt) state.cloudUpdatedAt = cloudUpdatedAt;
      state.unackedHashes.delete(cloudHash);
      state.halted = '';
      state.barDismissedKey = '';
      state.retryAttempts = 0;
      state.lastRetryStatus = 0;
      clearRetryTimer();
      state.inFlight = false;
      void flushSaveNow();
      return;
    }

    // 内容确实不同 -> 真正的冲突
    const draftOk = persistDraft(doc, { baseVersion });
    state.halted = 'conflict';
    state.currentConflictDoc = doc;
    state.inFlight = false;
    clearRetryTimer();
    const conflictBase = '这张地图已在别处更新，自动保存已暂停。';
    setCloudStatus('conflict', draftOk ? conflictBase : draftStatusMessage(conflictBase));
  }

  async function flushSaveNow(options = {}){
    if (!state.active || state.skipLeaveGuard) return;
    if (state.halted === 'conflict' || state.halted === 'auth' || state.halted === 'fatal') return;
    if (state.inFlight) return;

    clearSaveTimer();
    clearRetryTimer();

    let doc;
    try{
      doc = options.preSerializedDoc || snapshotDocOnly(safeSerializeCurrent());
    }catch(err){
      setCloudStatus('error', err?.message || '地图序列化失败，未保存');
      return;
    }

    const docHash = semanticKey(doc);
    const seq = state.dirtySeq;
    const baseVersion = state.version;
    state.inFlight = true;
    setCloudStatus('saving', '正在保存到云端…');

    try{
      const res = await apiFetch(`/api/maps/${encodeURIComponent(state.mapId)}`, {
        method: 'PUT',
        rawBody: options.preEncodedBody,
        body: options.preEncodedBody === undefined ? { baseVersion, document: doc } : undefined,
        keepalive: Boolean(options.keepalive),
      });

      if (state.skipLeaveGuard){
        state.inFlight = false;
        return;
      }

      if (res.ok){
        const nextVersion = Number.isInteger(res.body?.version) ? res.body.version : baseVersion + 1;
        applySavedSuccess({
          doc,
          docHash,
          seq,
          nextVersion,
          nextUpdatedAt: res.body?.updatedAt,
        });

        // 保存期间又有改动：释放单飞后立即用新版本号再存一次
        if (state.dirtySeq > state.savedSeq){
          state.inFlight = false;
          void flushSaveNow();
          return;
        }
        state.unackedHashes.clear();
        clearDraft();
        state.inFlight = false;
        setCloudStatus('saved', `已保存 · 版本 ${state.version}`);
        return;
      }

      if (res.status === 401){
        const draftOk = persistDraft(doc, { baseVersion });
        state.halted = 'auth';
        state.inFlight = false;
        clearRetryTimer();
        setCloudStatus('auth', extractErrorMessage(res.body, draftOk ? '登录已过期，当前改动已暂存在本机。' : '登录已过期，没能暂存，请不要关闭页面，建议立即导出当前地图备份。'));
        return;
      }

      if (res.status === 409 && extractErrorCode(res.body) === 'VERSION_CONFLICT'){
        await reconcileConflict({ doc, docHash, seq, baseVersion });
        return;
      }

      const draftOk = persistDraft(doc, { baseVersion });

      // 400 / 403 / 404 / 413 / 其他非 429 的 4xx：不自动重试
      if (res.status === 400 || res.status === 403 || res.status === 404 || res.status === 413 || (res.status >= 400 && res.status < 500 && res.status !== 429)){
        state.halted = 'fatal';
        state.inFlight = false;
        clearRetryTimer();
        const defaultMsg = res.status === 413 ? '地图超过 2 MiB 限制'
          : res.status === 404
          ? '云端地图不存在或无权访问'
          : `保存被拒绝（${res.status}）`;
        const suffix = draftOk ? '，改动已暂存在本机。' : '。';
        setCloudStatus('error', draftStatusMessage(extractErrorMessage(res.body, `${defaultMsg}${suffix}`)));
        return;
      }

      // 5xx（含 502/504/503）：结果不确定，记录到 unackedHashes，供下次 409 核对
      if (res.status >= 500){
        recordUnackedHash(docHash);
      }

      state.inFlight = false;
      const fallbackMsg = res.status === 429
        ? '请求过于频繁，稍后将自动重试。'
        : (res.status >= 500
          ? `暂时连不上云端${draftOk ? '，改动已暂存在本机' : ''}`
          : `保存暂时失败（${res.status}）${draftOk ? '，改动已暂存在本机' : ''}`);
      scheduleAutoRetry({
        status: res.status,
        retryAfterMs: res.retryAfterMs,
        baseStatus: 'error',
        baseMessage: res.status >= 500 ? fallbackMsg : extractErrorMessage(res.body, fallbackMsg),
      });
    }catch(err){
      if (state.skipLeaveGuard){
        state.inFlight = false;
        return;
      }
      // 网络断开或超时：服务端可能已经写入，记录 hash 以便下次 409 自动核对
      recordUnackedHash(docHash);
      const draftOk = persistDraft(doc, { baseVersion });
      state.inFlight = false;
      const isTimeout = Boolean(err?.isTimeout);
      const baseMessage = isTimeout
        ? `保存请求超时${draftOk ? '，改动已暂存在本机' : ''}`
        : `网络异常${draftOk ? '，改动已暂存在本机' : ''}`;
      scheduleAutoRetry({
        status: 0,
        baseStatus: isTimeout ? 'error' : 'offline',
        baseMessage,
      });
    }
  }

  async function resolveLoadLatest(){
    if (checkExplicitLogout()) return;
    const ok = await confirmDialog({
      title: '载入云端最新版？',
      body: '载入云端最新版会丢弃你当前未保存的本地改动，确定继续吗？',
      confirmLabel: '丢弃改动并载入最新版',
      cancelLabel: '取消',
      danger: true,
    });
    if (!ok || checkExplicitLogout()) return;

    try{
      const res = await apiFetch(`/api/maps/${encodeURIComponent(state.mapId)}`);
      if (res.status === 401){
        setCloudStatus('auth', '登录已过期，请重新登录后再载入最新版。');
        return;
      }
      if (!res.ok || !res.body?.document){
        toast(extractErrorMessage(res.body, '读取云端最新版失败，请稍后重试。'));
        return;
      }
      if (usesDocumentMarkdown() && !await leaveDocumentMarkdown()) return;
      state.version = Number(res.body.version) || 1;
      state.cloudUpdatedAt = String(res.body.updatedAt || '');
      state.halted = '';
      state.currentConflictDoc = null;
      state.barDismissedKey = '';
      state.retryAttempts = 0;
      state.lastRetryStatus = 0;
      state.unackedHashes.clear();
      clearSaveTimer();
      clearRetryTimer();
      resetRenameState();
      clearDraft();
      applyCloudDocument(res.body.document, res.body.title);
      state.syncedTitle = state.title;
      state.dirtySeq = 0;
      state.savedSeq = 0;
      state.lastSavedHash = semanticKey(res.body.document);
      setCloudStatus('saved', `已载入云端最新版 · 版本 ${state.version}`);
      toast('已载入云端最新版');
    }catch{
      if (state.loggedOut) return;
      toast('网络异常，暂时无法读取云端最新版。');
    }
  }

  async function saveAsNewCloudMap(){
    if (checkExplicitLogout()) return;
    if (usesDocumentMarkdown() && mdSession?.dirty()){
      toast('请先保存 Markdown 或返回详情。');
      return;
    }
    let doc;
    try{
      doc = snapshotDocOnly(safeSerializeCurrent());
    }catch(err){
      toast('导出当前内容失败：' + (err?.message || '未知错误'));
      return;
    }
    const baseTitle = (state.title || S.name || '未命名地图').trim() || '未命名地图';
    const suffix = '（副本）';
    const newTitle = baseTitle.slice(0, Math.max(1, 80 - suffix.length)) + suffix;
    doc.name = newTitle;

    try{
      const res = await apiFetch('/api/maps', {
        method: 'POST',
        body: { title: newTitle, document: doc, expectedUserId: state.userId },
      });
      if (res.status === 401){
        const draftOk = persistDraft(doc);
        setCloudStatus('auth', draftOk ? '登录已过期，请重新登录后再另存为新地图。' : '登录已过期，没能暂存，请不要关闭页面，建议立即导出当前地图备份。');
        return;
      }
      if (!res.ok || !res.body?.id){
        if (res.status === 409 && res.body?.error?.code === 'ACCOUNT_CHANGED'){
          setCloudStatus('conflict', extractErrorMessage(res.body, '账号已切换，请刷新后重试。'));
          return;
        }
        const fallback = res.status === 409 ? '云端地图数量已达上限，请先删除不需要的地图。' : '另存为新地图失败，请稍后重试。';
        const msg = extractErrorMessage(res.body, fallback);
        // 另存失败：保持原有冲突状态和本机暂存
        toast(msg);
        return;
      }
      // 另存成功：先清计时器与旧暂存，放行离开守卫，直接进入新地图
      clearSaveTimer();
      clearRetryTimer();
      clearRenameRetryTimer();
      state.retryAttempts = 0;
      state.lastRetryStatus = 0;
      state.unackedHashes.clear();
      clearDraft();
      state.dirtySeq = 0;
      state.savedSeq = 0;
      state.halted = '';
      state.currentConflictDoc = null;
      state.skipLeaveGuard = true;
      state.status = 'saved';
      publishUnsaved();
      toast('已另存为新云端地图');
      goTo(`/app.html?cloud=${encodeURIComponent(res.body.id)}`);
    }catch{
      if (state.loggedOut) return;
      toast('网络异常，另存为新地图失败。');
    }
  }

  function scheduleRenameRetry({ targetTitle, status, retryAfterMs, baseMessage }){
    if (!state.active || state.skipLeaveGuard || state.halted === 'auth') return;
    if (state.pendingRenameTitle === null){
      state.pendingRenameTitle = targetTitle;
    }
    clearRenameRetryTimer();

    if (state.renameRetryAttempts >= MAX_AUTO_RETRIES){
      state.renameLastRetryStatus = status || 0;
      state.renameRetryExhausted = true;
      state.renameHint = '';
      state.renameError = `${baseMessage}。已自动重试 ${MAX_AUTO_RETRIES} 次仍未成功，请稍后重新改名或点击重试。`;
      toast(state.renameError);
      renderCloudBar();
      return;
    }

    const delayMs = status === 429 && Number.isFinite(retryAfterMs)
      ? retryAfterMs
      : Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_MS * (2 ** state.renameRetryAttempts));
    state.renameRetryAttempts += 1;
    state.renameLastRetryStatus = status || 0;
    state.renameNextRetryAt = Date.now() + delayMs;
    state.renameRetryExhausted = false;
    const secs = Math.max(1, Math.ceil(delayMs / 1000));
    state.renameError = baseMessage;
    state.renameHint = status === 429
      ? `标题将在 ${secs} 秒后按服务器要求自动重试`
      : `标题将在 ${secs} 秒后自动重试`;

    state.renameRetryTimer = setTimeout(() => {
      state.renameRetryTimer = 0;
      state.renameNextRetryAt = 0;
      if (!state.active || state.skipLeaveGuard || state.halted === 'auth' || state.renameInFlight) return;
      if (state.pendingRenameTitle === null) return;
      void runRenameLoop();
    }, delayMs);

    toast(`${baseMessage}，${state.renameHint}。`);
    renderCloudBar();
  }

  function tryImmediateResumeRename(){
    if (checkExplicitLogout() || !state.active || state.skipLeaveGuard || state.halted === 'auth' || state.renameInFlight) return;
    if (state.pendingRenameTitle === null || state.renameRetryExhausted) return;
    if (state.renameLastRetryStatus === 429 && state.renameNextRetryAt && Date.now() < state.renameNextRetryAt) return;
    clearRenameRetryTimer();
    void runRenameLoop();
  }

  function retryRenameNow(){
    if (!state.active || state.skipLeaveGuard || state.halted === 'auth' || state.pendingRenameTitle === null) return;
    clearRenameRetryTimer();
    state.renameRetryAttempts = 0;
    state.renameLastRetryStatus = 0;
    state.renameRetryExhausted = false;
    state.renameHint = '';
    renderCloudBar();
    void runRenameLoop();
  }

  function formatRenameNonRetryMessage(status, body){
    let fallback = '标题没有改成。';
    if (status === 400) fallback = '标题格式无效，没有改成。';
    else if (status === 403) fallback = '没有权限修改标题，没有改成。';
    else if (status === 404) fallback = '地图不存在或无权访问，标题没有改成。';
    const raw = extractErrorMessage(body, fallback);
    if (raw.includes('没有改成') || raw.includes('未修改') || raw.includes('没改成')) return raw;
    return `${raw}，标题没有改成。`;
  }

  function runRenameLoop(){
    if (state.renameInFlight) return state.renamePromise || Promise.resolve();
    state.renameInFlight = true;
    const loop = (async () => {
      try{
        while (state.pendingRenameTitle !== null && state.active && !state.skipLeaveGuard && state.halted !== 'auth'){
          const targetTitle = state.pendingRenameTitle;
          state.pendingRenameTitle = null;
          let res;
          try{
            res = await apiFetch(`/api/maps/${encodeURIComponent(state.mapId)}`, {
              method: 'PATCH',
              body: { title: targetTitle },
            });
          }catch(err){
            if (state.skipLeaveGuard) break;
            if (state.pendingRenameTitle !== null) continue;
            const isTimeout = Boolean(err?.isTimeout);
            scheduleRenameRetry({
              targetTitle,
              status: 0,
              baseMessage: isTimeout ? '标题修改请求超时，尚未同步' : '网络异常，标题修改尚未同步',
            });
            break;
          }
          if (state.skipLeaveGuard) break;
          if (res.status === 401){
            try{ persistDraft(safeSerializeCurrent(), { title: targetTitle }); }catch{ state.draftFailed = true; state.barDismissedKey = ''; }
            clearSaveTimer();
            clearRetryTimer();
            resetRenameState();
            state.halted = 'auth';
            setCloudStatus('auth', draftStatusMessage('登录已过期，标题修改还没同步到云端列表，当前改动已暂存在本机。'));
            break;
          }
          const nonRetryable = res.status === 400 || res.status === 403 || res.status === 404
            || (res.status >= 400 && res.status < 500 && res.status !== 429);
          if (nonRetryable){
            if (state.pendingRenameTitle !== null) continue;
            resetRenameState();
            if (state.syncedTitle){
              state.title = state.syncedTitle;
              S.name = state.syncedTitle;
              applyName();
            }
            toast(formatRenameNonRetryMessage(res.status, res.body));
            renderCloudBar();
            break;
          }
          if (!res.ok){
            const baseMessage = res.status === 429
              ? extractErrorMessage(res.body, '修改标题过于频繁，尚未同步')
              : extractErrorMessage(res.body, `服务器暂时异常（${res.status}），标题修改尚未同步`);
            if (res.status !== 429 && state.pendingRenameTitle !== null) continue;
            scheduleRenameRetry({
              targetTitle,
              status: res.status,
              retryAfterMs: res.retryAfterMs,
              baseMessage,
            });
            break;
          }
          if (typeof res.body?.updatedAt === 'string') state.cloudUpdatedAt = res.body.updatedAt;
          const confirmedTitle = typeof res.body?.title === 'string' ? res.body.title : targetTitle;
          state.syncedTitle = confirmedTitle;
          clearRenameRetryTimer();
          state.renameRetryAttempts = 0;
          state.renameLastRetryStatus = 0;
          state.renameRetryExhausted = false;
          state.renameError = '';
          // 只在没有更新的改名排队时才回写 UI，避免旧响应覆盖新标题
          if (state.pendingRenameTitle === null){
            state.title = confirmedTitle;
            S.name = confirmedTitle;
            applyName();
          }
          renderCloudBar();
        }
      }finally{
        state.renameInFlight = false;
        state.renamePromise = null;
        publishUnsaved();
      }
    })();
    state.renamePromise = loop;
    return loop;
  }

  function rename(newTitle){
    if (checkExplicitLogout() || !state.active || !state.mapId || state.skipLeaveGuard) return Promise.resolve();
    const trimmed = String(newTitle || '').trim().slice(0, 80);
    if (!trimmed) return Promise.resolve();
    state.title = trimmed;
    state.pendingRenameTitle = trimmed;
    publishUnsaved();
    state.renameRetryAttempts = 0;
    state.renameRetryExhausted = false;
    state.renameError = '';
    if (state.halted === 'auth'){
      try{ persistDraft(safeSerializeCurrent(), { title: trimmed }); }catch{ state.draftFailed = true; state.barDismissedKey = ''; }
      setCloudStatus('auth', draftStatusMessage('登录已过期，标题修改还没同步到云端列表，当前改动已暂存在本机。'));
      return Promise.resolve();
    }
    if (state.renameLastRetryStatus === 429 && state.renameNextRetryAt && Date.now() < state.renameNextRetryAt){
      renderCloudBar();
      return state.renamePromise || Promise.resolve();
    }
    clearRenameRetryTimer();
    if (state.renameInFlight) return state.renamePromise || Promise.resolve();
    return runRenameLoop();
  }

  function promptDraftRestore(draft, cloudTitle){
    const savedAt = new Date(draft.savedAt || NaN);
    const savedTime = Number.isNaN(savedAt.getTime()) ? '未知时间' : savedAt.toLocaleString();
    showStateOverlay({
      title: '发现未保存的本机暂存',
      body: `本机有一份未保存的改动（暂存时间：${savedTime}）。\n\n是否恢复这份暂存内容？选“丢弃暂存”将保留云端内容。`,
      actions: [
        {
          label: '丢弃暂存',
          onClick(){
            if (checkExplicitLogout()) return;
            clearDraft();
            setCloudStatus('saved', `已加载云端地图 · 版本 ${state.version}`);
            toast('已丢弃本机暂存');
          },
        },
        {
          label: '恢复暂存改动',
          primary: true,
          onClick(){
            if (checkExplicitLogout()) return;
            applyCloudDocument(draft.document, draft.title || cloudTitle);
            state.dirtySeq = 1;
            state.savedSeq = 0;
            setCloudStatus('dirty', '已恢复本机暂存，正在同步…');
            void flushSaveNow();
          },
        },
      ],
    });
  }

  async function boot(){
    if (!state.entry || checkExplicitLogout()) return;
    bindGlobalListeners();
    setCloudStatus('loading', '正在连接服务器，验证登录状态…');
    syncProjectPill();

    let slowHintShown = false;
    const slowTimer = setTimeout(() => {
      if (checkExplicitLogout()) return;
      slowHintShown = true;
      setCloudStatus('loading', '正在连接服务器，请稍候…');
      showStateOverlay({
        title: '正在连接服务器',
        body: '正在读取你的云端地图，请稍候…',
        actions: [
          { label: '返回云端地图', onClick: () => goTo(CLOUD_URL_MAPS) },
        ],
      });
    }, SLOW_BOOT_HINT_MS);

    const stopSlowHint = () => {
      clearTimeout(slowTimer);
      if (slowHintShown){
        slowHintShown = false;
        closeModal();
      }
    };

    // 0. 在首次读取 /api 之前检查并接管等待中的新版 Service Worker
    const swResult = await window.LiveDotSwUpdate?.ensureFreshServiceWorker?.({
      hasStartedEditing: () => state.active || state.dirtySeq > 0,
    });
    if (swResult && swResult.ok === false){
      stopSlowHint();
      const msg = swResult.message || '请关闭其他活点地图标签页后重试';
      setCloudStatus('error', msg);
      showStateOverlay({
        title: '无法更新页面',
        body: msg,
        actions: [
          { label: '返回云端地图', onClick: () => goTo(CLOUD_URL_MAPS) },
          { label: '重试', primary: true, onClick: () => { void boot(); } },
        ],
      });
      return;
    }

    // 1. 检查登录状态
    logoutSnapshot ??= sharedDraft.snapshotCloudLogouts();
    let meRes;
    try{
      meRes = await apiFetch('/api/auth/me', { timeoutMs: BOOT_TIMEOUT_MS });
    }catch(err){
      stopSlowHint();
      if (state.loggedOut) return;
      setCloudStatus('offline', err?.isTimeout ? '连接服务器超时，请检查网络或稍后重试。' : '无法连接服务器，请检查网络后重试。');
      showStateOverlay({
        title: '无法连接服务器',
        body: err?.isTimeout ? '暂时连不上云端，请稍后重试。' : '暂时无法验证登录状态，请检查网络后重试。',
        actions: [
          { label: '返回云端地图', onClick: () => goTo(CLOUD_URL_MAPS) },
          { label: '重试', primary: true, onClick: () => { void boot(); } },
        ],
      });
      return;
    }

    if (meRes.status === 401){
      stopSlowHint();
      goTo(loginUrl());
      return;
    }
    if (!meRes.ok || !meRes.body?.id){
      stopSlowHint();
      setCloudStatus('error', extractErrorMessage(meRes.body, '无法验证登录状态。'));
      showStateOverlay({
        title: '登录状态检查失败',
        body: extractErrorMessage(meRes.body, '服务器暂时异常，请稍后重试。'),
        actions: [
          { label: '返回云端地图', onClick: () => goTo(CLOUD_URL_MAPS) },
          { label: '重试', primary: true, onClick: () => { void boot(); } },
        ],
      });
      return;
    }

    state.userId = String(meRes.body.id);
    state.username = String(meRes.body.username || '');
    if (checkExplicitLogout()){
      stopSlowHint();
      return;
    }
    window.LiveDotCanvasAccount?.signedIn();

    // 2. 读取云端地图
    setCloudStatus('loading', slowHintShown ? '正在连接服务器，请稍候…' : '正在连接服务器，读取云端地图…');
    let mapRes;
    try{
      mapRes = await apiFetch(`/api/maps/${encodeURIComponent(state.mapId)}`, { timeoutMs: BOOT_TIMEOUT_MS });
    }catch(err){
      stopSlowHint();
      if (state.loggedOut) return;
      setCloudStatus('offline', err?.isTimeout ? '读取云端地图超时，请稍后重试。' : '网络异常，无法读取云端地图。');
      showStateOverlay({
        title: '读取地图失败',
        body: err?.isTimeout ? '暂时连不上云端，请稍后重试。' : '网络异常，无法读取云端地图，请重试。',
        actions: [
          { label: '返回云端地图', onClick: () => goTo(CLOUD_URL_MAPS) },
          { label: '重试', primary: true, onClick: () => { void boot(); } },
        ],
      });
      return;
    }

    stopSlowHint();

    if (mapRes.status === 401){
      goTo(loginUrl());
      return;
    }
    if (mapRes.status === 404){
      setCloudStatus('notfound', '地图不存在或无权访问');
      showStateOverlay({
        title: '地图不存在',
        body: extractErrorMessage(mapRes.body, '找不到这张云端地图，可能已被删除或你没有访问权限。'),
        actions: [
          { label: '返回云端地图列表', primary: true, onClick: () => goTo(CLOUD_URL_MAPS) },
        ],
      });
      return;
    }
    if (!mapRes.ok || !mapRes.body?.document){
      const msg = extractErrorMessage(mapRes.body, '读取云端地图失败，请稍后重试。');
      setCloudStatus('error', msg);
      showStateOverlay({
        title: '读取地图失败',
        body: msg,
        actions: [
          { label: '返回云端地图', onClick: () => goTo(CLOUD_URL_MAPS) },
          { label: '重试', primary: true, onClick: () => { void boot(); } },
        ],
      });
      return;
    }

    const cloudData = mapRes.body;
    const cloudVersion = Number(cloudData.version) || 1;
    const cloudTitle = String(cloudData.title || '未命名地图');
    const cloudUpdatedAt = String(cloudData.updatedAt || '');
    const cloudDoc = cloudData.document;

    state.mapId = String(cloudData.id || state.mapId);
    state.title = cloudTitle;
    state.syncedTitle = cloudTitle;
    state.version = cloudVersion;
    state.cloudUpdatedAt = cloudUpdatedAt;
    state.halted = '';
    state.skipLeaveGuard = false;
    state.draftFailed = false;
    state.retryAttempts = 0;
    state.lastRetryStatus = 0;
    state.unackedHashes.clear();
    clearSaveTimer();
    clearRetryTimer();
    resetRenameState();
    state.dirtySeq = 0;
    state.savedSeq = 0;
    state.lastSavedHash = semanticKey(cloudDoc);

    const activateWithDoc = (doc, title, onSuccess) => {
      try{
        applyCloudDocument(doc, title);
      }catch(err){
        state.active = false;
        const msg = err?.message ? `地图数据无法加载：${err.message}` : '地图数据格式异常，无法加载。';
        setCloudStatus('error', msg);
        showStateOverlay({
          title: '地图无法加载',
          body: msg,
          actions: [
            { label: '返回云端地图列表', onClick: () => goTo(CLOUD_URL_MAPS) },
            { label: '重试', primary: true, onClick: () => { void boot(); } },
          ],
        });
        return false;
      }
      state.active = true;
      onSuccess?.();
      return true;
    };

    // 3. 检查本机暂存
    const draft = readDraft(state.userId, state.mapId);
    if (draft){
      const sameContent = semanticKey(draft.document) === state.lastSavedHash;
      if (sameContent){
        clearDraft();
        activateWithDoc(cloudDoc, cloudTitle, () => {
          setCloudStatus('saved', `已加载云端地图 · 版本 ${state.version}`);
        });
        return;
      }
      const draftBase = Number(draft.baseVersion);
      const draftNewerTime = !cloudUpdatedAt || !draft.savedAt || Date.parse(draft.savedAt) >= Date.parse(cloudUpdatedAt);
      if (Number.isInteger(draftBase) && draftBase < cloudVersion){
        // 暂存的基准版本落后于云端：按冲突处理，载入暂存并暂停自动保存，让用户选择
        state.halted = 'conflict';
        state.currentConflictDoc = draft.document;
        activateWithDoc(draft.document, draft.title || cloudTitle, () => {
          setCloudStatus('conflict', '这张地图已在别处更新，自动保存已暂停。');
        });
        return;
      }
      if (!Number.isInteger(draftBase) || draftBase > cloudVersion){
        state.halted = 'conflict';
        state.currentConflictDoc = draft.document;
        activateWithDoc(draft.document, draft.title || cloudTitle, () => {
          setCloudStatus('conflict', '这张地图已在别处更新，自动保存已暂停。');
        });
        return;
      }
      if (draftNewerTime){
        // 基准版本一致且内容不同：先显示云端版本，弹框让用户选恢复或丢弃，不自动覆盖
        activateWithDoc(cloudDoc, cloudTitle, () => {
          setCloudStatus('dirty', '发现本机未保存暂存，等待你确认');
          promptDraftRestore(draft, cloudTitle);
        });
        return;
      }
      // 即使暂存时间较早，只要与云端不同也不静默覆盖，仍让用户决定
      activateWithDoc(cloudDoc, cloudTitle, () => {
        setCloudStatus('dirty', '发现本机暂存，等待你确认');
        promptDraftRestore(draft, cloudTitle);
      });
      return;
    }

    activateWithDoc(cloudDoc, cloudTitle, () => {
      setCloudStatus('saved', `已加载云端地图 · 版本 ${state.version}`);
    });
  }

  return {
    get active(){ return state.active; },
    get status(){ return state.status; },
    get userId(){ return state.userId; },
    get username(){ return state.username; },
    get mapId(){ return state.mapId; },
    get title(){ return state.title; },
    get version(){ return state.version; },
    get draftFailed(){ return state.draftFailed; },
    mapsUrl: CLOUD_URL_MAPS,
    isCloudEntry: () => state.entry,
    canEditMarkdown: () => state.active && !checkExplicitLogout() && !state.skipLeaveGuard,
    safeNextPath,
    loginUrl,
    draftKeyFor,
    clearCloudDrafts,
    boot,
    scheduleSave,
    flushSaveNow,
    syncBadge,
    onStatusClick: onStatusDotClick,
    rename,
    saveAsNew: saveAsNewCloudMap,
    loadLatest: resolveLoadLatest,
    hasUnsavedChanges,
    goToMaps: () => goTo(CLOUD_URL_MAPS),
  };
})();
window.LiveDotCloud = LiveDotCloud;
