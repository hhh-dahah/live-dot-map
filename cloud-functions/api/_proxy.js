// EdgeOne Node Cloud Function 转发核心逻辑（与平台入口解耦，便于单元测试和本地联调复用）。
// 严格遵循《接口约定.md》第 2、5、6 节。

export const MAX_REQUEST_BODY_BYTES = 2_621_440; // 2.5 MiB
export const MAX_RESPONSE_BODY_BYTES = 4 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 55_000;

export const ALLOWED_REQUEST_HEADERS = Object.freeze([
  'content-type',
  'accept',
  'cookie',
  'x-ldm-request',
]);

const SKIPPED_RESPONSE_HEADERS = new Set([
  'set-cookie',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  // fetch 已自动解压响应体，透传这两个头可能导致长度/编码不匹配
  'content-encoding',
  'content-length',
]);

const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const SESSION_COOKIE = /^ldm_session=/;

/**
 * 统一构造符合接口约定的 JSON 错误响应，禁止携带内部地址或堆栈信息。
 */
export function jsonErrorResponse(status, code, message) {
  return new Response(
    JSON.stringify({ error: { code, message } }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    },
  );
}

function readEnv(context, key) {
  const ctxVal = context?.env?.[key];
  if (typeof ctxVal === 'string') return ctxVal;
  if (typeof process !== 'undefined' && typeof process.env?.[key] === 'string') {
    return process.env[key];
  }
  return '';
}

/**
 * 校验并规范化后端基地址；仅允许 http/https，不允许凭证、查询串或片段。
 */
export function parseBackendBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;

  const basePath = parsed.pathname.replace(/\/+$/, '');
  return {
    origin: parsed.origin,
    protocol: parsed.protocol,
    host: parsed.host,
    basePath: basePath === '/' ? '' : basePath,
  };
}

/**
 * 从原始 URL 字符串提取路径和查询串（不做 dot-segment 折叠）。
 */
function extractRawPathAndSearch(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return null;

  let rest = rawUrl;
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(rest)) {
    const schemeEnd = rest.indexOf('://');
    const afterScheme = rest.slice(schemeEnd + 3);
    const slashIdx = afterScheme.indexOf('/');
    const queryIdx = afterScheme.indexOf('?');
    const hashIdx = afterScheme.indexOf('#');
    const candidates = [slashIdx, queryIdx, hashIdx].filter((i) => i >= 0);
    if (candidates.length === 0) return { rawPath: '/', rawSearch: '' };
    const start = Math.min(...candidates);
    rest = afterScheme.slice(start);
    if (rest.startsWith('?') || rest.startsWith('#')) {
      rest = '/' + rest;
    }
  }

  const hashIdx = rest.indexOf('#');
  if (hashIdx >= 0) {
    rest = rest.slice(0, hashIdx);
  }
  const queryIdx = rest.indexOf('?');
  const rawPath = queryIdx >= 0 ? rest.slice(0, queryIdx) : rest;
  const rawSearch = queryIdx >= 0 ? rest.slice(queryIdx) : '';
  return { rawPath, rawSearch };
}

/**
 * 校验请求路径必须位于 /api 或 /api/* 下，且不包含穿越、反斜杠、双斜杠或编码绕过。
 * 返回 { targetUrl } 或 { errorResponse }。
 */
