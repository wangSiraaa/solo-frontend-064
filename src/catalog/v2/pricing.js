// 版本 v2 计价内核。
// 与 v1 语义一致，但重构：档位表内联、封顶拆成独立函数，行位置整体上移，用于跨版防错配。

export const CAP_LIMIT = 200000;

export class CatalogPriceError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'CatalogPriceError';
    this.detail = detail || null;
    this.version = 'v2';
  }
}

export function normalizeAmount(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new CatalogPriceError('计价金额非法', { raw });
  }
  return Math.round(n);
}

export function resolveRate(amountFen) {
  if (amountFen >= 100000) return 0.8;
  if (amountFen >= 50000) return 0.7;
  if (amountFen >= 20000) return 0.6;
  return 0.5;
}

export function applyCap(payable) {
  return payable > CAP_LIMIT ? CAP_LIMIT : payable;
}

export function computePrice(rule) {
  if (!rule || typeof rule !== 'object') {
    throw new CatalogPriceError('计价规则缺失', { rule });
  }
  const amountFen = normalizeAmount(rule.amount || 0);
  if (rule.fault === 'pricing') {
    // 该业务分支在两版映射中对应不同源行，跨版套用会指歪。
    throw new CatalogPriceError('计价规则冲突：报销档位与封顶线重叠', { amountFen, cap: CAP_LIMIT }); // FAULT_PRICING_V2
  }
  const rate = resolveRate(amountFen);
  return { amountFen, rate, payable: applyCap(Math.round(amountFen * rate)), cap: CAP_LIMIT };
}
