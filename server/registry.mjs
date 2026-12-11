// 构建登记表访问：按版本/构建号/产物身份凭证校验真实产物。
// 防错配核心：反解前必须确认 (version, buildNo, artifactId) 三者与登记一致，
// 且 artifactId 必须等于公开产物字节的 sha256；否则判“未核”，绝不返回误导性行号。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REGISTRY_FILE, PUBLIC_DIR, ROOT } from './config.mjs';

export function loadRegistry() {
  return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 列出登记构建（不含私有映射路径）。
 */
export function listBuilds() {
  const reg = loadRegistry();
  return reg.builds.map((b) => ({
    version: b.version,
    buildNo: b.buildNo,
    builtAt: b.builtAt,
    main: { artifactId: b.main.artifactId, publicFile: b.main.publicFile, bytes: b.main.bytes },
    ops: { artifactId: b.ops.artifactId, publicFile: b.ops.publicFile, bytes: b.ops.bytes }
  }));
}

/**
 * 校验产物身份：给定 version + artifactId(或 buildNo)，判断与登记是否一致。
 * 返回 { ok, build, reason }。任何不一致都必须 ok:false 并给出明确原因。
 */
export function verifyArtifact({ version, artifactId, buildNo }) {
  const reg = loadRegistry();
  let build = null;

  if (buildNo) {
    const byNo = reg.builds.find((b) => b.buildNo === buildNo);
    if (byNo) {
      if (version && byNo.version !== version) {
        return { ok: false, reason: `构建号 ${buildNo} 归属 ${byNo.version}，与请求版本 ${version} 不符`, build: null };
      }
      build = byNo;
    }
  }
  if (!build && version) {
    // 若未给构建号，则取该版本最近的登记。
    const list = reg.builds.filter((b) => b.version === version);
    build = list[list.length - 1] || null;
  }

  if (!build) {
    return { ok: false, reason: `未找到登记构建（version=${version || '-'} buildNo=${buildNo || '-'}）`, build: null };
  }

  // 产物身份凭证：artifactId 必须真实匹配某个公开产物。
  const artifacts = [build.main, build.ops];
  let matched = null;
  for (const a of artifacts) {
    if (!artifactId) {
      return { ok: false, reason: '缺少产物身份凭证（artifactId）', build: null };
    }
    if (a.artifactId === artifactId) {
      // 复核磁盘公开产物字节的 sha256，防止登记被篡改。
      const p = path.join(PUBLIC_DIR, a.publicFile);
      if (!fs.existsSync(p)) {
        return { ok: false, reason: `公开产物缺失：${a.publicFile}`, build: null };
      }
      const actual = sha256(fs.readFileSync(p));
      if (actual !== artifactId) {
        return { ok: false, reason: `产物身份凭证与磁盘字节不符（期望 ${artifactId.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`, build: null };
      }
      matched = a;
      break;
    }
  }
  if (!matched) {
    return {
      ok: false,
      reason: `产物身份凭证不属于构建 ${build.buildNo}（${build.version}）——疑似错版错配`,
      build: null
    };
  }

  return { ok: true, build, artifact: matched, reason: null };
}

export function privateMapPath(build, artifact) {
  return path.join(ROOT, artifact.privateMap);
}
