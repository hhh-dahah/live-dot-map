import {
  SYNC_MODES,
  SYNC_STATUS,
  canonicalizeMarkdownFields,
  normalizeLegacyMap,
  stableHash,
  stableMarkdownPath,
  validateForDraft,
} from './shared.mjs';
import { createDraftStore, createSyncController, readUnuploadedLocalDraft } from './sync.mjs';
import { draftIdentity, isAnonymousCanvasDraft, rememberAnonymousCanvasDraft, resetCanvasAuth, retireAnonymousCanvasDraft, startCanvasAuth } from './canvas-auth.mjs';
import { EdgeSpatialIndex, ParallelIndex, buildEdgeIndex, cullPoints, visibleWorldBounds } from './scene-index.mjs';

const STATUS_LABEL = Object.freeze({
  [SYNC_STATUS.IDLE]: '待同步',
  [SYNC_STATUS.DRAFT]: '本地草稿',
  [SYNC_STATUS.DIRTY]: '有未同步改动',
  [SYNC_STATUS.SAVING]: '同步中',
  [SYNC_STATUS.SYNCED]: '已同步',
  [SYNC_STATUS.CONFLICT]: '存在冲突',
  [SYNC_STATUS.ERROR]: '同步错误',
  [SYNC_STATUS.DEGRADED]: '仅存本机',
  [SYNC_STATUS.CLOSED]: '已关闭',
});

const MODE_LABEL = Object.freeze({
  [SYNC_MODES.BRIDGE]: '桥接',
  [SYNC_MODES.FILESYSTEM]: '文件夹',
  [SYNC_MODES.DRAFT]: '草稿',
  [SYNC_MODES.EXPORT]: '导出',
});

function getGlobal(name) {
  try { return globalThis[name]; } catch { return undefined; }
}

function makeBadge(document) {
  if (!document?.createElement) return null;
  const existing = document.querySelector?.('[data-dotmap-sync]');
  if (existing) return existing;
  const badge = document.createElement('span');
  badge.dataset.dotmapSync = 'true';
  badge.setAttribute('role', 'status');
  badge.style.cssText = [
    'position:fixed', 'right:16px', 'bottom:14px', 'z-index:80', 'display:inline-flex',
    'align-items:center', 'gap:6px', 'padding:5px 9px', 'border:1px solid rgba(70,64,58,.18)',
    'border-radius:999px', 'background:rgba(255,253,248,.92)', 'color:#5b554e',
    'font:12px/1.2 system-ui,sans-serif', 'box-shadow:0 2px 12px rgba(50,40,30,.08)',
    'pointer-events:none',
  ].join(';');
  const dot = document.createElement('i');
  dot.setAttribute('aria-hidden', 'true');
  dot.style.cssText = 'width:7px;height:7px;border-radius:50%;background:#a59b91;display:inline-block;flex:none';
  const text = document.createElement('span');
  badge.append(dot, text);
  const mount = document.body ?? document.documentElement;
  mount?.appendChild(badge);
  badge._dot = dot;
  badge._text = text;
  return badge;
}

function updateBadge(badge, state) {
  if (!badge) return;
  const status = state?.status ?? SYNC_STATUS.IDLE;
  const mode = state?.mode ?? SYNC_MODES.DRAFT;
  const label = `${MODE_LABEL[mode] ?? mode} · ${STATUS_LABEL[status] ?? status}`;
  if (badge._text) badge._text.textContent = label;
  else badge.textContent = label;
  const colors = {
    [SYNC_STATUS.SYNCED]: '#4f8d65',
    [SYNC_STATUS.SAVING]: '#b48528',
    [SYNC_STATUS.DIRTY]: '#b48528',
    [SYNC_STATUS.CONFLICT]: '#b64a45',
    [SYNC_STATUS.ERROR]: '#b64a45',
    [SYNC_STATUS.DEGRADED]: '#8e6d29',
  };
  if (badge._dot) badge._dot.style.background = colors[status] ?? '#a59b91';
  badge.title = state?.error?.message ? String(state.error.message).slice(0, 240) : label;
}

