import { SYNC_MODES, SYNC_STATUS, stableHash, stableStringify, validateForDraft } from './shared.mjs';

const noop = () => {};

function makeWriterId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveCandidateStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage; } catch { return null; }
}

function safeStorage(storage) {
  const memory = new Map();
  const getCandidate = () => resolveCandidateStorage(storage);
  return {
    getResult(key) {
      const candidate = getCandidate();
      if (candidate?.getItem) {
        try {
          const value = candidate.getItem(key);
          return { ok: true, persisted: true, value: value ?? null, error: null };
        } catch (error) {
          return { ok: false, persisted: false, value: memory.get(key) ?? null, error };
        }
      }
      return { ok: false, persisted: false, value: memory.get(key) ?? null, error: new Error('浏览器存储不可用') };
    },
    get(key) {
      return this.getResult(key).value;
    },
    set(key, value) {
      memory.set(key, value);
      const candidate = getCandidate();
      if (!candidate?.setItem) {
        return { ok: false, persisted: false, error: new Error('浏览器存储不可用') };
      }
      try {
        candidate.setItem(key, value);
        return { ok: true, persisted: true, error: null };
      } catch (error) {
        return { ok: false, persisted: false, error };
      }
    },
    remove(key) {
      memory.delete(key);
      const candidate = getCandidate();
      if (!candidate?.removeItem) {
        return { ok: false, persisted: false, error: new Error('浏览器存储不可用') };
      }
      try {
        candidate.removeItem(key);
        return { ok: true, persisted: true, error: null };
      } catch (error) {
        return { ok: false, persisted: false, error };
      }
    },
    canPersist(probeKey = 'live-dot-map:__probe__') {
      const candidate = getCandidate();
      if (!candidate?.setItem || !candidate?.removeItem) return false;
      try {
        candidate.setItem(probeKey, '1');
        candidate.removeItem(probeKey);
        return true;
      } catch {
        return false;
      }
    },
  };
}

function snapshotOfRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const meta = record.metadata && typeof record.metadata === 'object' ? record.metadata : {};
  return {
    savedAt: typeof record.savedAt === 'string' ? record.savedAt : null,
    hash: typeof record.hash === 'string' ? record.hash : null,
    writerId: typeof meta.writerId === 'string' ? meta.writerId : null,
    writeSeq: Number.isInteger(meta.writeSeq) ? meta.writeSeq : 0,
  };
}

function sameSnapshot(left, right) {
  if (left === null && right === null) return true;
  if (!left || !right) return false;
  return left.savedAt === right.savedAt
    && left.hash === right.hash
    && left.writerId === right.writerId
    && left.writeSeq === right.writeSeq;
}

function parseDraftRaw(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt', record: null, raw, error: new Error('草稿格式无效') };
    }
    if (parsed.schema !== 1 || !parsed.document || typeof parsed.document !== 'object' || Array.isArray(parsed.document)) {
      return { status: 'corrupt', record: null, raw, error: new Error('草稿结构不完整') };
    }
    return { status: 'ok', record: parsed, raw, error: null };
  } catch (error) {
    return { status: 'corrupt', record: null, raw, error };
  }
}

