import { prepareFallbackDocument } from '../../../web/fallback-document.mjs';

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // 2 MiB（接口约定第 4 节）

const encoder = new TextEncoder();

export function deriveTitleFromImport(doc, fileName = '') {
  const fromDoc = typeof doc?.name === 'string' ? doc.name.trim() : '';
  if (fromDoc) return fromDoc.slice(0, 80);
  const fromFile = String(fileName || '').replace(/\.json$/i, '').trim();
  if (fromFile) return fromFile.slice(0, 80);
  return '导入的地图';
}

/**
 * 解析并校验要导入云端的本地地图 JSON 文件。
 * - 支持 v1 自动迁移为 v2（复用画布的 prepareFallbackDocument）
 * - 拒绝未来未知版本、非对象、非法 JSON、以及序列化后超过 2 MiB 的文档
 */
export function parseImportedMapText(rawText, fileName = '', options = {}) {
  const text = String(rawText ?? '');
  if (!text.trim()) {
    throw new Error('文件内容为空，请选择有效的地图 JSON 文件');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('JSON 格式不正确，无法解析这个文件');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('文件内容不是有效的地图对象');
  }

  let prepared;
  try {
    prepared = prepareFallbackDocument(parsed, { now: options.now, documentMarkdown:true });
  } catch (err) {
    throw new Error(err?.message || '地图文件结构不符合要求');
  }
  if (prepared.readOnly) {
    throw new Error('这个地图文件版本太新，暂不支持导入云端');
  }

  const document = prepared.document;
  const byteLength = encoder.encode(JSON.stringify(document)).byteLength;
  if (byteLength > MAX_DOCUMENT_BYTES) {
    throw new Error('地图文件超过 2 MB 上限，无法导入云端');
  }

  const title = deriveTitleFromImport(document, fileName);
  document.name = title;

  return {
    title,
    document,
    migrated: prepared.migrated,
    byteLength,
  };
}
