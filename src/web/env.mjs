const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackHost(hostname) {
  const normalized = String(hostname || '').trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized);
}

/**
 * 判断当前页面是否为“线上”环境：
 * http(s) 且主机名不是 127.0.0.1、localhost、[::1]。
 * 支持在测试中通过 globalThis.__LIVEDOT_FORCE_ONLINE__ (boolean) 显式模拟。
 */
export function isOnlineEnv(loc = globalThis.location) {
  if (typeof globalThis.__LIVEDOT_FORCE_ONLINE__ === 'boolean') {
    return globalThis.__LIVEDOT_FORCE_ONLINE__;
  }
  if (!loc) return false;
  const protocol = String(loc.protocol || '').toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') return false;
  const hostname = String(loc.hostname || '').trim().toLowerCase();
  if (!hostname) return false;
  return !isLoopbackHost(hostname);
}

if (typeof globalThis.window !== 'undefined') {
  globalThis.window.LiveDotEnv = {
    isLoopbackHost,
    isOnline: isOnlineEnv,
    isPractice: () => new URLSearchParams(globalThis.location.search).get('tour') === '1',
  };
}
