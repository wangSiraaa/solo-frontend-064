// 运行期配置：三条服务面（公开公示 / 受权排障 / 变更发布）隔离端口。
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PRIVATE_DIR = path.join(ROOT, 'private');
export const REGISTRY_FILE = path.join(PRIVATE_DIR, 'registry.json');
export const VAULT_DIR = path.join(PRIVATE_DIR, 'maps');
export const RUNTIME_DIR = path.join(ROOT, '.runtime');
export const TOKEN_FILE = path.join(RUNTIME_DIR, 'tokens.json');
export const APPROVAL_STATE_FILE = path.join(RUNTIME_DIR, 'approval-state.json');

export const PORTS = {
  public: Number(process.env.PUBLIC_PORT || 7171),
  ops: Number(process.env.OPS_PORT || 7172),
  approval: Number(process.env.APPROVAL_PORT || 7173)
};

export function ensureRuntimeDir() {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
}

/**
 * 凭据：受权运维令牌与审批签章令牌各自独立；缺失或不匹配一律拦截。
 * 本机演示默认生成随机令牌并落到 .runtime/tokens.json（不入库）。
 */
export function loadOrCreateTokens() {
  ensureRuntimeDir();
  if (fs.existsSync(TOKEN_FILE)) {
    try { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch { /* regenerate */ }
  }
  const tokens = {
    ops: 'ops_' + crypto.randomBytes(24).toString('hex'),
    approver: 'apr_' + crypto.randomBytes(24).toString('hex'),
    admin: 'adm_' + crypto.randomBytes(24).toString('hex')
  };
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
  return tokens;
}
