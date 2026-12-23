export const DEFAULT_NEXT_PATH = '/cloud/#/maps';

/**
 * 校验登录/注册后的跳转地址 next（遵循接口约定第 7 节）：
 * 只接受本站的 /app.html 或 /cloud/ 开头的路径，防止跳到外站。
 */
export function safeNextPath(raw, origin = globalThis.location?.origin) {
  if (typeof raw !== 'string') return DEFAULT_NEXT_PATH;
  const val = raw.trim();
  if (!val || val.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(val)) {
    return DEFAULT_NEXT_PATH;
  }
  const baseOrigin = origin || 'http://127.0.0.1';
  try {
    const parsed = new URL(val, baseOrigin);
    if (parsed.origin !== baseOrigin) return DEFAULT_NEXT_PATH;
    const p = parsed.pathname;
    if (p === '/app.html' || p === '/cloud/' || p.startsWith('/cloud/')) {
      return parsed.pathname + parsed.search + parsed.hash;
    }
    return DEFAULT_NEXT_PATH;
  } catch {
    return DEFAULT_NEXT_PATH;
  }
}

export function isSafeCustomNext(raw, origin = globalThis.location?.origin) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const safe = safeNextPath(raw, origin);
  return safe !== DEFAULT_NEXT_PATH;
}