function parseBridgeUrl(options = {}) {
  if (options.bridgeUrl) return String(options.bridgeUrl);
  try {
    const value = new URL(globalThis.location?.href ?? '').searchParams.get('bridge');
    if (!value) return null;
    const url = new URL(value, globalThis.location?.href);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.toString();
  } catch { return null; }
}

function scheduleWithRaf(callback) {
  const raf = getGlobal('requestAnimationFrame');
  if (typeof raf === 'function') return raf(callback);
  return setTimeout(callback, 16);
}

function wrapGlobal(name, wrapper) {
  const original = getGlobal(name);
  if (typeof original !== 'function' || original.__dotmapV2Wrapped) return null;
  const wrapped = wrapper(original);
  if (typeof wrapped !== 'function') return null;
  Object.defineProperty(wrapped, '__dotmapV2Wrapped', { value: true });
  Object.defineProperty(wrapped, '__dotmapV2Original', { value: original });
  try { globalThis[name] = wrapped; } catch { return null; }
  return wrapped;
}

function readSerializedState() {
  const serializer = getGlobal('serialize');
  if (typeof serializer !== 'function') return null;
  try {
    const value = serializer();
    if (typeof value === 'string') return JSON.parse(value);
    return value && typeof value === 'object' ? value : null;
  } catch { return null; }
}

function installRenderScheduler(options = {}) {
  if (options.coalesceRender === false) return null;
  let pending = false;
  let args = [];
  return wrapGlobal('render', (original) => function renderScheduled(...nextArgs) {
    args = nextArgs;
    if (pending) return undefined;
    pending = true;
    scheduleWithRaf(() => {
      pending = false;
      const callArgs = args;
      args = [];
      original.apply(this, callArgs);
    });
    return undefined;
  });
}

function installErrorReporting(sync, badge) {
  const target = globalThis;
  if (!target?.addEventListener) return () => {};
  const onError = (event) => {
    const message = event?.error?.message ?? event?.message ?? '页面脚本发生错误';
    sync.markError(new Error(String(message).slice(0, 240)));
    updateBadge(badge, sync.state);
  };
  const onRejection = (event) => {
    const reason = event?.reason;
    const message = reason?.message ?? reason ?? '异步操作失败';
    sync.markError(new Error(String(message).slice(0, 240)));
    updateBadge(badge, sync.state);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener?.('error', onError);
    target.removeEventListener?.('unhandledrejection', onRejection);
  };
}

function isCloudMode() {
  try { return Boolean(new URL(globalThis.location?.href ?? '').searchParams.get('cloud')?.trim()); }
  catch { return false; }
}

function isStressMode() {
  try { return Boolean(new URL(globalThis.location?.href ?? '').searchParams.get('stress')); }
  catch { return false; }
}

function isUrlEligibleForRestore() {
  try {
    const params = new URL(globalThis.location?.href ?? '').searchParams;
    if (params.get('cloud')?.trim()) return false;
    if (params.get('blank') === '1' || params.get('empty') === '1') return false;
    if (params.get('demo') === '1') return false;
    if (params.get('stress')) return false;
    if (params.get('from') === 'agent') return false;
    return true;
  } catch { return false; }
}

function isBridgeLaunchUrl() {
  try {
    const url = new URL(globalThis.location?.href ?? '');
    const isLoopback = globalThis.LiveDotEnv?.isLoopbackHost
      ? globalThis.LiveDotEnv.isLoopbackHost(url.hostname)
      : ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase());
    if (!isLoopback) return false;
    const token = url.searchParams.get('token');
    const project = url.searchParams.get('project') || globalThis.sessionStorage?.getItem?.('live-dot-map-project');
    const handle = globalThis.sessionStorage?.getItem?.('live-dot-map-project-handle');
    return Boolean(token || project || handle);
  } catch { return false; }
}

function getIOState() {
  try { return globalThis.LiveDotApp?.getIO?.() ?? null; } catch { return null; }
}

function notifyToast(message) {
  try { globalThis.toast?.(message); } catch { /* noop */ }
}

