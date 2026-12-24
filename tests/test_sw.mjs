import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../web/sw.js', import.meta.url), 'utf8');

function worker({ precacheFails = false, cacheOpenGate, fetch = async () => new Response('online') } = {}) {
  const handlers = {};
  const stores = new Map([['hhu-schedule-v5', new Map([['old', new Response('old')]])]]);
  const caches = {
    async open(name) {
      if (cacheOpenGate) await cacheOpenGate;
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        async addAll(assets) {
          if (precacheFails) throw new Error('asset failed');
          for (const asset of assets) entries.set(asset, new Response(asset));
        },
        async put(request, response) { entries.set(request.url || request, response); },
      };
    },
    async match(request) {
      const key = request.url || request;
      for (const entries of stores.values()) if (entries.has(key)) return entries.get(key).clone();
      return undefined;
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  let skips = 0;
  const self = {
    addEventListener(name, handler) { handlers[name] = handler; },
    skipWaiting() { skips += 1; },
    clients: { claim: async () => {} },
  };
  runInNewContext(script, { self, caches, fetch, Response, URL, location: { origin: 'https://example.org' } });
  function event(request) {
    const waits = [];
    let response;
    return {
      request,
      waits,
      waitUntil(promise) { waits.push(promise); },
      respondWith(promise) { response = promise; },
      get response() { return response; },
    };
  }
  return { handlers, stores, caches, event, get skips() { return skips; } };
}

test('预缓存失败时保留旧版本，不激活不完整的新缓存', async () => {
  const sw = worker({ precacheFails: true });
  const install = sw.event();
  sw.handlers.install(install);
  await assert.rejects(install.waits[0], /asset failed/);
  assert.deepEqual(await sw.caches.keys(), ['hhu-schedule-v5']);
  assert.equal(sw.skips, 0);
});

test('完整预缓存后才激活并删除旧版本', async () => {
  const sw = worker();
  const install = sw.event();
  sw.handlers.install(install);
  await Promise.all(install.waits);
  assert.equal(sw.skips, 1);
  assert.ok(sw.stores.get('hhu-schedule-v6').has('./app.js'));
  const activate = sw.event();
  sw.handlers.activate(activate);
  await Promise.all(activate.waits);
  assert.deepEqual(await sw.caches.keys(), ['hhu-schedule-v6']);
});

test('离线命中外壳时返回缓存，后台失败不会泄漏未处理的拒绝', async () => {
  const sw = worker({ fetch: async () => { throw new TypeError('offline'); } });
  await sw.caches.open('hhu-schedule-v6').then((cache) => cache.put('https://example.org/app.js', new Response('cached')));
  const request = new Request('https://example.org/app.js');
  const event = sw.event(request);
  sw.handlers.fetch(event);
  assert.equal(await (await event.response).text(), 'cached');
  await assert.doesNotReject(Promise.all(event.waits));
});

test('联网响应写入缓存受事件生命周期保护，课表离线不伪装同步成功', async () => {
  const sw = worker();
  const request = new Request('https://example.org/data/schedule.enc.json');
  const event = sw.event(request);
  sw.handlers.fetch(event);
  assert.equal(await (await event.response).text(), 'online');
  assert.equal(event.waits.length, 1);
  await Promise.all(event.waits);
  assert.equal(await (await sw.caches.match(request)).text(), 'online');

  const offline = worker({ fetch: async () => { throw new TypeError('offline'); } });
  await offline.caches.open('hhu-schedule-v6').then((cache) => cache.put(request, new Response('stale')));
  const failed = offline.event(request);
  offline.handlers.fetch(failed);
  await assert.rejects(failed.response, /offline/);
});


test('课表响应被调用方立即读取时仍可写入延迟打开的缓存', async () => {
  let releaseCache;
  const cacheOpenGate = new Promise((resolve) => { releaseCache = resolve; });
  const sw = worker({ cacheOpenGate });
  const request = new Request('https://example.org/data/schedule.enc.json');
  const event = sw.event(request);
  sw.handlers.fetch(event);
  assert.equal(await (await event.response).text(), 'online');
  releaseCache();
  await Promise.all(event.waits);
  assert.equal(await (await sw.caches.match(request)).text(), 'online');
});
