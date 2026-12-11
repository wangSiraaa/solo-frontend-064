// 版本 v1 计价内核：档位解析与封顶校验。
// 两版构建共用同一套业务语义，但代码结构/行位置不同，用于验证跨版映射防错配。
export class CatalogPriceError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'CatalogPriceError';
    this.detail = detail || null;
  }
}

const TIER_TABLE = [
  { min: 0, rate: 0.5 },
  { min: 20000, rate: 0.6 },
  { min: 50000, rate: 0.7 },
  { min: 100000, rate: 0.8 }
];

const CAP_LIMIT = 200000; // 单笔封顶（分）

export function resolveRate(amountFen) {
  let rate = TIER_TABLE[0].rate;
  for (let i = 0; i < TIER_TABLE.length; i++) {
    if (amountFen >= TIER_TABLE[i].min) rate = TIER_TABLE[i].rate;
  }
  return rate;
}

export function computePrice(rule) {
  if (!rule || typeof rule !== 'object') {
    throw new CatalogPriceError('计价规则缺失', { rule });
  }
  const amountFen = Math.round(Number(rule.amount) || 0);
  if (rule.fault === 'pricing') {
    throw new CatalogPriceError('计价规则冲突：报销档位与封顶线重叠', { amountFen, cap: CAP_LIMIT }); // FAULT_PRICING_V1
  }
  let rate = resolveRate(amountFen);
  let payable = Math.round(amountFen * rate);
  if (payable > CAP_LIMIT) payable = CAP_LIMIT;
  return { amountFen, rate, payable, cap: CAP_LIMIT };
}
