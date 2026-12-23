import { createDraftStore, readUnuploadedLocalDraft } from './sync.mjs';

const FLOW_KEY = 'ldm-canvas-auth:v1';
const ERROR_KEY = `${FLOW_KEY}:error`;
const ANONYMOUS_DRAFT_KEY = `${FLOW_KEY}:anonymous-draft`;
const MAX_AGE_MS = 30 * 60 * 1000;

export function draftIdentity(record) {
  const { writerId, writeSeq } = record?.metadata ?? {};
  return writerId && Number.isInteger(writeSeq) && record?.hash
    ? `${writerId}:${writeSeq}:${record.hash}` : null;
}

export function isAnonymousCanvasDraft(identity) {
  try {
    return Boolean(identity && sessionStorage.getItem(ANONYMOUS_DRAFT_KEY) === identity
      && localStorage.getItem(ANONYMOUS_DRAFT_KEY) === identity);
  } catch {
    return false;
  }
}

export function rememberAnonymousCanvasDraft(identity) {
  if (!identity) return;
  try {
    sessionStorage.setItem(ANONYMOUS_DRAFT_KEY, identity);
    localStorage.setItem(ANONYMOUS_DRAFT_KEY, identity);
  } catch {
    // Automatic upload requires both markers.
  }
}

export function retireAnonymousCanvasDraft() {
  resetCanvasAuth();
  try {
    localStorage.removeItem(ANONYMOUS_DRAFT_KEY);
    sessionStorage.removeItem(ANONYMOUS_DRAFT_KEY);
  } catch {
    // Local document data is deliberately left intact.
  }
}

export function startCanvasAuth(record) {
  try {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    const identity = draftIdentity(record);
    const draft = isAnonymousCanvasDraft(identity) ? identity : null;
    sessionStorage.setItem(FLOW_KEY, JSON.stringify({ token, draft, at: Date.now() }));
    if (draft) localStorage.setItem(FLOW_KEY, token);
    return `/cloud/#/login?canvas=${token}`;
  } catch {
    return '/cloud/#/login';
  }
}

export function readCanvasAuth(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null;
  try {
    const flow = JSON.parse(sessionStorage.getItem(FLOW_KEY));
    const age = Date.now() - flow?.at;
    return flow?.token === token && age >= 0 && age < MAX_AGE_MS ? flow : null;
  } catch {
    return null;
  }
}

export function cancelCanvasAuth(token) {
  try {
    if (!token || JSON.parse(sessionStorage.getItem(FLOW_KEY))?.token !== token) return;
    sessionStorage.removeItem(FLOW_KEY);
    if (localStorage.getItem(FLOW_KEY) === token) localStorage.removeItem(FLOW_KEY);
  } catch {
    // Storage may be disabled.
  }
}

export function resetCanvasAuth() {
  try {
    cancelCanvasAuth(JSON.parse(sessionStorage.getItem(FLOW_KEY))?.token);
  } catch {
    // Storage may be disabled.
  }
}

export async function completeCanvasAuth(token, createMap, userId) {
  const consume = () => {
    const flow = readCanvasAuth(token);
    if (!flow) return null;
    const pending = isAnonymousCanvasDraft(flow.draft) && localStorage.getItem(FLOW_KEY) === token;
    cancelCanvasAuth(token);
    return pending ? flow.draft : null;
  };
  try {
    // Duplicating the authentication tab can copy sessionStorage, but only one tab may consume the flow.
    if (!navigator.locks) {
      const pending = isAnonymousCanvasDraft(readCanvasAuth(token)?.draft) && localStorage.getItem(FLOW_KEY) === token;
      cancelCanvasAuth(token);
      if (pending) throw new Error('此浏览器无法安全地自动保存，请手动保存。');
      return null;
    }
    const expected = await navigator.locks.request(FLOW_KEY, consume);
    if (!expected) return null;
    const store = createDraftStore({ key: 'map' });
    const draft = readUnuploadedLocalDraft({ draftStore: store });
    if (!draft.hasDraft || draftIdentity(draft) !== expected || !isAnonymousCanvasDraft(expected)) return null;
    retireAnonymousCanvasDraft();
    const title = Array.from(draft.name.trim()).slice(0, 80).join('') || '未命名地图';
    const document = { ...draft.document, name: title };
    const created = await createMap(title, document, userId);
    if (!created?.id) throw new Error('保存响应未返回地图编号。');
    if (draftIdentity(store.load()) === expected) store.clear();
    return `/app.html?cloud=${encodeURIComponent(created.id)}`;
  } catch (err) {
    const reason = err?.status === 413 || err?.code === 'TOO_LARGE'
      ? '地图正文超过 2 MiB 限制'
      : err?.message;
    try {
      sessionStorage.setItem(ERROR_KEY, JSON.stringify({
        userId,
        message: reason
          ? `${reason} 本地内容已保留。`
          : '保存到云端失败，本地内容已为你保留，可稍后再试。',
      }));
    } catch {
      // The local draft is independent of sessionStorage.
    }
    return null;
  }
}

export function takeCanvasAuthError(userId) {
  try {
    const error = JSON.parse(sessionStorage.getItem(ERROR_KEY));
    sessionStorage.removeItem(ERROR_KEY);
    if (userId && error?.userId === userId) return error.message;
  } catch {
    // Storage may be disabled.
  }
  return '';
}
