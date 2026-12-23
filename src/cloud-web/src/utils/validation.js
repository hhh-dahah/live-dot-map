const USERNAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_]+$/;
const textEncoder = new TextEncoder();

export const MAX_PASSWORD_BYTES = 72;
export const MAX_TITLE_LENGTH = 80;

export function validateUsername(raw, { requiredMessage = '请输入用户名' } = {}) {
  const value = String(raw ?? '').trim();
  if (!value) return requiredMessage;
  if (value.length < 3 || value.length > 20) return '用户名长度需为 3–20 个字符';
  if (!USERNAME_RE.test(value)) return '仅支持中文、英文字母、数字和下划线';
  return '';
}

export function validatePassword(raw, { requiredMessage = '请输入密码' } = {}) {
  const value = String(raw ?? '');
  if (!value) return requiredMessage;
  if (value.length < 8) return '密码至少 8 个字符';
  if (textEncoder.encode(value).length > MAX_PASSWORD_BYTES) {
    return '密码太长，请缩短一些';
  }
  return '';
}

export function validateMapTitle(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '名称不能为空';
  if (value.length > MAX_TITLE_LENGTH) return `名称不能超过 ${MAX_TITLE_LENGTH} 个字符`;
  return '';
}
