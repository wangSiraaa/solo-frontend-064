// 构建工具：从净源码编译双版前端包。
// 关键不变量：
//  1) 公开产物（public/dist/**）内绝不出现 sourceMappingURL / 源映射指引 / 私有目录 / 调试名。
//  2) 源映射只写入私有库 private/maps/**（不入库、不对外分发）。
//  3) 每个公开产物以自身字节的 sha256 作为 artifactId，映射与 buildNo+artifactId 绑定，
//     跨版/错配在反解前即可判定“未核”。
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PORTS } from '../server/config.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'public', 'dist');
const VAULT = path.join(ROOT, 'private', 'maps');
const REGISTRY = path.join(ROOT, 'private', 'registry.json');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function cleanPublicDist() {
  fs.rmSync(DIST, { recursive: true, force: true });
  ensureDir(DIST);
}

function readRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  } catch {
    return { builds: [] };
  }
}

function nextBuildNo(registry) {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const sameDay = registry.builds.filter((b) => b.buildNo.startsWith('B' + day)).length;
  return `B${day}-${String(sameDay + 1).padStart(3, '0')}`;
}

/**
 * 剥离任何源映射指引注释，防御性地再清洗一次。
 */
function stripSourceMapHints(code) {
  return code
    .replace(/^\s*\/\/#\s*sourceMappingURL=.*$/gm, '')
    .replace(/^\s*\/\*\s*#\s*sourceMappingURL=.*\*\/\s*$/gm, '')
    .replace(/sourceMappingURL/g, '');
}

/**
 * 编译单版：main 与 ops 两个入口，均产出 minified 公开包 + 私有映射。
 */
async function buildVersion(version, registry) {
  const entryDir = path.join(SRC, 'catalog', version);
  const outDir = path.join(DIST, version);
  ensureDir(outDir);
  ensureDir(path.join(VAULT, version));

  const globalName = version === 'v1' ? 'MedBundleV1' : 'MedBundleV2';
  const entries = [
    { name: 'main', entry: path.join(entryDir, 'main.js'), globalName },
    { name: 'ops', entry: path.join(entryDir, 'ops.js'), globalName: null }
  ];

  const artifacts = {};

  for (const e of entries) {
    const tmpFile = path.join(outDir, `${e.name}.tmp.js`);
    const tmpMap = tmpFile + '.map';
    const result = await build({
      entryPoints: [e.entry],
      bundle: true,
      format: 'iife',
      globalName: e.globalName || undefined,
      platform: 'browser',
      target: 'es2020',
      minify: true,
      sourcemap: 'external',
      sourcesContent: true,
      legalComments: 'none',
      outfile: tmpFile,
      logLevel: 'silent'
    });

    let code = fs.readFileSync(tmpFile, 'utf8');
    code = stripSourceMapHints(code);
    const mapText = fs.readFileSync(tmpMap, 'utf8');

    const contentHash = sha256(Buffer.from(code, 'utf8'));
    const artifactId = contentHash;
    const publicName = `${e.name}.${contentHash.slice(0, 12)}.js`;
    const publicPath = path.join(outDir, publicName);
    fs.writeFileSync(publicPath, code);

    // 私有映射：以 artifactId 绑定，脱离公开分发路径。
    const mapName = `${publicName}.map`;
    const privateMapPath = path.join(VAULT, version, mapName);
    const mapObj = JSON.parse(mapText);
    mapObj.sources = (mapObj.sources || []).map((x) => String(x).replace(/^(?:\.\.\/)+/, ''));
    mapObj.x_artifact_id = artifactId;
    mapObj.x_version = version;
    mapObj.x_private = true;
    fs.writeFileSync(privateMapPath, JSON.stringify(mapObj));
    // 同时以 artifactId 命名的私有副本，供按身份凭证精确取用。
    fs.writeFileSync(path.join(VAULT, version, `${artifactId}.map`), JSON.stringify(mapObj));

    fs.rmSync(tmpFile, { force: true });
    fs.rmSync(tmpMap, { force: true });

    artifacts[e.name] = {
      publicFile: `dist/${version}/${publicName}`,
      publicName,
      artifactId,
      bytes: Buffer.byteLength(code, 'utf8'),
      privateMap: `private/maps/${version}/${mapName}`,
      privateMapByArtifact: `private/maps/${version}/${artifactId}.map`,
      entrySource: path.relative(ROOT, e.entry).replace(/\\/g, '/')
    };
  }

  return {
    version,
    buildNo: nextBuildNo(registry),
    builtAt: new Date().toISOString(),
    main: artifacts.main,
    ops: artifacts.ops
  };
}

/**
 * 公开目录数据（非敏感示例药目，允许公网分发）。
 */
function emitCatalogData() {
  const seed = JSON.parse(fs.readFileSync(path.join(SRC, 'catalog', 'share', 'seed.json'), 'utf8'));
  const out = path.join(ROOT, 'public', 'catalog-data.js');
  fs.writeFileSync(out, 'window.CATALOG = ' + JSON.stringify(seed) + ';\n');
  return { file: 'catalog-data.js', count: seed.length, bytes: fs.statSync(out).size };
}

/**
 * 生成公开首屏 HTML：仅引用 v1 首屏包与目录数据；绝不引用运维包或映射。
 */
function emitIndexHtml(builds) {
  const v1 = builds.find((b) => b.version === 'v1');
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>医保药品目录公示</title>
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;color:#1f2933;background:#f5f7fa}
  header{padding:16px 24px;background:#0b5cad;color:#fff}
  header h1{margin:0 0 4px;font-size:20px}
  #build-tag{font-size:12px;opacity:.85}
  main{padding:16px 24px}
  table{border-collapse:collapse;width:100%;background:#fff;font-size:14px}
  th,td{border:1px solid #e1e6eb;padding:6px 10px;text-align:left}
  th{background:#eef3f8}
  .toolbar{margin:12px 0;display:flex;gap:8px;flex-wrap:wrap}
  #ops-console{margin-top:12px}
</style>
</head>
<body>
<header><h1>医保药品目录公示（示例）</h1><div id="build-tag">构建 ${v1.buildNo} · 版号 v1</div></header>
<main>
  <div class="toolbar"><button id="btn-ops">受权排障（加载运维包）</button></div>
  <table id="catalog"></table>
  <div id="ops-console"></div>
</main>
<script src="/catalog-data.js"></script>
<script>window.__OPS_ORIGIN__ = "http://localhost:${PORTS.ops}";</script>
<script src="/dist/v1/${v1.main.publicName}"></script>
<script>
  document.getElementById('btn-ops').addEventListener('click', function () {
    if (window.MedCatalog && window.MedCatalog.loadOpsConsole) window.MedCatalog.loadOpsConsole();
  });
</script>
</body>
</html>`;
  fs.writeFileSync(path.join(ROOT, 'public', 'index.html'), html);
  return { file: 'index.html' };
}

/**
 * 公开产物泄漏自检：任何公开文件都不得含映射指引或私有路径。
 */
function auditPublic() {
  const findings = [];
  const forbidden = [
    /sourceMappingURL/i,
    /private\/maps/,
    /local-cache/,
    /__debug__/,
    /src\/catalog\//,
    /\.map\b/
  ];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) { walk(p); continue; }
      const text = fs.readFileSync(p, 'utf8');
      for (const re of forbidden) {
        if (re.test(text)) findings.push({ file: path.relative(ROOT, p), pattern: String(re) });
      }
      if (name.endsWith('.map')) findings.push({ file: path.relative(ROOT, p), pattern: 'map-file-in-public' });
    }
  };
  walk(path.join(ROOT, 'public'));
  return findings;
}

async function main() {
  cleanPublicDist();
  let registry = { builds: [] };
  const builds = [];
  for (const version of ['v1', 'v2']) {
    const b = await buildVersion(version, { builds: [...registry.builds, ...builds] });
    builds.push(b);
  }
  const catalogData = emitCatalogData();
  emitIndexHtml(builds);
  registry.builds.push(...builds);
  ensureDir(path.dirname(REGISTRY));
  fs.writeFileSync(REGISTRY, JSON.stringify(registry, null, 2));

  const findings = auditPublic();
  if (findings.length) {
    console.error('公开产物泄漏自检失败:', JSON.stringify(findings, null, 2));
    process.exit(1);
  }
  console.log('构建完成：');
  for (const b of builds) {
    console.log(`  ${b.version} ${b.buildNo} main=${b.main.publicName} (${b.main.bytes}B) ops=${b.ops.publicName} (${b.ops.bytes}B)`);
  }
  console.log(`  目录数据 ${catalogData.count} 条 / ${catalogData.bytes}B`);
  console.log('  公开泄漏自检通过：无映射指引 / 私有路径 / map 文件。');
}

main().catch((e) => { console.error(e); process.exit(1); });
