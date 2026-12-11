// 时间展示格式化（TONG-54 §3.1 meta / §4.4 聊天时间分隔）

/** 列表 meta：1 小时内「N分钟前」、24 小时内「N小时前」、否则 M月D日 */
export function fmtRelative(ts: number, now = Date.now()): string {
  const diff = now - ts
  if (diff < 0) return '刚刚'
  if (diff < 3600e3) return `${Math.max(1, Math.floor(diff / 60e3))}分钟前`
  if (diff < 24 * 3600e3) return `${Math.floor(diff / 3600e3)}小时前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/** 聊天时间分隔：当天 HH:mm、昨天「昨天 HH:mm」、更早 M月D日 HH:mm */
export function fmtChatTime(ts: number, now = Date.now()): string {
  const d = new Date(ts)
  const n = new Date(now)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
  if (sameDay) return hm
  const yesterday = new Date(now - 24 * 3600e3)
  const isYesterday = d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate()
  if (isYesterday) return `昨天 ${hm}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}
