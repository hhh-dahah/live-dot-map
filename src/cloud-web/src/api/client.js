import { ensureFreshServiceWorker } from '../../../web/sw-update.mjs';

const DEFAULT_TIMEOUT_MS = 65_000;

let swReadyPromise = null;

/**
 * 在 /cloud/ 首次请求 /api 之前检查并接管等待中的旧版 Service Worker。
 * 直接复用 U1d 写好的 sw-update.mjs 模块，不另写一套。
 */
export async function ensureSwReadyBeforeApi() {
  if (!swReadyPromise) {
    swReadyPromise = ensureFreshServiceWorker().catch(() => ({
      ok: true,
      upgraded: false,
      reason: 'check-error',
    }));
  }
  const result = await swReadyPromise;
  if (result && result.ok === false) {
    // 允许用户点击“重试”时再次检查
    swReadyPromise = null;
    const err = new Error(result.message || '请关闭其他活点地图标签页后重试');
    err.code = 'SW_TAKEOVER_TIMEOUT';
    err.status = 0;
    throw err;
  }
  return result;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', isTimeout = false, isNetwork = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.isTimeout = isTimeout;
    this.isNetwork = isNetwork;
  }
}

function fallbackMessageByStatus(status, code) {
  if (code === 'BAD_CREDENTIALS') return '用户名或密码不正确，请再试一次。';
  if (code === 'USERNAME_TAKEN') return '这个用户名已经被注册了，请换一个试试。';
  if (code === 'MAP_LIMIT_REACHED') return '最多只能保存 50 张云端地图，请先删除不需要的地图。';
  if (code === 'TOO_MANY_ATTEMPTS' || status === 429) return '操作太频繁了，请稍后再试。';
  if (code === 'TOO_LARGE' || status === 413) return '内容超过大小限制，无法保存。';
  if (code === 'BACKEND_UNAVAILABLE' || status === 502) return '暂时连不上云端服务，请稍后再试。';
  if (code === 'UNAUTHENTICATED' || status === 401) return '登录已过期，请重新登录。';
  if (code === 'NOT_FOUND' || status === 404) return '找不到这张地图，可能已被删除。';
  if (status >= 500) return '云端服务暂时有点问题，请稍后再试。';
  return '请求没有成功，请稍后再试。';
}

export async function apiRequest(path, options = {}) {
  await ensureSwReadyBeforeApi();

  const method = String(options.method || 'GET').toUpperCase();
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers['X-LDM-Request'] = '1';
  }
  let body;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS;
  let timedOut = false;
  const timer = controller ? setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs) : 0;

  let resp;
  try {
    resp = await fetch(path, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller?.signal,
    });
  } catch {
    if (timedOut) {
      throw new ApiError('请求超时了，请检查网络或稍后再试。', {
        status: 0,
        code: 'TIMEOUT',
        isTimeout: true,
      });
    }
    throw new ApiError('网络连接中断，请检查网络后再试。', {
      status: 0,
      code: 'NETWORK_ERROR',
      isNetwork: true,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (resp.status === 204) {
    return null;
  }

  let data = null;
  const text = await resp.text().catch(() => '');
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!resp.ok) {
    const code = typeof data?.error?.code === 'string' ? data.error.code : '';
    const serverMsg = typeof data?.error?.message === 'string' ? data.error.message.trim() : '';
    const message = serverMsg ? serverMsg.slice(0, 200) : fallbackMessageByStatus(resp.status, code);
    throw new ApiError(message, { status: resp.status, code });
  }

  return data;
}

export const authApi = {
  me: () => apiRequest('/api/auth/me'),
  login: (username, password) => apiRequest('/api/auth/login', {
    method: 'POST',
    body: { username, password },
  }),
  register: (username, password) => apiRequest('/api/auth/register', {
    method: 'POST',
    body: { username, password },
  }),
  logout: () => apiRequest('/api/auth/logout', { method: 'POST' }),
};

export const mapsApi = {
  list: () => apiRequest('/api/maps'),
  create: (title, document, expectedUserId) => apiRequest('/api/maps', {
    method: 'POST',
    body: { title, document, expectedUserId },
  }),
  rename: (id, title) => apiRequest(`/api/maps/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { title },
  }),
  remove: (id) => apiRequest(`/api/maps/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }),
};
