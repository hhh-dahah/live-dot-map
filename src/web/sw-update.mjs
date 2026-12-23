export const SW_SKIP_WAITING_MESSAGE = Object.freeze({ type: 'SKIP_WAITING' });
export const SW_TAKEOVER_TIMEOUT_MS = 8000;
export const SW_TAKEOVER_TIMEOUT_MESSAGE = '请关闭其他活点地图标签页后重试';

function withTimeout(promise, ms, onTimeout) {
  const limit = Math.max(0, Number(ms) || 0);
  if (!limit) return Promise.resolve().then(() => onTimeout());
  let timer = 0;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      timer = 0;
      try { resolve(onTimeout()); } catch (err) { reject(err); }
    }, limit);
    Promise.resolve(promise).then(
      (value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function waitForInstalled(worker, timeoutMs) {
  if (!worker) return Promise.resolve('none');
  if (worker.state === 'installed' || worker.state === 'activated') return Promise.resolve(worker.state);
  if (worker.state === 'redundant') return Promise.resolve('redundant');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      resolve(state);
    };
    const onState = () => {
      if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
        finish(worker.state);
      }
    };
    const timer = setTimeout(() => finish('timeout'), Math.max(0, Number(timeoutMs) || 0));
    worker.addEventListener('statechange', onState);
    onState();
  });
}

function waitForControllerChange(swContainer, prevController, timeoutMs) {
  if (swContainer.controller && swContainer.controller !== prevController) {
    return Promise.resolve('changed');
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      swContainer.removeEventListener('controllerchange', onChange);
      resolve(state);
    };
    const onChange = () => {
      if (swContainer.controller && swContainer.controller !== prevController) {
        finish('changed');
      }
    };
    const timer = setTimeout(() => finish('timeout'), Math.max(0, Number(timeoutMs) || 0));
    swContainer.addEventListener('controllerchange', onChange);
    onChange();
  });
}

/**
 * 在云端入口首次请求 /api 之前确保当前页面不被旧版 Service Worker 控制。
 *
 * 做法：若存在等待中（或刚检测到可更新）的新版 SW，发送 SKIP_WAITING 消息，
 * 等新版 activate + clients.claim() 触发 controllerchange 后再继续。
 * 全程不调用 location.reload()，避免循环刷新、刷新卡死或打断用户编辑。
 *
 * 返回：
 * - { ok: true, upgraded: false, reason } 无需切换，可直接请求 /api
 * - { ok: true, upgraded: true, reason: 'activated' } 已由新版接管，可直接请求 /api
 * - { ok: false, reason: 'timeout', message: '请关闭其他活点地图标签页后重试' } 等待接管超时
 */
export async function ensureFreshServiceWorker(options = {}) {
  const swContainer = options.serviceWorker ?? globalThis.navigator?.serviceWorker;
  if (!swContainer) {
    return { ok: true, upgraded: false, reason: 'unsupported' };
  }
  const prevController = swContainer.controller;
  if (!prevController) {
    return { ok: true, upgraded: false, reason: 'no-controller' };
  }
  if (typeof options.hasStartedEditing === 'function' && options.hasStartedEditing()) {
    return { ok: true, upgraded: false, reason: 'editing' };
  }

  const now = typeof options.now === 'function' ? options.now : Date.now;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : SW_TAKEOVER_TIMEOUT_MS;
  const deadline = now() + timeoutMs;
  const remaining = () => Math.max(0, deadline - now());
  const timeoutResult = () => ({
    ok: false,
    upgraded: false,
    reason: 'timeout',
    message: SW_TAKEOVER_TIMEOUT_MESSAGE,
  });

  if (remaining() <= 0) return timeoutResult();

  const TIMED_OUT = Symbol('timeout');
  let reg;
  try {
    reg = await withTimeout(swContainer.getRegistration(), remaining(), () => TIMED_OUT);
  } catch {
    return { ok: true, upgraded: false, reason: 'registration-error' };
  }
  if (reg === TIMED_OUT) {
    return timeoutResult();
  }
  if (!reg) {
    return { ok: true, upgraded: false, reason: 'no-registration' };
  }

  // 若尚无 waiting 或 installing，主动检查一次更新（仅在有旧 controller 时触发）。
  if (!reg.waiting && !reg.installing && typeof reg.update === 'function') {
    if (remaining() <= 0) return timeoutResult();
    let updateState;
    try {
      updateState = await withTimeout(
        reg.update().then(() => 'done'),
        remaining(),
        () => 'timeout',
      );
    } catch {
      // 网络离线或脚本暂不可达时，交由后续 /api 请求给出真实错误
      return { ok: true, upgraded: false, reason: 'update-check-failed' };
    }
    if (updateState === 'timeout') {
      return timeoutResult();
    }
  }

  // 若存在 installing，先等它安装完毕成为 waiting。
  let installedWorker = null;
  if (!reg.waiting && reg.installing) {
    if (remaining() <= 0) return timeoutResult();
    const targetWorker = reg.installing;
    const installState = await waitForInstalled(targetWorker, remaining());
    if (installState === 'timeout') return timeoutResult();
    if (installState === 'installed') installedWorker = targetWorker;
    if (installState === 'redundant') {
      // 被替换或安装失败；若无 waiting 则不再阻断
      if (!reg.waiting) return { ok: true, upgraded: false, reason: 'redundant' };
    }
  }

  const waiting = reg.waiting || installedWorker;
  if (!waiting) {
    // 浏览器可能在 update() 后极短时间内已完成接管
    if (swContainer.controller && swContainer.controller !== prevController) {
      return { ok: true, upgraded: true, reason: 'activated' };
    }
    return { ok: true, upgraded: false, reason: 'up-to-date' };
  }

  if (typeof options.hasStartedEditing === 'function' && options.hasStartedEditing()) {
    return { ok: true, upgraded: false, reason: 'editing' };
  }
  if (remaining() <= 0) return timeoutResult();

  const changePromise = waitForControllerChange(swContainer, prevController, remaining());
  try {
    waiting.postMessage(SW_SKIP_WAITING_MESSAGE);
  } catch {
    return timeoutResult();
  }

  const changed = await changePromise;
  if (changed !== 'changed') {
    return timeoutResult();
  }
  return { ok: true, upgraded: true, reason: 'activated' };
}

if (typeof globalThis.window !== 'undefined') {
  globalThis.window.LiveDotSwUpdate = {
    SKIP_WAITING_MESSAGE: SW_SKIP_WAITING_MESSAGE,
    TAKEOVER_TIMEOUT_MS: SW_TAKEOVER_TIMEOUT_MS,
    TAKEOVER_TIMEOUT_MESSAGE: SW_TAKEOVER_TIMEOUT_MESSAGE,
    ensureFreshServiceWorker,
  };
}
