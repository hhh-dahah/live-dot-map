export const CLOUD_DRAFT_PREFIX = 'ldm-cloud-draft:v1:';

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function cloudDraftKeyFor(userId, mapId) {
  return `${CLOUD_DRAFT_PREFIX}${encodeURIComponent(String(userId))}:${encodeURIComponent(String(mapId))}`;
}

export function readCloudDraft(userId, mapId, storage) {
  if (!userId || !mapId) return null;
  const store = resolveStorage(storage);
  if (!store?.getItem) return null;
  try {
    const raw = store.getItem(cloudDraftKeyFor(userId, mapId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.document || typeof parsed.document !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeCloudDraft(payload, storage) {
  const userId = payload?.userId;
  const mapId = payload?.mapId;
  const doc = payload?.document;
  if (!userId || !mapId || !doc || typeof doc !== 'object') return false;
  const store = resolveStorage(storage);
  if (!store?.setItem) return false;
  try {
    const record = {
      userId: String(userId),
      mapId: String(mapId),
      title: payload.title ?? doc.name ?? '未命名地图',
      baseVersion: Number.isInteger(payload.baseVersion) ? payload.baseVersion : 0,
      cloudUpdatedAt: payload.cloudUpdatedAt ?? '',
      savedAt: payload.savedAt ?? new Date().toISOString(),
      document: doc,
    };
    store.setItem(cloudDraftKeyFor(userId, mapId), JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function removeCloudDraft(userId, mapId, storage) {
  if (!userId || !mapId) return;
  const store = resolveStorage(storage);
  if (!store?.removeItem) return;
  try {
    store.removeItem(cloudDraftKeyFor(userId, mapId));
  } catch {
    /* ignore */
  }
}

export function listCloudDrafts(userId, storage) {
  const store = resolveStorage(storage);
  if (!store || typeof store.length !== 'number' || !store.key || !store.getItem) return [];
  const prefix = userId ? `${CLOUD_DRAFT_PREFIX}${encodeURIComponent(String(userId))}:` : CLOUD_DRAFT_PREFIX;
  const items = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(store.getItem(key) || 'null');
      } catch {
        parsed = null;
      }
      const suffix = key.slice(prefix.length);
      let mapId = '';
      if (parsed?.mapId) {
        mapId = String(parsed.mapId);
      } else if (userId) {
        try { mapId = decodeURIComponent(suffix); } catch { mapId = suffix; }
      } else {
        const sep = suffix.indexOf(':');
        const rawMap = sep >= 0 ? suffix.slice(sep + 1) : suffix;
        try { mapId = decodeURIComponent(rawMap); } catch { mapId = rawMap; }
      }
      items.push({
        key,
        mapId,
        title: parsed?.title ? String(parsed.title) : '',
        savedAt: parsed?.savedAt ? String(parsed.savedAt) : '',
        record: parsed,
      });
    }
  } catch {
    return items;
  }
  return items;
}

export function countCloudDrafts(userId, storage) {
  return listCloudDrafts(userId, storage).length;
}

export function clearCloudDrafts(userId, storage) {
  const store = resolveStorage(storage);
  if (!store || typeof store.length !== 'number' || !store.key || !store.removeItem) return 0;
  try {
    const prefix = userId ? `${CLOUD_DRAFT_PREFIX}${encodeURIComponent(String(userId))}:` : CLOUD_DRAFT_PREFIX;
    const keys = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
    return keys.length;
  } catch {
    return 0;
  }
}

if (typeof globalThis.window !== 'undefined') {
  globalThis.window.LiveDotCloudDraft = {
    DRAFT_PREFIX: CLOUD_DRAFT_PREFIX,
    draftKeyFor: cloudDraftKeyFor,
    readDraft: readCloudDraft,
    writeDraft: writeCloudDraft,
    removeDraft: removeCloudDraft,
    listCloudDrafts,
    countCloudDrafts,
    clearCloudDrafts,
  };
}
