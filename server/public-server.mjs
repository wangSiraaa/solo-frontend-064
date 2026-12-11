// 公开医保目录公示站（端口 PUBLIC）。
// 底线：
//   - 仅分发白名单公开产物；绝不暴露私有映射、ops 运维包、私有目录。
//   - 任何 *.map 请求一律 404；不返回 sourceMappingURL 指引。
//   - 首访页面不引用运维包（ops 包不在 HTML 中加载）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_DIR, PORTS } from './config.mjs';
import { sendJson, setSecurityHeaders } from './http-util.mjs';

function serveFile(res, absPath, contentType, kind) {
  const stat = fs.statSync(absPath);
  const data = fs.readFileSync(absPath);
  setSecurityHeaders(res, kind);
  res.writeHead(200, {
    'content-type': contentType,
    'content-length': data.length,
    'cache-control': absPath.includes('/dist/') ? 'public, max-age=300' : 'no-cache'
  });
  res.end(data);
}

function contentTypeFor(p) {
  if (p.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (p.endsWith('.html')) return 'text/html; charset=utf-8';
  if (p.endsWith('.css')) return 'text/css; charset=utf-8';
  if (p.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

/**
 * 公开路由白名单：绝对仅允许这些前缀。
 */
function isAllowedPublicPath(rel) {
  if (rel === '/' || rel === '/index.html') return true;
  if (rel === '/catalog-data.js') return true;
  // 公开压缩产物：仅允许 dist/ 下的 .js，且封面不留 map。
  if (/^\/dist\/v[12]\/[a-z]+\.(\w{12})\.js$/.test(rel)) return true;
  return false;
}

export function createPublicServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const rel = decodeURIComponent(url.pathname);

    // 映射/私有资源：一律 404，绝不承认存在。
    if (/\.map($|\?)/i.test(rel) || rel.includes('/private/') || rel.startsWith('/dist/v1/ops') || rel.startsWith('/dist/v2/ops')) {
      setSecurityHeaders(res, 'public');
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (rel === '/' || rel === '/index.html') {
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      if (!fs.existsSync(indexPath)) {
        sendJson(res, 503, { error: 'not_built', message: '请先运行 npm run build' });
        return;
      }
      serveFile(res, indexPath, 'text/html; charset=utf-8', 'public');
      return;
    }

    if (!isAllowedPublicPath(rel)) {
      setSecurityHeaders(res, 'public');
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const abs = path.join(PUBLIC_DIR, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    serveFile(res, abs, contentTypeFor(abs), 'public');
  });
}

export function startPublicServer() {
  return createPublicServer().listen(PORTS.public, () => {
    console.log(`[public] 医保目录公示站 http://localhost:${PORTS.public}`);
  });
}
