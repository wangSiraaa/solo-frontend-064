// 双版实编产物同验三块：
//  A. 公开产物零映射注释 / 内部路径；公网取映射与运维包遭拒；初访不拉运维包，首屏预算达标。
//  B. 运维台对 v1/v2 真实报错反解出确切源码与准确行偏移；错版错配明确“未核”；接口鉴权边界。
//  C. 发布审批：构建升版 / 旧值未同步 / 统筹区冻结 / 签章耗尽 / 历史单只读。
// 另测：40 帧反解耗时 ≤250ms，堆涨 ≤12MB。
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';

const ROOT = path.resolve(import.meta.dirname, '..');

// 测试端口（须在导入 config 前设置）。
process.env.PUBLIC_PORT = '18071';
process.env.OPS_PORT = '18072';
process.env.APPROVAL_PORT = '18073';

const config = await import('../server/config.mjs');
const { loadOrCreateTokens } = config;
const { createPublicServer } = await import('../server/public-server.mjs');
const { createOpsServer } = await import('../server/ops-server.mjs');
const { createApprovalServer } = await import('../server/approval-server.mjs');
const { loadRegistry, listBuilds } = await import('../server/registry.mjs');
const approvals = await import('../server/approvals.mjs');

let PASS = 0, FAIL = 0;
const failures = [];
function check(name, fn) {
  try { fn(); PASS++; console.log('  ✓', name); }
  catch (e) { FAIL++; failures.push({ name, e }); console.log('  ✗', name, '\n     ', e.message); }
}
async function checkAsync(name, fn) {
  try { const r = await fn(); PASS++; console.log('  ✓', name); return r; }
  catch (e) { FAIL++; failures.push({ name, e }); console.log('  ✗', name, '\n     ', e.message); }
}

function request(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body != null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: {
      ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}),
      ...headers
    }}, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: buf }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// 用真实产物跑出真实运行堆栈。
const reg = loadRegistry();
const v1 = reg.builds.find((b) => b.version === 'v1');
const v2 = reg.builds.find((b) => b.version === 'v2');

function captureStack(build) {
  const code = fs.readFileSync(path.join(config.PUBLIC_DIR, build.main.publicFile), 'utf8');
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: build.main.publicFile });
  let err;
  try { sandbox.MedBundleV1 && sandbox.MedBundleV1.faultDemo && sandbox.MedBundleV1.faultDemo(); } catch (e) { err = e; }
  try { if (!err && sandbox.MedBundleV2 && sandbox.MedBundleV2.faultDemo) sandbox.MedBundleV2.faultDemo(); } catch (e) { err = e; }
  if (!err) throw new Error('产物未抛出预期运行异常: ' + build.version);
  return err.stack;
}

const v1Stack = captureStack(v1);
const v2Stack = captureStack(v2);

