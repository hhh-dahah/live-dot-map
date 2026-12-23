import { createEmptyMap, validateMapDocument } from '../../../shared/index.mjs';

export const DEFAULT_MAP_TITLE = '未命名地图';
export const DEFAULT_MAP_DIR = '.live-dot-map';

/**
 * 生成与画布空白地图结构一致的初始文档（v2）：
 * 复用 shared/index.mjs 的 createEmptyMap，并补上画布默认的 r1 主路线。
 */
export function createInitialMapDocument(title = DEFAULT_MAP_TITLE, options = {}) {
  const now = options.now ? new Date(options.now).toISOString() : new Date().toISOString();
  const safeName = String(title ?? '').trim().slice(0, 80) || DEFAULT_MAP_TITLE;
  const doc = createEmptyMap({
    name: safeName,
    now,
    mapId: options.mapId,
    mapDir: DEFAULT_MAP_DIR,
  });
  doc.routes = [
    {
      id: 'r1',
      name: '主路线',
      source: null,
      main: true,
      createdAt: now,
      updatedAt: now,
      updatedBy: 'human',
      updatedRevision: 0,
    },
  ];
  const validation = validateMapDocument(doc);
  if (!validation.ok) {
    throw new Error(`初始地图结构无效：${validation.errors.join('；')}`);
  }
  return doc;
}
