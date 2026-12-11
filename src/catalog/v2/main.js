// 版本 v2 公开首屏入口。首访仅渲染目录；受权运维包按需动态加载。
import { computePrice, CatalogPriceError } from './pricing.js';
import { renderCatalog } from './catalog.js';
import { formatMoney } from '../share/format.js';

function catalogItems() {
  return (typeof window !== 'undefined' && window.CATALOG) || [];
}

export function boot() {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('catalog');
  if (root) renderCatalog(root, catalogItems(), formatMoney);
}

export function runPricing(amount, fault) {
  return computePrice({ amount: amount, fault: fault });
}

// 真实运行异常注入点（v2）：源行与 v1 不同。
export function faultDemo() {
  try {
    return computePrice({ amount: 12600, fault: 'pricing' });
  } catch (e) {
    if (e instanceof CatalogPriceError) throw e;
    throw e;
  }
}

// 点击后才加载受权运维包（首访禁拉）。
export function loadOpsConsole() {
  if (typeof document === 'undefined') return null;
  const base = (typeof window !== 'undefined' && window.__DIST_BASE__) || '/dist/v2';
  const src = (typeof window !== 'undefined' && window.__OPS_URL__) || base + '/ops.js';
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  script.onload = function () {
    const api = (typeof window !== 'undefined' && (window.MedOpsV2 || window.MedOpsV1));
    if (api && api.mount) api.mount();
  };
  document.head.appendChild(script);
  return src;
}

if (typeof window !== 'undefined') {
  window.MedCatalog = { boot: boot, loadOpsConsole: loadOpsConsole, faultDemo: faultDemo, runPricing: runPricing };
}
boot();