async function main() {
  const tokens = loadOrCreateTokens();
  approvals.resetState();

  const pub = createPublicServer().listen(18071);
  const ops = createOpsServer(tokens).listen(18072);
  const appr = createApprovalServer(tokens).listen(18073);
  await new Promise((r) => setTimeout(r, 200));

  console.log('\n[A] 公开产物隔离与首屏预算');
  const index = await request(18071, 'GET', '/');
  check('公开首页 200', () => assert.equal(index.status, 200));
  check('首屏不含 sourceMappingURL', () => assert.ok(!/sourceMappingURL/i.test(index.text)));
  check('首屏不含 ops 运维产物哈希路径', () => assert.ok(!/ops\.\w{12}\.js/.test(index.text)));
  check('首屏只引用公开首屏与目录数据', () =>
    assert.ok(index.text.includes('/catalog-data.js') && index.text.includes('/dist/v1/main.')));
  check('公开首屏无 404 map 头(响应头无 sourceMappingURL)', () =>
    assert.ok(!Object.keys(index.headers).some((h) => /sourcemap/i.test(h) && /url/i.test(h))));

  // 磁盘公开产物零泄漏。
  check('公开目录内无任何 .map 文件', () => {
    const find = (d) => fs.readdirSync(d).flatMap((n) => {
      const p = path.join(d, n); return fs.statSync(p).isDirectory() ? find(p) : [p];
    });
    assert.ok(!find(config.PUBLIC_DIR).some((p) => p.endsWith('.map')));
  });
  check('公开产物零映射指引/私有目录/调试名', () => {
    const texts = fs.readdirSync(path.join(config.PUBLIC_DIR, 'dist'), { recursive: true })
      .filter((n) => String(n).endsWith('.js'))
      .map((n) => fs.readFileSync(path.join(config.PUBLIC_DIR, 'dist', n), 'utf8'));
    for (const t of texts) {
      assert.ok(!/sourceMappingURL/i.test(t), 'sourceMappingURL 泄漏');
      assert.ok(!/private\/maps/.test(t), '私有目录泄漏');
      assert.ok(!/__debug__/.test(t), '调试名泄漏');
      assert.ok(!/local-cache/.test(t), '本地缓存路径泄漏');
    }
  });

  // 公网探测映射/运维包遭拒。
  await checkAsync('公网请求 v1 映射 → 404', async () =>
    assert.equal((await request(18071, 'GET', `/dist/v1/main.${v1.main.artifactId.slice(0, 12)}.js.map`)).status, 404));
  await checkAsync('公网请求 ops 运维包 → 404', async () =>
    assert.equal((await request(18071, 'GET', `/dist/v1/${v1.ops.publicName}`)).status, 404));
  await checkAsync('公网请求私有目录 → 404', async () =>
    assert.equal((await request(18071, 'GET', '/private/maps/v1/x.map')).status, 404));

  // 首屏脚本 + 目录 ≤ 133000 B。
  check('公开首屏脚本加目录 ≤ 133000 B', () => {
    const catalogBytes = fs.statSync(path.join(config.PUBLIC_DIR, 'catalog-data.js')).size;
    const mainBytes = fs.statSync(path.join(config.PUBLIC_DIR, v1.main.publicFile)).size;
    const inline = (index.text.match(/<script>([\s\S]*?)<\/script>/g) || []).join('').length;
    const total = catalogBytes + mainBytes + inline;
    assert.ok(total <= 133000, `首屏 ${total}B 超预算`);
  });

  // 初访不拉运维包：公开首屏脚本只含 catalog-data 与 main，不含 ops 请求。
  check('初访禁拉运维包（首屏无 ops 脚本加载）', () =>
    assert.ok(!/\/ops\/v[12]\/console\.js/.test(index.text)));

  console.log('\n[B] 受权运维反解与鉴权边界');
  await checkAsync('无令牌访问反解 → 401', async () =>
    assert.equal((await request(18072, 'POST', '/api/ops/resolve', { body: { version: 'v1', artifactId: v1.main.artifactId, stack: v1Stack } })).status, 401));
  await checkAsync('无令牌访问 builds → 401', async () =>
    assert.equal((await request(18072, 'GET', '/api/ops/builds')).status, 401));
  await checkAsync('有令牌请求映射下载 → 403（不提供映射）', async () =>
    assert.equal((await request(18072, 'GET', '/api/ops/map/v1', { headers: { authorization: 'Bearer ' + tokens.ops } })).status, 403));

  const auth = { authorization: 'Bearer ' + tokens.ops };
  const resV1 = await checkAsync('v1 真实报错精确反解', async () => {
    const r = await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v1', buildNo: v1.buildNo, artifactId: v1.main.artifactId, stack: v1Stack } });
    const d = JSON.parse(r.text);
    assert.equal(d.verified, true);
    assert.ok(d.primary && d.primary.source.endsWith('src/catalog/v1/pricing.js'), '源文件应为 v1/pricing.js，实际 ' + (d.primary && d.primary.source));
    assert.ok(/计价规则冲突/.test(d.frames[0].sourceLine || ''), '应还原到冲突抛出行');
    return d;
  });
  const resV2 = await checkAsync('v2 真实报错精确反解', async () => {
    const r = await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v2', buildNo: v2.buildNo, artifactId: v2.main.artifactId, stack: v2Stack } });
    const d = JSON.parse(r.text);
    assert.equal(d.verified, true);
    assert.ok(d.primary && d.primary.source.endsWith('src/catalog/v2/pricing.js'), '源文件应为 v2/pricing.js');
    assert.ok(/计价规则冲突/.test(d.frames[0].sourceLine || ''));
    return d;
  });
  check('两版原始行偏移不同（防止跨版指歪）', () => {
    assert.ok(resV1 && resV2, '两版反解均需成功');
    assert.notEqual(resV1.primary.line, resV2.primary.line, 'v1/v2 行号应不同');
  });

  // 错版错配。
  await checkAsync('错版：v1 堆栈 + v2 产物凭证 → 未核', async () => {
    const r = await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v2', buildNo: v2.buildNo, artifactId: v2.main.artifactId, stack: v1Stack } });
    const d = JSON.parse(r.text);
    assert.equal(d.verified, false);
    assert.equal(d.label, '未核');
    assert.equal(d.lineInfo, null, '未核不得给出行号');
    assert.equal(d.frames, null, '未核不得给出帧');
  });
  await checkAsync('错配：v1 产物凭证 + v2 构建号 → 未核', async () => {
    const r = await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v2', buildNo: v2.buildNo, artifactId: v1.main.artifactId, stack: v2Stack } });
    const d = JSON.parse(r.text);
    assert.equal(d.verified, false);
    assert.equal(d.label, '未核');
    assert.equal(d.lineInfo, null);
  });
  await checkAsync('伪造产物凭证 → 未核', async () => {
    const r = await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v1', artifactId: 'deadbeef'.repeat(8), stack: v1Stack } });
    const d = JSON.parse(r.text);
    assert.equal(d.verified, false);
  });

  // 性能：40 帧 ≤ 250ms；堆涨 ≤ 12MB。
  const oneFrame = v1Stack.split('\n').find((l) => l.includes(v1.main.publicName));
  const frames40 = Array.from({ length: 40 }, () => oneFrame).join('\n');
  // 预热
  await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v1', artifactId: v1.main.artifactId, stack: v1Stack } });
  if (global.gc) global.gc();
  const heap0 = process.memoryUsage().heapUsed;
  await checkAsync('40 帧反解耗时 ≤ 250ms', async () => {
    const t0 = process.hrtime.bigint();
    const r = await request(18072, 'POST', '/api/ops/resolve', { headers: auth, body: { version: 'v1', artifactId: v1.main.artifactId, stack: frames40 } });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const d = JSON.parse(r.text);
    assert.equal(d.verified, true);
    assert.equal(d.frameCount, 40);
    assert.ok(ms <= 250, `40 帧耗时 ${ms.toFixed(1)}ms > 250ms`);
    console.log(`       （实测 ${ms.toFixed(1)}ms，${d.frameCount} 帧）`);
  });
  if (global.gc) global.gc();
  const heap1 = process.memoryUsage().heapUsed;
  check('反解过程堆涨 ≤ 12MB', () => {
    const grew = (heap1 - heap0) / (1024 * 1024);
    assert.ok(grew <= 12, `堆涨 ${grew.toFixed(2)}MB > 12MB`);
    console.log(`       （实测堆涨 ${Math.max(0, grew).toFixed(2)}MB）`);
  });

  console.log('\n[C] 变更发布审批台');
  const approver = { authorization: 'Bearer ' + tokens.approver };
  const admin = { authorization: 'Bearer ' + tokens.admin };
  await checkAsync('审批接口无令牌 → 401', async () =>
    assert.equal((await request(18073, 'GET', '/api/approval/state')).status, 401));

  await checkAsync('构建升版：新构建为新统筹区出新单', async () => {
    const r = await request(18073, 'POST', '/api/approval/request', { headers: approver, body: { region: '310000', buildNo: v1.buildNo, version: 'v1', approvedBy: '张审' } });
    const d = JSON.parse(r.text);
    assert.equal(r.status, 201, d.message);
    assert.equal(d.code, 'RELEASED');
    assert.equal(d.order.readonly, true);
  });

  await checkAsync('旧值未同步：申报版号与构建归属不符 → 拦下', async () => {
    const r = await request(18073, 'POST', '/api/approval/request', { headers: approver, body: { region: '440000', buildNo: v1.buildNo, version: 'v2' } });
    const d = JSON.parse(r.text);
    assert.equal(r.status, 409);
    assert.equal(d.code, 'VERSION_MISMATCH');
  });

  await checkAsync('同统筹区同构建重复单 → 拦下', async () => {
    const r = await request(18073, 'POST', '/api/approval/request', { headers: approver, body: { region: '310000', buildNo: v1.buildNo, version: 'v1' } });
    assert.equal(JSON.parse(r.text).code, 'DUPLICATE_ORDER');
  });

  await checkAsync('未冻统筹区照旧发布', async () => {
    const r = await request(18073, 'POST', '/api/approval/request', { headers: approver, body: { region: '330000', buildNo: v2.buildNo, version: 'v2' } });
    const d = JSON.parse(r.text);
    assert.equal(r.status, 201);
    assert.equal(d.code, 'RELEASED');
  });

  await checkAsync('统筹区冻结锁合上 → 立刻拦下', async () => {
    const f = await request(18073, 'POST', '/api/approval/freeze', { headers: admin, body: { region: '510000', frozen: true, reason: '目录核对中' } });
    assert.equal(f.status, 200);
    const r = await request(18073, 'POST', '/api/approval/request', { headers: approver, body: { region: '510000', buildNo: v2.buildNo, version: 'v2' } });
    const d = JSON.parse(r.text);
    assert.equal(r.status, 409);
    assert.equal(d.code, 'REGION_FROZEN');
  });

  await checkAsync('签章额耗尽 → 立刻拦下', async () => {
    // 直接耗尽 320000 的签章额。
    const st = approvals.loadState();
    st.quota['320000'].used = st.quota['320000'].total;
    approvals.saveState(st);
    const r = await request(18073, 'POST', '/api/approval/request', { headers: approver, body: { region: '320000', buildNo: v2.buildNo, version: 'v2' } });
    const d = JSON.parse(r.text);
    assert.equal(r.status, 409);
    assert.equal(d.code, 'NO_SIGNATURE_QUOTA');
  });

  await checkAsync('冻结/解冻需 admin 令牌（签章令牌不足）', async () => {
    const r = await request(18073, 'POST', '/api/approval/freeze', { headers: approver, body: { region: '310000', frozen: true } });
    assert.equal(r.status, 403);
  });

  await checkAsync('历史发布单只读：修改请求被拒', async () => {
    const r = await request(18073, 'PUT', '/api/approval/orders', { headers: approver, body: {} });
    assert.equal(r.status, 405);
    assert.equal(JSON.parse(r.text).code, 'ORDER_READONLY');
  });

  await checkAsync('历史发布单保留且标记只读', async () => {
    const r = await request(18073, 'GET', '/api/approval/orders', { headers: approver });
    const d = JSON.parse(r.text);
    assert.ok(d.orders.length >= 2, '应有至少两张历史单');
    assert.ok(d.orders.every((o) => o.readonly === true));
  });

  await new Promise((r) => setTimeout(r, 100));
  pub.close(); ops.close(); appr.close();

  console.log(`\n结果：${PASS} 通过 / ${FAIL} 失败`);
  if (FAIL) {
    for (const f of failures) console.log('\n失败详情:', f.name, '\n', f.e.stack || f.e.message);
    process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
