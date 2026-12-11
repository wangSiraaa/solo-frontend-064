// 医保目录变更发布审批台（端口 APPROVAL）。
// 底线：审批接口需要签章管理员令牌；冻结/解冻需要更强 admin 令牌。
// 历史发布单只读。
import http from 'node:http';
import { PORTS, loadOrCreateTokens } from './config.mjs';
import { sendJson, readBody, authorized, setSecurityHeaders } from './http-util.mjs';
import { listBuilds } from './registry.mjs';
import {
  requestApproval,
  listOrders,
  exportStateView,
  setFreeze,
  resetState,
  mutateOrder
} from './approvals.mjs';

export function createApprovalServer(tokens = loadOrCreateTokens()) {
  return http.createServer(async (req, res) => {
    setSecurityHeaders(res, 'approval');
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/healthz') {
      sendJson(res, 200, { ok: true, service: 'approval', auth: 'required' });
      return;
    }

    const isApprover = authorized(req, tokens.approver);
    const isAdmin = authorized(req, tokens.admin);
    if (!isApprover && !isAdmin) {
      sendJson(res, 401, { error: 'unauthorized', message: '审批接口：缺少或错误的签章令牌，已拦回' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/approval/state') {
      sendJson(res, 200, exportStateView());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/approval/orders') {
      sendJson(res, 200, { orders: listOrders() });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/approval/builds') {
      sendJson(res, 200, { builds: listBuilds() });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/approval/request') {
      let body;
      try { body = await readBody(req); } catch (e) { sendJson(res, 400, { error: 'bad_request', message: e.message }); return; }
      const builds = listBuilds();
      const result = requestApproval(body, builds);
      sendJson(res, result.ok ? 201 : 409, result);
      return;
    }

    // 冻结/解冻：需要 admin 令牌（比签章令牌更强）。
    if (req.method === 'POST' && url.pathname === '/api/approval/freeze') {
      if (!isAdmin) {
        sendJson(res, 403, { error: 'forbidden', message: '冻结操作需要 admin 令牌' });
        return;
      }
      let body;
      try { body = await readBody(req); } catch (e) { sendJson(res, 400, { error: 'bad_request', message: e.message }); return; }
      try {
        const fz = setFreeze(body.region, body.frozen, body.reason);
        sendJson(res, 200, { ok: true, region: body.region, freeze: fz });
      } catch (e) {
        sendJson(res, 400, { error: e.code || 'freeze_failed', message: e.message });
      }
      return;
    }

    // 历史单修改：一律拒绝（只读）。
    if (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
      sendJson(res, 405, mutateOrder());
      return;
    }

    // 重置演示状态（admin）。
    if (req.method === 'POST' && url.pathname === '/api/approval/reset') {
      if (!isAdmin) {
        sendJson(res, 403, { error: 'forbidden', message: '重置需要 admin 令牌' });
        return;
      }
      resetState();
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  });
}

export function startApprovalServer(tokens) {
  return createApprovalServer(tokens).listen(PORTS.approval, () => {
    console.log(`[approval] 变更发布审批台 http://localhost:${PORTS.approval}`);
  });
}
