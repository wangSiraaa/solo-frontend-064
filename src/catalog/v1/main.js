// 版本 v1 公开首屏入口。
// 首访仅渲染目录；受权运维包 ops.js 只在点击“受权排障”时动态加载，首屏不拉取。
import { computePrice } from './pricing.js';
import { renderCatalog } from './catalog.js';
import { formatMoney } from '../share/format.js';

export function boot() {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('catalog');
  const items = (typeof window !== 'undefined' && window.CATALOG) || [];
  if (root) renderCatalog(root, items, formatMoney);
}

export function runPricing(amount, fault) {
  return computePrice({ amount: amount, fault: fault });
}

// 真实运行异常注入点：供受权诊断台反解原始业务行。
export function faultDemo() {
  return computePrice({ amount: 8800, fault: 'pricing' });
}

// 点击后才加载受权运维包（首访禁拉）。
export function loadOpsConsole() {
  if (typeof document === 'undefined') return null;
  const base = (typeof window !== 'undefined' && window.__DIST_BASE__) || '/dist/v1';
  // 运维包由受权运维服务单独分发，公开站同源不提供 ops 产物；仅知运维源地址，稳定路由由服务端解析。
  const origin = (typeof window !== 'undefined' && window.__OPS_ORIGIN__) || '';
  const src = origin ? origin + '/ops/v1/console.js' : base + '/ops.js';
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  script.onload = function () {
    const api = (typeof window !== 'undefined' && (window.MedOpsV1 || window.MedOpsV2));
    if (api && api.mount) api.mount();
  };
  document.head.appendChild(script);
  return src;
}

if (typeof window !== 'undefined') {
  window.MedCatalog = { boot: boot, loadOpsConsole: loadOpsConsole, faultDemo: faultDemo, runPricing: runPricing };
}
boot();
