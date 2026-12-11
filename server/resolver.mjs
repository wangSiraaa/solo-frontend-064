// 私有源映射反解器：仅凭版本 + 产物身份凭证，事后离线精确还原原始业务文件与行偏移。
// 底线：错版错配一律 verified:false / status:"unverified"（未核），绝不给出误导性行号。
// 性能：映射消费者按 artifactId 缓存；批量帧解析线性开销。
import fs from 'node:fs';
import path from 'node:path';
import { SourceMapConsumer } from 'source-map';
import { verifyArtifact, privateMapPath } from './registry.mjs';

const consumerCache = new Map(); // artifactId -> { consumer, raw }

async function getConsumer(build, artifact) {
  if (consumerCache.has(artifact.artifactId)) return consumerCache.get(artifact.artifactId);
  const mapPath = path.join(path.resolve(import.meta.dirname, '..'), artifact.privateMap);
  if (!fs.existsSync(mapPath)) {
    throw Object.assign(new Error(`私有映射缺失：${artifact.privateMap}`), { code: 'MAP_MISSING' });
  }
  const raw = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  if (raw.x_artifact_id !== artifact.artifactId) {
    throw Object.assign(new Error('私有映射绑定身份与产物身份不符'), { code: 'MAP_BINDING_MISMATCH' });
  }
  const consumer = await new SourceMapConsumer(raw);
  const entry = { consumer, raw, mapPath };
  consumerCache.set(artifact.artifactId, entry);
  return entry;
}

// 帧形如： at fn (http://h/dist/v1/main.abc.js:1:961)  或  at http://h/dist/v1/main.abc.js:1:961
const FRAME_RE = /at\s+(?:[^\s(]+\s+\()?([^\s():]+):(\d+):(\d+)\)?/g;

/**
 * 从堆栈中抽取帧。返回 { frames, referencedFiles }。
 */
export function parseStack(stack) {
  const frames = [];
  const referencedFiles = new Set();
  if (typeof stack !== 'string') return { frames, referencedFiles };
  let m;
  FRAME_RE.lastIndex = 0;
  while ((m = FRAME_RE.exec(stack)) !== null) {
    const file = m[1];
    const base = file.split(/[\\/]/).pop();
    if (!/\.js$/.test(base)) continue; // 只关心 JS 产物帧
    referencedFiles.add(base);
    frames.push({ raw: m[0], file, base, line: Number(m[2]), column: Number(m[3]) });
  }
  return { frames, referencedFiles };
}

function isUnverified(reason, extra) {
  return {
    verified: false,
    status: 'unverified',
    label: '未核',
    message: '未核：产物身份与登记构建不符，拒绝还原，避免误导。',
    reason,
    lineInfo: null,
    frames: null,
    ...(extra || {})
  };
}

/**
 * 主入口：反解。
 * payload = { version, buildNo?, artifactId, stack, role? }
 * role 用于多产物（main/ops）场景；默认取与堆栈文件名匹配的那个产物。
 */
export async function resolveStack(payload) {
  const started = process.hrtime.bigint();
  const { version, buildNo, artifactId, stack } = payload || {};

  // 1) 身份校验：未通过直接判未核。
  const verified = verifyArtifact({ version, artifactId, buildNo });
  if (!verified.ok) {
    return isUnverified(verified.reason);
  }
  const { build, artifact } = verified;

  // 2) 堆栈帧中引用的产物文件名必须属于该构建；否则错版错配。
  const parsed = parseStack(stack);
  const artifactNames = new Set([build.main.publicName, build.ops.publicName]);
  const foreign = [...parsed.referencedFiles].filter((f) => !artifactNames.has(f));
  if (foreign.length) {
    return isUnverified(
      `堆栈引用的产物不属于构建 ${build.buildNo}（${build.version}）：${foreign.join(', ')}`
    );
  }
  // 堆栈中至少要出现一个本构建产物文件。
  const ownFrames = parsed.frames.filter((f) => artifactNames.has(f.base));
  if (!ownFrames.length) {
    return isUnverified(`堆栈中未出现构建 ${build.buildNo} 的产物帧，无法核对`);
  }

  // 3) 选择映射：优先按堆栈中出现的产物角色；否则用请求 artifact。
  const hasMain = ownFrames.some((f) => f.base === build.main.publicName);
  const hasOps = ownFrames.some((f) => f.base === build.ops.publicName);
  const targets = [];
  if (hasMain) targets.push({ artifact: build.main, name: build.main.publicName });
  if (hasOps) targets.push({ artifact: build.ops, name: build.ops.publicName });
  if (!targets.length) targets.push({ artifact, name: artifact.publicName });

  const outFrames = [];
  for (const f of ownFrames) {
    const target = targets.find((t) => t.name === f.base) || targets[0];
    let entry;
    try {
      entry = await getConsumer(build, target.artifact);
    } catch (e) {
      return isUnverified(`映射不可用：${e.message}`, { code: e.code || 'MAP_ERROR' });
    }
    const orig = entry.consumer.originalPositionFor({ line: f.line, column: f.column });
    if (!orig || !orig.source) {
      outFrames.push({
        minified: { file: f.base, line: f.line, column: f.column },
        original: null,
        resolved: false
      });
      continue;
    }
    let srcLine = null;
    const content = entry.consumer.sourceContentFor(orig.source, true);
    if (content) {
      const lines = content.split('\n');
      srcLine = lines[orig.line - 1] != null ? lines[orig.line - 1].trim() : null;
    }
    outFrames.push({
      minified: { file: f.base, line: f.line, column: f.column },
      original: {
        source: orig.source,
        line: orig.line,
        column: orig.column,
        name: orig.name || null
      },
      sourceLine: srcLine,
      resolved: true
    });
  }

  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const primary = outFrames.find((f) => f.resolved) || null;

  return {
    verified: true,
    status: 'verified',
    label: '已核',
    buildNo: build.buildNo,
    version: build.version,
    artifactId,
    frameCount: outFrames.length,
    primary: primary
      ? { source: primary.original.source, line: primary.original.line, column: primary.original.column }
      : null,
    frames: outFrames,
    elapsedMs: Math.round(elapsedMs * 1000) / 1000
  };
}

export function clearConsumerCache() {
  for (const { consumer } of consumerCache.values()) {
    if (consumer && typeof consumer.destroy === 'function') consumer.destroy();
  }
  consumerCache.clear();
}