export function createDraftStore(options = {}) {
  const key = `${options.namespace ?? 'live-dot-map'}:${options.key ?? 'draft'}`;
  const store = safeStorage(options.storage);
  const writerId = String(options.writerId ?? makeWriterId());
  let knownSnapshot = null;
  let knownWriteSeq = 0;

  const rememberSnapshot = (record) => {
    const snap = snapshotOfRecord(record);
    knownSnapshot = snap;
    if (snap && snap.writeSeq > knownWriteSeq) knownWriteSeq = snap.writeSeq;
    return snap;
  };

  const inspect = () => {
    const result = store.getResult(key);
    if (!result.ok) {
      return { status: 'unavailable', record: null, raw: result.value, error: result.error };
    }
    if (!result.value) {
      return { status: 'empty', record: null, raw: null, error: null };
    }
    return parseDraftRaw(result.value);
  };

  const saveWithResult = (document, metadata = {}, saveOptions = {}) => {
    let currentWriteSeq = 0;
    if (saveOptions.checkConflict) {
      const current = inspect();
      if (current.status === 'unavailable') {
        return { ok: false, persisted: false, conflict: false, error: current.error, record: null, currentRecord: null };
      }
      if (current.status === 'corrupt') {
        return {
          ok: false,
          persisted: false,
          conflict: true,
          corrupt: true,
          error: new Error('原草稿数据已损坏，为避免覆盖原数据暂未写入'),
          record: null,
          currentRecord: null,
        };
      }
      if (current.status === 'ok') {
        const currentSnap = snapshotOfRecord(current.record);
        currentWriteSeq = currentSnap?.writeSeq ?? 0;
        const ownedBySelf = currentSnap?.writerId && currentSnap.writerId === writerId;
        if (!ownedBySelf && !sameSnapshot(currentSnap, knownSnapshot)) {
          return {
            ok: false,
            persisted: false,
            conflict: true,
            corrupt: false,
            error: new Error('另一个标签页已更新草稿'),
            record: null,
            currentRecord: current.record,
          };
        }
      } else if (knownSnapshot !== null) {
        currentWriteSeq = knownWriteSeq;
      }
    }
    const writeSeq = Math.max(knownWriteSeq, currentWriteSeq) + 1;
    const record = {
      schema: 1,
      savedAt: new Date().toISOString(),
      hash: stableHash(document),
      metadata: { ...metadata, writerId, writeSeq },
      document,
    };
    const writeResult = store.set(key, stableStringify(record));
    if (writeResult.persisted) {
      rememberSnapshot(record);
    }
    return {
      ok: writeResult.persisted,
      persisted: writeResult.persisted,
      conflict: false,
      corrupt: false,
      error: writeResult.error,
      record,
      currentRecord: null,
    };
  };

  return {
    key,
    writerId,
    inspect,
    canPersist: () => store.canPersist(`${key}:__probe__`),
    rememberSnapshot,
    getKnownSnapshot: () => (knownSnapshot ? { ...knownSnapshot } : null),
    load() {
      const inspected = inspect();
      if (inspected.status !== 'ok') return null;
      return inspected.record;
    },
    saveWithResult,
    save(document, metadata = {}, saveOptions = {}) {
      return saveWithResult(document, metadata, saveOptions).record;
    },
    clear() {
      knownSnapshot = null;
      return store.remove(key);
    },
  };
}

/**
 * 只读判断当前浏览器里是否有一张可恢复的未上传本地地图，并取出内容。
 * 不写入、不删除、不上传；供 /cloud/ 等页面读取使用。
 */
export function readUnuploadedLocalDraft(options = {}) {
  const store = options.draftStore ?? createDraftStore({
    namespace: options.namespace ?? 'live-dot-map',
    key: options.key ?? 'map',
    storage: options.storage,
  });
  const inspected = store.inspect();
  if (inspected.status !== 'ok') {
    return {
      hasDraft: false,
      key: store.key,
      reason: inspected.status,
      error: inspected.error ?? null,
    };
  }
  const record = inspected.record;
  if (record.metadata?.demoOnly === true) {
    return {
      hasDraft: false,
      key: store.key,
      reason: 'demo',
      error: null,
    };
  }
  let validated;
  try {
    validated = validateForDraft(record.document);
  } catch (error) {
    return {
      hasDraft: false,
      key: store.key,
      reason: 'invalid',
      error,
    };
  }
  if (!validated?.ok || !validated.document) {
    return {
      hasDraft: false,
      key: store.key,
      reason: 'invalid',
      error: new Error((validated?.errors ?? ['地图校验失败']).join('；')),
    };
  }
  const doc = validated.document;
  return {
    hasDraft: true,
    key: store.key,
    savedAt: typeof record.savedAt === 'string' ? record.savedAt : null,
    hash: typeof record.hash === 'string' ? record.hash : stableHash(record.document),
    metadata: record.metadata && typeof record.metadata === 'object' ? { ...record.metadata } : {},
    rawDocument: record.document,
    document: doc,
    name: String(doc.name || record.document.name || '未命名地图'),
    migrated: doc.version !== record.document.version,
    nodeCount: Array.isArray(doc.nodes) ? doc.nodes.length : 0,
    edgeCount: Array.isArray(doc.edges) ? doc.edges.length : 0,
    annCount: Array.isArray(doc.anns) ? doc.anns.length : 0,
  };
}

function responseError(response, body) {
  const message = body && typeof body.message === 'string' ? body.message : `请求失败 (${response.status})`;
  const error = new Error(message.slice(0, 240));
  error.status = response.status;
  error.code = typeof body?.code === 'string' ? body.code : 'HTTP_ERROR';
  error.details = body?.details;
  return error;
}

