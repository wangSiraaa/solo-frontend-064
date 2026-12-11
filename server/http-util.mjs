// 轻量 HTTP 工具：JSON 往返、鉴权、安全响应头。
import crypto from 'node:crypto';

export function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(extraHeaders || {})
  });
  res.end(body);
}

export function readBody(req, limit = 1024 * 512) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve(null);
      try { resolve(JSON.parse(text)); } catch { reject(Object.assign(new Error('JSON 解析失败'), { code: 'BAD_JSON' })); }
    });
    req.on('error', reject);
  });
}

function timingSafeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * 从 Authorization 头提取 Bearer 令牌并与期望值恒定时间比较。
 */
export function authorized(req, expected) {
  const h = req.headers['authorization'] || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  if (!m) return false;
  return timingSafeEq(m[1].trim(), expected);
}

export function setSecurityHeaders(res, kind) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  if (kind === 'public') {
    // 公开面：彻底禁止映射指引经响应头泄露。
    res.setHeader('x-sourcemap-hint', 'none');
    res.setHeader('sourcemap', 'disabled');
  }
}
