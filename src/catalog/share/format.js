// 共享计价/展示工具（两版前端包与后端共用）
export function formatMoney(fen) {
  const n = Number(fen || 0);
  return '¥' + (n / 100).toFixed(2);
}

export function clamp(n, lo, hi) {
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}

export function roundToFen(yuan) {
  return Math.round(Number(yuan) * 100);
}