export function createCommandsClient(options = {}) {
  const baseUrl = String(options.baseUrl ?? '').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 15_000);
  const endpoint = options.endpoint ?? '/api/map/commands';
  if (!fetchImpl) return { send: async () => { throw new Error('当前浏览器没有 fetch，桥接不可用'); } };
  return {
    async send(envelope, requestOptions = {}) {
      const controller = new AbortController();
      const externalSignal = requestOptions.signal;
      const timer = setTimeout(() => controller.abort('timeout'), requestOptions.timeoutMs ?? timeoutMs);
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort(externalSignal.reason);
        else externalSignal.addEventListener('abort', () => controller.abort(externalSignal.reason), { once: true });
      }
      try {
        const response = await fetchImpl(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(envelope),
          signal: controller.signal,
          credentials: requestOptions.credentials ?? 'same-origin',
        });
        let body = null;
        try { body = await response.json(); } catch { /* 空响应也可由状态码判断 */ }
        if (!response.ok) throw responseError(response, body);
        return body ?? { ok: true };
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) {
          const timeout = new Error('桥接请求超时');
          timeout.code = 'BRIDGE_TIMEOUT';
          timeout.cause = error;
          throw timeout;
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function createSseClient(options = {}) {
  const EventSourceImpl = options.eventSourceFactory ?? globalThis.EventSource;
  const url = options.url;
  let source = null;
  let closed = false;
  let retryTimer = null;
  let lastEventId = options.lastEventId ?? null;
  const onCommand = options.onCommand ?? noop;
  const onError = options.onError ?? noop;
  const retryMs = Math.max(500, Number(options.retryMs) || 3000);

  const connect = () => {
    if (closed || !url || !EventSourceImpl) return null;
    try {
      const separator = String(url).includes('?') ? '&' : '?';
      const sourceUrl = lastEventId === null ? String(url) : `${url}${separator}lastEventId=${encodeURIComponent(lastEventId)}`;
      source = new EventSourceImpl(sourceUrl, options.eventSourceOptions);
      source.onmessage = (event) => {
        if (event?.lastEventId) lastEventId = event.lastEventId;
        try { onCommand(typeof event?.data === 'string' ? JSON.parse(event.data) : event?.data); }
        catch (error) { onError(Object.assign(new Error('桥接事件格式无效'), { code: 'INVALID_SSE_EVENT', cause: error })); }
      };
      source.onerror = (error) => {
        onError(Object.assign(new Error('桥接连接中断'), { code: 'SSE_ERROR', cause: error }));
        if (!closed && retryTimer === null) retryTimer = setTimeout(() => { retryTimer = null; connect(); }, retryMs);
      };
      return source;
    } catch (error) {
      onError(Object.assign(new Error('无法建立桥接连接'), { code: 'SSE_CONNECT_ERROR', cause: error }));
      return null;
    }
  };
  return {
    connect,
    close() {
      closed = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      source?.close?.();
      source = null;
    },
    get connected() { return Boolean(source); },
    get lastEventId() { return lastEventId; },
  };
}

function detectMode(options) {
  if (options.mode) return options.mode;
  if (options.bridgeUrl && typeof (options.eventSourceFactory ?? globalThis.EventSource) === 'function') return SYNC_MODES.BRIDGE;
  if (options.hasFileSystemAccess ?? ('showDirectoryPicker' in globalThis)) return SYNC_MODES.FILESYSTEM;
  return SYNC_MODES.DRAFT;
}

export function createSyncController(options = {}) {
  const listeners = new Map();
  const draft = options.draftStore ?? createDraftStore({ key: options.draftKey ?? 'map' });
  const mode = detectMode(options);
  const state = {
    mode,
    status: mode === SYNC_MODES.DRAFT ? SYNC_STATUS.DRAFT : SYNC_STATUS.IDLE,
    dirty: false,
    revision: Number.isInteger(options.revision) ? options.revision : 0,
    baselineHash: options.baselineHash ?? null,
    error: null,
    conflict: null,
  };
  let closed = false;
  let bridge = null;
  let commands = null;
  const emit = (event, payload) => {
    for (const listener of listeners.get(event) ?? []) {
      try { listener(payload, { ...state }); } catch { /* 观察者不应阻断同步 */ }
    }
  };
  const setState = (patch, event = 'status') => {
    Object.assign(state, patch);
    emit(event, { ...state });
  };
  const on = (event, listener) => {
    const bucket = listeners.get(event) ?? new Set();
    bucket.add(listener);
    listeners.set(event, bucket);
    return () => bucket.delete(listener);
  };
  const markDirty = (reason = 'edit') => {
    if (closed) return;
    setState({ dirty: true, status: SYNC_STATUS.DIRTY, error: null }, 'status');
    emit('dirty', { reason });
  };
  const markSaving = () => setState({ status: SYNC_STATUS.SAVING, error: null }, 'status');
  const markSaved = (metadata = {}) => setState({ dirty: false, status: SYNC_STATUS.SYNCED, error: null, conflict: null, ...metadata }, 'status');
  const markError = (error, metadata = {}) => {
    const normalized = error instanceof Error ? error : new Error(String(error));
    setState({ status: SYNC_STATUS.ERROR, error: normalized, ...metadata }, 'error');
    emit('status', { ...state });
  };
  const markConflict = (details = {}) => {
    setState({ status: SYNC_STATUS.CONFLICT, dirty: true, conflict: { ...details } }, 'conflict');
  };
  const saveDraftResult = (document, metadata = {}, saveOptions = {}) => {
    const result = draft.saveWithResult(document, { mode, ...metadata }, saveOptions);
    if (result.conflict) {
      setState({ status: SYNC_STATUS.CONFLICT, dirty: true, conflict: { reason: result.corrupt ? 'corrupt-draft' : 'multi-tab', currentRecord: result.currentRecord } }, 'conflict');
    } else if (!result.persisted) {
      setState({ status: SYNC_STATUS.ERROR, dirty: true, error: result.error ?? new Error('未能保存草稿') }, 'error');
      emit('status', { ...state });
    } else {
      setState({ status: state.dirty ? SYNC_STATUS.DIRTY : SYNC_STATUS.DRAFT }, 'status');
      emit('draft', result.record);
    }
    return result;
  };
  const saveDraft = (document, metadata = {}, saveOptions = {}) => saveDraftResult(document, metadata, saveOptions).record;
  const loadDraft = () => draft.load();
  const inspectDraft = () => draft.inspect();
  const clearDraft = () => { draft.clear(); emit('draft-cleared'); };
  const setBaseline = (documentOrHash, revision) => {
    const hash = typeof documentOrHash === 'string' ? documentOrHash : stableHash(documentOrHash);
    setState({ baselineHash: hash, revision: Number.isInteger(revision) ? revision : state.revision }, 'status');
    return hash;
  };
  const assertBase = (base = {}) => {
    const revisionMismatch = Number.isInteger(base.revision) && Number.isInteger(state.revision) && base.revision !== state.revision;
    const hashMismatch = Boolean(base.hash && state.baselineHash && base.hash !== state.baselineHash);
    if (revisionMismatch || hashMismatch) {
      markConflict({ expectedRevision: state.revision, receivedRevision: base.revision, expectedHash: state.baselineHash, receivedHash: base.hash });
      return false;
    }
    return true;
  };
  const connectBridge = (bridgeOptions = {}) => {
    if (!bridgeOptions.url && !options.bridgeUrl) return false;
    if (!(bridgeOptions.eventSourceFactory ?? options.eventSourceFactory ?? globalThis.EventSource)) {
      setState({ mode: SYNC_MODES.DRAFT, status: SYNC_STATUS.DEGRADED }, 'status');
      return false;
    }
    bridge?.close?.();
    bridge = createSseClient({
      url: bridgeOptions.url ?? options.bridgeUrl,
      eventSourceFactory: bridgeOptions.eventSourceFactory ?? options.eventSourceFactory,
      onCommand: (event) => emit('command', event),
      onError: (error) => markError(error, { status: SYNC_STATUS.DEGRADED }),
      retryMs: bridgeOptions.retryMs ?? options.retryMs,
    });
    bridge.connect();
    commands = createCommandsClient({ baseUrl: bridgeOptions.baseUrl ?? options.bridgeUrl, fetchImpl: bridgeOptions.fetchImpl ?? options.fetchImpl });
    setState({ mode: SYNC_MODES.BRIDGE, status: SYNC_STATUS.IDLE }, 'status');
    return true;
  };
  const sendCommand = async (envelope) => {
    if (!commands) throw new Error('尚未连接桥接服务');
    if (!assertBase({ revision: envelope?.baseRevision })) throw Object.assign(new Error('地图已发生冲突，请先刷新'), { code: 'CONFLICT' });
    markSaving();
    try {
      const result = await commands.send(envelope);
      setState({ revision: Number.isInteger(result?.revision) ? result.revision : state.revision }, 'status');
      markSaved();
      return result;
    } catch (error) {
      if (error?.status === 409 || error?.code === 'CONFLICT') markConflict({ error });
      else markError(error);
      throw error;
    }
  };
  const installCloseWarning = (target = globalThis) => {
    if (!target?.addEventListener) return noop;
    const handler = (event) => {
      if (!state.dirty && state.status !== SYNC_STATUS.CONFLICT) return undefined;
      event.preventDefault();
      event.returnValue = '还有未同步的地图改动';
      return event.returnValue;
    };
    target.addEventListener('beforeunload', handler);
    return () => target.removeEventListener?.('beforeunload', handler);
  };
  const close = () => {
    closed = true;
    bridge?.close?.();
    bridge = null;
    setState({ status: SYNC_STATUS.CLOSED }, 'status');
  };
  return {
    get state() { return { ...state }; },
    get mode() { return state.mode; },
    draftStore: draft,
    on,
    markDirty,
    markSaving,
    markSaved,
    markError,
    markConflict,
    saveDraft,
    saveDraftResult,
    loadDraft,
    inspectDraft,
    clearDraft,
    setBaseline,
    assertBase,
    connectBridge,
    sendCommand,
    installCloseWarning,
    close,
  };
}

