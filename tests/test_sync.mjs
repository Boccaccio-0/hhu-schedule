import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { downloadSchedule, unlockSchedule } from '../web/schedule-sync.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/sample.${name}.json`, import.meta.url)));
const envelope = fixture('enc');
const plain = fixture('plain');
const pass = 'demo-pass';
const local = 'data/schedule.enc.json';
const pages = 'https://boccaccio-0.github.io/hhu-schedule/data/schedule.enc.json';
const raw = 'https://raw.githubusercontent.com/Boccaccio-0/hhu-schedule/main/web/data/schedule.enc.json';

test('APK 首次解锁可用安装包，联网同步只访问主站', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.cache, 'no-store');
    requests.push(url);
    return Response.json(envelope);
  });
  assert.equal((await unlockSchedule(pass, { android: true })).source, 'bundle');
  const result = await downloadSchedule(pass, { android: true });
  assert.equal(result.source, 'primary');
  assert.deepEqual(result.schedule, plain);
  assert.deepEqual(requests, [local, pages]);
});

test('主站连接失败时使用同一仓库的备用文件', async (t) => {
  const requests = [];
  const onBackup = t.mock.fn();
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url);
    if (url === pages) throw new TypeError('Failed to fetch');
    return Response.json(envelope);
  });
  const result = await downloadSchedule(pass, { android: true, onBackup });
  assert.deepEqual(requests, [pages, raw]);
  assert.equal(onBackup.mock.callCount(), 1);
  assert.equal(result.source, 'backup');
  assert.deepEqual(result.schedule, plain);
});

test('两个远端均失败时不能退回安装包并误报成功', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url);
    return url === local ? Response.json(envelope) : new Response(null, { status: 503 });
  });
  await assert.rejects(downloadSchedule(pass, { android: true }), /HTTP 503/);
  assert.deepEqual(requests, [pages, raw]);
});

test('请求卡住或只收到响应头时，两个地址各 6 秒后中止', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals = [];
  const bodyStarted = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    signals.push(signal);
    const pending = new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    if (url === pages) return pending;
    return { ok: true, json() { bodyStarted.resolve(); return pending; } };
  });
  const result = downloadSchedule(pass, { android: true });
  t.mock.timers.tick(6000);
  await bodyStarted.promise;
  t.mock.timers.tick(6000);
  await assert.rejects(result, /超时/);
  assert.deepEqual(signals.map((s) => s.aborted), [true, true]);
});

test('主站与备用地址均比本机旧时拒绝回滚', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(envelope));
  const previousUpdated = new Date(Date.parse(envelope.updated) + 1000).toISOString();
  await assert.rejects(downloadSchedule(pass, { android: true, previousUpdated }), /比本机旧/);
});

test('口令错误或返回非课表文件都不能算成功', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(envelope));
  await assert.rejects(downloadSchedule('wrong', { android: true }), { name: 'OperationError' });
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => new Response('<html>登录页</html>'));
  await assert.rejects(downloadSchedule(pass), /格式有误/);
  fetch.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(downloadSchedule(pass), /不完整/);
});

test('PWA 离线缓存只能解锁，不能作为联网结果', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  const match = t.mock.fn(async () => Response.json(envelope));
  const previous = globalThis.caches;
  globalThis.caches = { match };
  t.after(() => { if (previous) globalThis.caches = previous; else delete globalThis.caches; });
  await assert.rejects(downloadSchedule(pass), /无法连接/);
  assert.equal(match.mock.callCount(), 0);
  assert.equal((await unlockSchedule(pass)).source, 'offline');
  assert.equal(match.mock.calls[0].arguments[0], local);
});


test('密文未变但元数据哈希被篡改时拒绝更新', async (t) => {
  const tampered = { ...envelope, payloadHash: '0'.repeat(64) };
  t.mock.method(globalThis, 'fetch', async () => Response.json(tampered));
  await assert.rejects(downloadSchedule(pass), /校验失败/);
});
