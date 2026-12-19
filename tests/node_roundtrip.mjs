/**
 * 浏览器解密链路验证：用 Node 的 WebCrypto（与浏览器 crypto.subtle 同一套 API）
 * 解密 tests/fixtures/sample.enc.json，确认前端能解开 Python 生成的密文。
 *
 * 用法：node tests/node_roundtrip.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decryptEnvelope } from '../web/schedule-sync.js';

const here = dirname(fileURLToPath(import.meta.url));

const envelope = JSON.parse(readFileSync(join(here, 'fixtures', 'sample.enc.json'), 'utf8'));
const expected = JSON.parse(readFileSync(join(here, 'fixtures', 'sample.plain.json'), 'utf8'));

/** 递归排序键，避免因键顺序差异误判。 */
const canonical = (value) => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
};

const decrypted = await decryptEnvelope(envelope, 'demo-pass');
if (JSON.stringify(canonical(decrypted)) !== JSON.stringify(canonical(expected))) {
  console.error('✗ WebCrypto 解密结果与 sample.plain.json 不一致');
  process.exit(1);
}
console.log(`✓ WebCrypto 解密通过：${decrypted.courses.length} 条课程安排，学期 ${decrypted.term}`);
