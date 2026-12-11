// 受权运维源映射诊断台（端口 OPS）。
// 底线：
//   - 任何解析接口都必须携带受权运维令牌；无权一律 401 拦回。
//   - 绝不提供映射文件下载（仅在线反解结果）；私有映射路径不外泄。
//   - 错版错配返回 verified:false / 未核，不含行号。
import http from 'node:http';
import { PORTS, loadOrCreateTokens } from './config.mjs';
import { sendJson, readBody, authorized, setSecurityHeaders } from './http-util.mjs';
import { listBuilds, loadRegistry } from './registry.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_DIR } from './config.mjs';
import { resolveStack } from './resolver.mjs';

export function createOpsServer(tokens = loadOrCreateTokens()) {
  return http.createServer(async (req, res) => {
    setSecurityHeaders(res, 'ops');
    const url = new URL(req.url, 'http://localhost');

    // 运维壳分发（受权面）：稳定路由 /ops/{version}/console.js 由服务端解析到当前 ops 产物，
    //  公开站只需知道运维源地址，无需内嵌产物哈希。仅暴露压缩壳，绝不含映射。
    if (req.method === 'GET' && /^\/ops\/v[12]\/console\.js$/.test(url.pathname)) {
      const mm = url.pathname.match(/^\/ops\/(v[12])\/console\.js$/);
      const version = mm[1];
      const reg = loadRegistry();
      const list = reg.builds.filter((b) => b.version === version);
      const build = list[list.length - 1];
      if (!build) { sendJson(res, 404, { error: 'no_build' }); return; }
      const abs = path.join(PUBLIC_DIR, build.ops.publicFile);
      if (!fs.existsSync(abs)) { sendJson(res, 404, { error: 'not_found' }); return; }
      const data = fs.readFileSync(abs);
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': data.length,
        'access-control-allow-origin': 'http://localhost:' + (process.env.PUBLIC_PORT || 7171),
        'cache-control': 'no-cache'
      });
      res.end(data);
      return;
    }

    // 兼容：直接按产物名分发 ops 壳（仅此一个产物，非映射）。
    if (req.method === 'GET' && /^\/ops\/v[12]\/ops\.[\w]+\.js$/.test(url.pathname)) {
      const rel = url.pathname.replace(/^\/ops\//, 'dist/');
      const abs = path.join(PUBLIC_DIR, rel);
      if (!fs.existsSync(abs)) { sendJson(res, 404, { error: 'not_found' }); return; }
      const data = fs.readFileSync(abs);
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': data.length,
        'access-control-allow-origin': 'http://localhost:' + (process.env.PUBLIC_PORT || 7171),
        'cache-control': 'no-cache'
      });
      res.end(data);
      return;
    }

    // 预检：允许公开站跨源 POST /api/ops/resolve。
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': 'http://localhost:' + (process.env.PUBLIC_PORT || 7171),
        'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'POST,GET,OPTIONS'
      });
      res.end();
      return;
    }

    // 公开安全探针：仅暴露“需鉴权”事实，不泄露构建细节。
    if (url.pathname === '/healthz') {
      sendJson(res, 200, { ok: true, service: 'ops', auth: 'required' });
      return;
    }

    // 未鉴权先拦回（除健康检查外全部需要令牌）。
    if (!authorized(req, tokens.ops)) {
      sendJson(res, 401, { error: 'unauthorized', message: '受权运维接口：缺少或错误的身份凭证，已拦回' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/ops/builds') {
      sendJson(res, 200, { builds: listBuilds() });
      return;
    }

    // 明确的映射下载端点：存在但拒绝——不提供源映射文件。
    if ((req.method === 'GET' || req.method === 'HEAD') && /^\/api\/ops\/map/.test(url.pathname)) {
      sendJson(res, 403, {
        error: 'map_download_forbidden',
        message: '私有源映射不提供下载；仅支持在线受权反解'
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/ops/resolve') {
      let body;
      try {
        body = await readBody(req);
      } catch (e) {
        sendJson(res, 400, { error: 'bad_request', message: e.message });
        return;
      }
      try {
        const result = await resolveStack(body || {});
        sendJson(res, 200, result, { 'access-control-allow-origin': 'http://localhost:' + (process.env.PUBLIC_PORT || 7171) });
      } catch (e) {
        sendJson(res, 500, { error: 'resolve_failed', message: e.message });
      }
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  });
}

export function startOpsServer(tokens) {
  return createOpsServer(tokens).listen(PORTS.ops, () => {
    console.log(`[ops] 受权运维诊断台 http://localhost:${PORTS.ops}`);
  });
}