export function installWebRuntime(options = {}) {
  if (globalThis.__DOTMAP_V2?.version === 2) return globalThis.__DOTMAP_V2;
  const cloudMode = isCloudMode();
  const stressMode = isStressMode();
  const bridgeUrl = cloudMode ? null : parseBridgeUrl(options);
  const bridgeLaunch = Boolean(bridgeUrl) || isBridgeLaunchUrl();
  const draftStore = options.draftStore ?? createDraftStore({ key: options.draftKey ?? 'map' });
  const sync = createSyncController({
    ...options,
    draftStore,
    bridgeUrl,
    eventSourceFactory: options.eventSourceFactory,
    hasFileSystemAccess: options.hasFileSystemAccess ?? ('showDirectoryPicker' in globalThis),
  });
  const document = getGlobal('document');
  const badge = options.badge === false || cloudMode || globalThis.LiveDotBridge ? null : makeBadge(document);
  const draftState = {
    restored: false,
    restoreAttempted: false,
    restoring: false,
    hasLocalActivity: false,
    canSave: cloudMode || bridgeLaunch ? true : draftStore.canPersist(),
    failed: false,
    conflict: false,
    conflictNotified: false,
    corrupt: false,
    lastError: null,
  };
  if (!cloudMode && !bridgeLaunch && !draftState.canSave) {
    draftState.failed = true;
    draftState.lastError = new Error('浏览器禁止存储或空间已满');
  }
  const canUseLocalDraft = () => {
    if (cloudMode || stressMode || bridgeLaunch) return false;
    if (globalThis.LiveDotBridge?.active) return false;
    const io = getIOState();
    if (io?.hasMapFile || io?.hasDir || io?.readOnly) return false;
    return true;
  };
  const refreshStatusUI = () => {
    updateBadge(badge, sync.state);
    try { globalThis.syncBadge?.(); } catch { /* noop */ }
  };
  updateBadge(badge, sync.state);
  const timers = new Set();
  let closed = false;
  let draftTimer = null;
  let ownsCanvasDraft = false;

  const flushDraftNow = () => {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      timers.delete(draftTimer);
      draftTimer = null;
    }
    if (closed || draftState.restoring || !canUseLocalDraft()) return null;
    if (draftState.conflict) {
      refreshStatusUI();
      return { ok: false, persisted: false, conflict: true, error: draftState.lastError };
    }
    const current = readSerializedState();
    if (!current) return null;
    try {
      if (ownsCanvasDraft) {
        const previous = draftStore.inspect();
        if (previous.status !== 'empty' && !isAnonymousCanvasDraft(draftIdentity(previous.record))) {
          ownsCanvasDraft = false;
        }
      }
      const canonical = canonicalizeMarkdownFields(current);
      const validated = validateForDraft(canonical);
      const result = sync.saveDraftResult(canonical, {
        sourceVersion: canonical.version,
        migrated: validated.document?.version !== canonical.version,
        valid: validated.ok,
        hash: stableHash(canonical),
      }, { checkConflict: true });
      if (result.conflict) {
        draftState.conflict = true;
        draftState.corrupt = Boolean(result.corrupt);
        draftState.lastError = result.error;
        if (!draftState.conflictNotified) {
          draftState.conflictNotified = true;
          notifyToast(result.corrupt
            ? '原草稿数据已损坏，为避免覆盖原数据，本次改动暂未写入。'
            : '另一个标签页刚更新了地图，为避免覆盖，本页暂未自动写入。');
        }
      } else if (!result.persisted) {
        draftState.failed = true;
        draftState.canSave = false;
        draftState.lastError = result.error ?? new Error('浏览器存储不可用');
      } else {
        draftState.failed = false;
        draftState.canSave = true;
        draftState.lastError = null;
        if (ownsCanvasDraft) {
          const identity = draftIdentity(result.record);
          rememberAnonymousCanvasDraft(identity);
          try {
            history.replaceState({ ...history.state, ldmCanvasDraft: identity }, '');
          } catch { /* Reloads fall back to manual draft upload. */ }
        }
      }
      refreshStatusUI();
      return result;
    } catch (error) {
      draftState.failed = true;
      draftState.lastError = error;
      sync.markError(error);
      refreshStatusUI();
      return { ok: false, persisted: false, conflict: false, error };
    }
  };

  const scheduleDraft = () => {
    if (closed || draftState.restoring || !canUseLocalDraft()) return;
    if (draftState.conflict) {
      refreshStatusUI();
      return;
    }
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      timers.delete(draftTimer);
    }
    draftTimer = setTimeout(() => {
      draftTimer = null;
      flushDraftNow();
    }, Math.max(80, Number(options.draftDebounceMs) || 320));
    timers.add(draftTimer);
  };

  const markDirty = (reason) => {
    if (draftState.restoring) return;
    if (!canUseLocalDraft()) {
      // 项目/云端/桥接/只读模式下不碰浏览器本地草稿，也不让旧定时器覆盖
      if (draftTimer !== null) { clearTimeout(draftTimer); timers.delete(draftTimer); draftTimer = null; }
      return;
    }
    draftState.hasLocalActivity = true;
    sync.markDirty(reason);
    scheduleDraft();
    refreshStatusUI();
  };

  const hasPendingDraft = () => {
    if (!isUrlEligibleForRestore() || bridgeLaunch) return false;
    if (globalThis.LiveDotBridge?.active) return false;
    const io = getIOState();
    if (io?.hasMapFile || io?.hasDir || io?.readOnly) return false;
    return readUnuploadedLocalDraft({ draftStore }).hasDraft;
  };

  const tryRestore = () => {
    if (draftState.restoreAttempted) {
      return {
        restored: draftState.restored,
        status: draftState.corrupt ? 'corrupt' : (draftState.restored ? 'ok' : 'skipped'),
      };
    }
    draftState.restoreAttempted = true;
    if (!isUrlEligibleForRestore() || bridgeLaunch) return { restored: false, status: 'ineligible' };
    if (globalThis.LiveDotBridge?.active) return { restored: false, status: 'bridge' };
    const io = getIOState();
    if (io?.hasMapFile || io?.hasDir || io?.readOnly) return { restored: false, status: 'project-or-readonly' };
    if (draftState.hasLocalActivity || io?.hasSourceDocument) return { restored: false, status: 'already-active' };

    const inspected = draftStore.inspect();
    if (inspected.status === 'unavailable') {
      draftState.canSave = false;
      draftState.failed = true;
      draftState.lastError = inspected.error;
      refreshStatusUI();
      return { restored: false, status: 'unavailable' };
    }
    if (inspected.status === 'empty') {
      draftState.canSave = draftStore.canPersist();
      if (!draftState.canSave) draftState.failed = true;
      refreshStatusUI();
      return { restored: false, status: 'empty' };
    }
    if (inspected.status === 'corrupt') {
      draftState.corrupt = true;
      draftState.lastError = inspected.error;
      draftState.canSave = draftStore.canPersist();
      refreshStatusUI();
      notifyToast('本地草稿已损坏，已打开空白画布（原数据已保留）。');
      return { restored: false, status: 'corrupt' };
    }
    const record = inspected.record;
    if (record.metadata?.demoOnly === true) {
      return { restored: false, status: 'demo' };
    }
    let validated;
    try {
      validated = validateForDraft(record.document);
    } catch (error) {
      draftState.corrupt = true;
      draftState.lastError = error;
      refreshStatusUI();
      notifyToast('本地草稿已损坏，已打开空白画布（原数据已保留）。');
      return { restored: false, status: 'corrupt' };
    }
    if (!validated?.ok || !validated.document) {
      draftState.corrupt = true;
      draftState.lastError = new Error((validated?.errors ?? ['校验失败']).join('；'));
      refreshStatusUI();
      notifyToast('本地草稿已损坏，已打开空白画布（原数据已保留）。');
      return { restored: false, status: 'corrupt' };
    }
    const restorer = globalThis.LiveDotApp?.restoreLocalDraft;
    if (typeof restorer !== 'function') return { restored: false, status: 'no-restorer' };
    draftState.restoring = true;
    try {
      restorer(record.document);
      draftStore.rememberSnapshot(record);
      sync.setBaseline(record.document, Number.isInteger(record.document.revision) ? record.document.revision : 0);
      draftState.restored = true;
      draftState.canSave = draftStore.canPersist();
      if (!draftState.canSave) draftState.failed = true;
    } catch (error) {
      draftState.corrupt = true;
      draftState.lastError = error;
      notifyToast('本地草稿已损坏，已打开空白画布（原数据已保留）。');
      return { restored: false, status: 'corrupt' };
    } finally {
      draftState.restoring = false;
    }
    refreshStatusUI();
    return { restored: true, status: 'ok', name: String(record.document.name || '未命名地图') };
  };

  // 老画布仍使用 v1 serialize；这里仅在边界层规范 Markdown 路径，不改其内存结构。
  wrapGlobal('serialize', (original) => function serializeCanonical(...args) {
    const value = original.apply(this, args);
    if (!value || typeof value !== 'object') return value;
    return canonicalizeMarkdownFields(value);
  });
  for (const name of ['pushHistory', 'undo', 'redo', 'addNodeAt', 'addEdge', 'addAnnotation']) {
    wrapGlobal(name, (original) => function stateChangingAction(...args) {
      const result = original.apply(this, args);
      markDirty(name);
      return result;
    });
  }
  wrapGlobal('deserialize', (original) => function deserializeWithBaseline(...args) {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      timers.delete(draftTimer);
      draftTimer = null;
    }
    const result = original.apply(this, args);
    const input = args[0];
    if (input && typeof input === 'object') sync.setBaseline(input, Number.isInteger(input.revision) ? input.revision : 0);
    // 不在此处 clearDraft()：云端/项目/只读/恢复草稿都会调用 deserialize，绝不能清空浏览器里的旧草稿。
    if (!draftState.restoring) sync.markSaved();
    refreshStatusUI();
    return result;
  });
  wrapGlobal('writeMapNow', (original) => async function writeMapWithStatus(...args) {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      timers.delete(draftTimer);
      draftTimer = null;
    }
    sync.markSaving();
    updateBadge(badge, sync.state);
    try {
      const result = await original.apply(this, args);
      sync.markSaved({ mode: SYNC_MODES.FILESYSTEM });
      updateBadge(badge, sync.state);
      return result;
    } catch (error) {
      sync.markError(error);
      updateBadge(badge, sync.state);
      throw error;
    }
  });
  wrapGlobal('exportMap', (original) => function exportWithStatus(...args) {
    const result = original.apply(this, args);
    sync.markSaved({ mode: SYNC_MODES.EXPORT });
    updateBadge(badge, sync.state);
    return result;
  });
  installRenderScheduler(options);

  sync.on('status', () => updateBadge(badge, sync.state));
  sync.on('error', () => updateBadge(badge, sync.state));
  sync.on('conflict', () => updateBadge(badge, sync.state));

  const onPageHide = () => {
    if (draftTimer !== null) flushDraftNow();
  };
  const onBeforeUnload = (event) => {
    if (draftTimer !== null) flushDraftNow();
    if (cloudMode || !canUseLocalDraft()) return undefined;
    if (draftState.failed || draftState.conflict || sync.state.status === SYNC_STATUS.CONFLICT) {
      event?.preventDefault?.();
      const message = draftState.conflict
        ? '另一个标签页已更新草稿，本页改动暂未保存'
        : '浏览器未能保存当前改动，离开会丢失内容';
      if (event) event.returnValue = message;
      return message;
    }
    return undefined;
  };
  const onStorage = (event) => {
    if (closed || !canUseLocalDraft()) return;
    if (event?.key !== draftStore.key) return;
    if (event.storageArea && globalThis.localStorage && event.storageArea !== globalThis.localStorage) return;
    if (!draftState.hasLocalActivity) return;
    let incoming = null;
    if (event.newValue) {
      try { incoming = JSON.parse(event.newValue); } catch { incoming = null; }
    }
    if (incoming?.metadata?.writerId && incoming.metadata.writerId === draftStore.writerId) return;
    draftState.conflict = true;
    draftState.lastError = new Error('另一个标签页已更新草稿');
    if (!draftState.conflictNotified) {
      draftState.conflictNotified = true;
      notifyToast('另一个标签页刚更新了地图，为避免覆盖，本页暂未自动写入。');
    }
    sync.markConflict({ reason: 'multi-tab', currentRecord: incoming });
    refreshStatusUI();
  };
  if (globalThis.addEventListener) {
    if (!cloudMode) {
      globalThis.addEventListener('pagehide', onPageHide);
      globalThis.addEventListener('beforeunload', onBeforeUnload);
      globalThis.addEventListener('storage', onStorage);
    }
  }
  const removeErrorReporting = installErrorReporting(sync, badge);
  if (document?.addEventListener) document.addEventListener('dotmap:state-changed', (event) => markDirty(event?.detail?.reason ?? 'event'));

  // 明确配置 bridge 才连接；没有 bridge 时不产生网络请求，自动降级为 FSA/草稿。
  if (bridgeUrl) {
    sync.connectBridge({ url: bridgeUrl });
    updateBadge(badge, sync.state);
  }
  const current = readSerializedState();
  if (current) sync.setBaseline(current, Number.isInteger(current.revision) ? current.revision : 0);

  const localDraftApi = {
    key: draftStore.key,
    readUnuploadedLocalDraft: (opts = {}) => readUnuploadedLocalDraft({
      storage: opts.storage,
      namespace: opts.namespace,
      key: opts.key,
    }),
    hasPendingDraft,
    tryRestore,
    flushDraft: flushDraftNow,
    enableCanvasAuth(allowNew) {
      resetCanvasAuth();
      const current = draftStore.inspect();
      const identity = draftIdentity(current.record);
      ownsCanvasDraft = Boolean(
        (allowNew && current.status === 'empty') ||
        (identity && identity === history.state?.ldmCanvasDraft && isAnonymousCanvasDraft(identity))
      );
    },
    resetCanvasAuth,
    associateCanvasDraft() {
      ownsCanvasDraft = false;
      retireAnonymousCanvasDraft();
    },
    canvasAuthUrl(hasContent) {
      const result = hasContent ? flushDraftNow() : null;
      if (hasContent && !result?.persisted && canUseLocalDraft()) return null;
      return startCanvasAuth(ownsCanvasDraft && result?.persisted ? result.record : null);
    },
    wasRestored: () => draftState.restored,
    getStatus: () => ({
      canSave: draftState.canSave,
      failed: draftState.failed,
      conflict: draftState.conflict,
      corrupt: draftState.corrupt,
      restored: draftState.restored,
      error: draftState.lastError ? String(draftState.lastError.message || draftState.lastError) : null,
    }),
  };
  globalThis.LiveDotLocalDraft = localDraftApi;
  if (!cloudMode && !bridgeLaunch) {
    refreshStatusUI();
    if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      globalThis.dispatchEvent(new CustomEvent('dotmap:local-draft-ready'));
    }
  }

  // 撤销/重做与普通编辑一样必须走同一条草稿/桥接提交路径。
  // 旧画布没有公开 undo/redo 函数时，运行时只监听到按钮点击，导致
  // 内存已经恢复但刷新后又回到撤销前版本；这里把动作包裹为可持久化操作。

  const api = {
    version: 2,
    sync,
    badge,
    localDraft: localDraftApi,
    readUnuploadedLocalDraft: localDraftApi.readUnuploadedLocalDraft,
    captureState: readSerializedState,
    scheduleDraft,
    flushDraft: flushDraftNow,
    normalizeMap: normalizeLegacyMap,
    canonicalizeMarkdownFields,
    stableMarkdownPath,
    stableHash,
    createParallelIndex: (edges) => new ParallelIndex(edges),
    createEdgeIndex: buildEdgeIndex,
    EdgeSpatialIndex,
    visibleWorldBounds,
    cullPoints,
    close() {
      if (closed) return;
      closed = true;
      if (draftTimer !== null) clearTimeout(draftTimer);
      for (const timer of timers) clearTimeout(timer);
      globalThis.removeEventListener?.('pagehide', onPageHide);
      globalThis.removeEventListener?.('beforeunload', onBeforeUnload);
      globalThis.removeEventListener?.('storage', onStorage);
      removeErrorReporting();
      sync.close();
      updateBadge(badge, sync.state);
    },
  };
  globalThis.__DOTMAP_V2 = api;
  return api;
}

// 构建产物在普通浏览器中直接执行；测试/嵌入场景可以显式传 options。
if (typeof globalThis.document !== 'undefined' && !globalThis.LiveDotEnv?.isPractice?.()) installWebRuntime();