export function buildBackendTargetUrl(backend, rawUrl) {
  const parts = extractRawPathAndSearch(rawUrl);
  if (!parts) {
    return { errorResponse: jsonErrorResponse(400, 'INVALID_INPUT', '请求路径不合法') };
  }

  const { rawPath, rawSearch } = parts;

  // 只允许 /api 或 /api/*，如 //evil.com、/other、/api2/* 一律拒绝
  if (rawPath !== '/api' && !rawPath.startsWith('/api/')) {
    return { errorResponse: jsonErrorResponse(404, 'NOT_FOUND', '接口路径不存在') };
  }

  // 拒绝双斜杠、反斜杠、控制字符和空字节
  if (
    rawPath.includes('//') ||
    rawPath.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(rawPath) ||
    /%5c/i.test(rawPath) ||
    /%00/i.test(rawPath) ||
    /%2f/i.test(rawPath)
  ) {
    return { errorResponse: jsonErrorResponse(400, 'INVALID_INPUT', '请求路径不合法') };
  }

  // 逐段校验 dot-segment（覆盖 ..、.、%2e%2e 等编码形式）
  const segments = rawPath.split('/');
  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i];
    let decoded;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return { errorResponse: jsonErrorResponse(400, 'INVALID_INPUT', '请求路径不合法') };
    }
    if (
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      /[\x00-\x1f\x7f]/.test(decoded)
    ) {
      return { errorResponse: jsonErrorResponse(400, 'INVALID_INPUT', '请求路径不合法') };
    }
  }

  // 始终从 backend.origin 构造，杜绝协议相对路径或 host 注入改变目标地址
  const target = new URL(backend.origin);
  target.pathname = `${backend.basePath}${rawPath}`;
  target.search = rawSearch;
  target.hash = '';

  const expectedPrefix = `${backend.basePath}/api`;
  if (
    target.origin !== backend.origin ||
    target.protocol !== backend.protocol ||
    target.host !== backend.host ||
    (target.pathname !== expectedPrefix && !target.pathname.startsWith(`${expectedPrefix}/`))
  ) {
    return { errorResponse: jsonErrorResponse(400, 'INVALID_INPUT', '请求路径不合法') };
  }

  return { targetUrl: target.toString() };
}

function normalizeClientIp(rawIp) {
  if (typeof rawIp !== 'string') return '';
  const trimmed = rawIp.trim();
  if (!trimmed || trimmed.length > 64) return '';
  if (/[\r\n\x00-\x1f\x7f]/.test(trimmed)) return '';
  return trimmed;
}

/**
 * 构建转发给后端的请求头：严格白名单 + 注入代理密钥与平台真实客户端 IP。
 */
export function buildUpstreamHeaders(incomingHeaders, proxySecret, clientIp) {
  const headers = new Headers();
  if (incomingHeaders && typeof incomingHeaders.get === 'function') {
    for (const name of ALLOWED_REQUEST_HEADERS) {
      let value = incomingHeaders.get(name);
      if (name === 'cookie' && value !== null) {
        value = value.split(';').map(part => part.trim()).filter(part => SESSION_COOKIE.test(part)).join('; ') || null;
      }
      if (value !== null) {
        headers.set(name, value);
      }
    }
  }
  headers.set('x-ldm-proxy-secret', proxySecret);
  const safeIp = normalizeClientIp(clientIp);
  if (safeIp) {
    headers.set('x-ldm-client-ip', safeIp);
  }
  return headers;
}

export async function readBoundedBody(request, maxBytes = MAX_REQUEST_BODY_BYTES) {
  const declaredLen = request.headers.get('content-length');
  if (declaredLen !== null) {
    const trimmed = declaredLen.trim();
    if (/^\d+$/.test(trimmed) && Number(trimmed) > maxBytes) {
      return { tooLarge: true, body: null };
    }
  }

  // EdgeOne 的请求流不可用；平台另有 6 MB 上限，限制了一次性读取的内存。
  const body = await request.arrayBuffer();
  if (body.byteLength > maxBytes) {
    return { tooLarge: true, body: null };
  }
  return { tooLarge: false, body: body.byteLength ? body : undefined };
}

async function readBoundedResponseBody(response, maxBytes) {
  if (!response.body) {
    return { tooLarge: false, body: undefined };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // 取消失败不影响返回 413
        }
        return { tooLarge: true, body: null };
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // 已释放或已取消
    }
  }

  if (total === 0) {
    return { tooLarge: false, body: undefined };
  }
  if (chunks.length === 1) {
    return { tooLarge: false, body: chunks[0] };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { tooLarge: false, body: merged };
}

