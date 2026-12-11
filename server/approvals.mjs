// 医保目录变更发布审批台：过检构建号 + 版号，叠加统筹区发布冻结锁与审批签章额。
// 规则：
//   - 同一统筹区出新构建 → 出新发布单（历史单只读留底）。
//   - 统筹区冻结锁合上 → 立刻拦下；签章额耗尽 → 立刻拦下。
//   - 未冻统筹区照旧发布。
//   - 已发布的单只读，不可修改/不可被覆盖。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { APPROVAL_STATE_FILE, ensureRuntimeDir } from './config.mjs';

// 可用统筹区（与示例药目地区对应）。
export const REGIONS = [
  { code: '310000', name: '上海市' },
  { code: '440000', name: '广东省' },
  { code: '330000', name: '浙江省' },
  { code: '510000', name: '四川省' },
  { code: '320000', name: '江苏省' },
  { code: '110000', name: '北京市' }
];

function defaultState() {
  return {
    // 统筹区冻结锁：frozen=true 即发布冻结。
    freeze: Object.fromEntries(REGIONS.map((r) => [r.code, { frozen: false, reason: null }])),
    // 审批签章额：每统筹区可用签章数（签一章释放一单）。
    quota: Object.fromEntries(REGIONS.map((r) => [r.code, { total: 3, used: 0 }])),
    // 已发布单只读留底。
    orders: []
  };
}

export function loadState() {
  ensureRuntimeDir();
  if (fs.existsSync(APPROVAL_STATE_FILE)) {
    try { return JSON.parse(fs.readFileSync(APPROVAL_STATE_FILE, 'utf8')); } catch { /* reset */ }
  }
  const s = defaultState();
  saveState(s);
  return s;
}

export function saveState(state) {
  ensureRuntimeDir();
  fs.writeFileSync(APPROVAL_STATE_FILE, JSON.stringify(state, null, 2));
}

export function resetState() {
  const s = defaultState();
  saveState(s);
  return s;
}

export function regionName(code) {
  const r = REGIONS.find((x) => x.code === code);
  return r ? r.name : code;
}

function nextOrderNo(state, region) {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const seq = state.orders.filter((o) => o.orderNo.includes('-' + day + '-')).length + 1;
  return `PO-${day}-${region}-${String(seq).padStart(3, '0')}`;
}

/**
 * 冻结/解冻统筹区（管理面，需要 admin 令牌）。
 */
export function setFreeze(region, frozen, reason) {
  const state = loadState();
  if (!state.freeze[region]) throw Object.assign(new Error('未知统筹区'), { code: 'UNKNOWN_REGION' });
  state.freeze[region] = { frozen: Boolean(frozen), reason: reason || null, at: new Date().toISOString() };
  saveState(state);
  return state.freeze[region];
}

/**
 * 申请发布审批单。
 * req = { region, buildNo, version, approvedBy }
 * 层叠校验顺序即产品语义顺序，任一失败立即拦下并给出明确 code。
 */
export function requestApproval(req, builds) {
  const { region, buildNo, version, approvedBy } = req || {};
  const state = loadState();

  if (!region || !state.freeze[region]) {
    return { ok: false, code: 'UNKNOWN_REGION', message: `未知统筹区：${region}` };
  }

  // 1) 过检构建号必须存在且归属所申报版号。
  const build = builds.find((b) => b.buildNo === buildNo);
  if (!build) {
    return { ok: false, code: 'BUILD_NOT_FOUND', message: `过检构建号不存在：${buildNo}` };
  }
  if (build.version !== version) {
    return {
      ok: false,
      code: 'VERSION_MISMATCH',
      message: `构建 ${buildNo} 归属版号 ${build.version}，与申报版号 ${version} 不符（旧值未同步）`
    };
  }

  // 2) 统筹区发布冻结锁。
  const fz = state.freeze[region];
  if (fz.frozen) {
    return {
      ok: false,
      code: 'REGION_FROZEN',
      message: `统筹区 ${regionName(region)}（${region}）发布已冻结${fz.reason ? '：' + fz.reason : ''}，拒绝出新单`,
      freeze: fz
    };
  }

  // 3) 审批签章额。
  const q = state.quota[region];
  const remaining = q.total - q.used;
  if (remaining <= 0) {
    return {
      ok: false,
      code: 'NO_SIGNATURE_QUOTA',
      message: `统筹区 ${regionName(region)}（${region}）审批签章额已耗尽（${q.used}/${q.total}）`,
      quota: { ...q, remaining: 0 }
    };
  }

  // 4) 同统筹区同构建重复单：已存在即只读留底，不再出新单。
  const existing = state.orders.find(
    (o) => o.region === region && o.buildNo === buildNo && o.version === version
  );
  if (existing) {
    return {
      ok: false,
      code: 'DUPLICATE_ORDER',
      message: `统筹区 ${region} 已存在构建 ${buildNo} 的发布单 ${existing.orderNo}`,
      existing
    };
  }

  // 通过：消耗一签章，出新单（只读）。
  const order = {
    orderNo: nextOrderNo(state, region),
    region,
    regionName: regionName(region),
    buildNo,
    version,
    approvedBy: approvedBy || 'unknown',
    issuedAt: new Date().toISOString(),
    status: 'released',
    readonly: true
  };
  q.used += 1;
  state.orders.push(order);
  saveState(state);

  return {
    ok: true,
    code: 'RELEASED',
    order,
    quota: { ...q, remaining: q.total - q.used }
  };
}

/**
 * 列出发布单（历史单只读）。
 */
export function listOrders() {
  const state = loadState();
  return state.orders.map((o) => ({ ...o, readonly: true }));
}

export function exportStateView() {
  const state = loadState();
  return {
    regions: REGIONS,
    freeze: state.freeze,
    quota: state.quota,
    orders: state.orders.map((o) => ({ ...o, readonly: true }))
  };
}

/**
 * 尝试修改历史单 → 一律拒绝（只读）。
 */
export function mutateOrder() {
  return { ok: false, code: 'ORDER_READONLY', message: '历史发布单只读留底，不可修改' };
}
