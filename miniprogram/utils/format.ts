// 价格展示辅助（TONG-54 §3.2）：¥ 24rpx + 整数 + 小数，基线对齐
export function splitPrice(price: number): { int: string; dec: string } {
  const s = Number(price || 0).toFixed(2)
  const [i, d] = s.split('.')
  // 整数部分无小数价值时（.00）小数段仍显示但弱化——规范无特殊处理，保持显示
  return { int: i, dec: `.${d}` }
}