function getSetCookies(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  if (typeof headers.raw === 'function') {
    const raw = headers.raw();
    if (Array.isArray(raw?.['set-cookie'])) {
      return raw['set-cookie'];
    }
  }
  const combined = headers.get?.('set-cookie');
  // A comma inside Expires is followed by a date, not another cookie pair.
  return combined ? combined.split(/,\s*(?=[!#$%&'*+\-.^_`|~\w]+=)/) : [];
}

export function copyDownstreamHeaders(backendHeaders) {
  const sessions = getSetCookies(backendHeaders).filter(cookie => SESSION_COOKIE.test(cookie.trimStart()));
  if (sessions.length > 1) throw new Error('Multiple upstream session cookies');
  const headers = new Headers();
  if (backendHeaders && typeof backendHeaders.forEach === 'function') {
    backendHeaders.forEach((value, key) => {
      if (!SKIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) {
        headers.set(key, value);
      }
    });
  }
  if (sessions.length === 1) headers.set('set-cookie', sessions[0]);
  headers.set('cache-control', 'no-store');
  return headers;
}

/**
 * 核心转发函数：将 EdgeOne / 本地联调收到的 /api/* 请求安全转发至 Spring Boot 后端。
 *
 * @param {object} context - EdgeOne context（含 request、env、clientIp）
 * @param {object} [options] - 测试/联调注入项（fetchImpl、timeoutMs、maxBodyBytes、rawTarget）
 * @returns {Promise<Response>}
 */
export async function forwardApiRequest(context, options = {}) {
  const request = context?.request;
  if (!request) {
    return jsonErrorResponse(400, 'INVALID_INPUT', '缺少请求对象');
  }

  const backend = parseBackendBaseUrl(readEnv(context, 'LDM_BACKEND_URL'));
  const proxySecret = readEnv(context, 'LDM_PROXY_SECRET').trim();
  if (!backend || !proxySecret) {
    return jsonErrorResponse(500, 'INTERNAL_ERROR', '服务配置不完整');
  }

  const rawTarget = typeof options.rawTarget === 'string' ? options.rawTarget : request.url;
  const built = buildBackendTargetUrl(backend, rawTarget);
  if (built.errorResponse) {
    return built.errorResponse;
  }

  const method = (request.method || 'GET').toUpperCase();
  const maxBodyBytes = options.maxBodyBytes ?? MAX_REQUEST_BODY_BYTES;
  let body;

  if (method !== 'GET' && method !== 'HEAD') {
    let readResult;
    try {
      readResult = await readBoundedBody(request, maxBodyBytes);
    } catch {
      return jsonErrorResponse(400, 'INVALID_INPUT', '读取请求体失败');
    }
    if (readResult.tooLarge) {
      return jsonErrorResponse(413, 'TOO_LARGE', '请求体超过 2.5 MiB 限制');
    }
    body = readResult.body;
  }

  const upstreamHeaders = buildUpstreamHeaders(request.headers, proxySecret, context?.clientIp);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let onAbort;
  try {
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    const complete = async () => {
      const backendResponse = await fetchImpl(built.targetUrl, {
        method,
        headers: upstreamHeaders,
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      const nullBody = method === 'HEAD' || NULL_BODY_STATUSES.has(backendResponse.status);
      const buffered = nullBody ? null : await readBoundedResponseBody(backendResponse, MAX_RESPONSE_BODY_BYTES);
      if (buffered?.tooLarge) throw new Error('Upstream response is too large');
      return new Response(buffered?.body ?? null, {
        status: backendResponse.status,
        statusText: backendResponse.statusText,
        headers: copyDownstreamHeaders(backendResponse.headers),
      });
    };
    return await Promise.race([aborted, complete()]);
  } catch {
    controller.abort();
    return jsonErrorResponse(502, 'BACKEND_UNAVAILABLE', '后端服务暂时不可用，请稍后重试');
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
  }
}
