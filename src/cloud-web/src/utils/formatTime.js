const pad2 = (n) => String(n).padStart(2, '0');

/**
 * 将 ISO UTC 时间格式化为面向普通用户的本地可读时间。
 * 例如：“刚刚”“今天 16:12”“昨天 16:12”“12 月 18 日”“2025 年 12 月 18 日”。
 */
export function formatUpdatedTime(iso, nowInput = Date.now()) {
  if (!iso) return '未知时间';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '未知时间';
  const now = new Date(nowInput);
  const diffMs = now.getTime() - date.getTime();
  if (diffMs >= -60_000 && diffMs < 60_000) return '刚刚';

  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (dayDiff === 0) return `今天 ${hm}`;
  if (dayDiff === 1) return `昨天 ${hm}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  }
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}
