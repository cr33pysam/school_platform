// 10-pwa.test.js — manifest, service worker behaviour, update flow.
//
// No browser is available (Puppeteer/Playwright not in the allowed deps), so
// the service worker is exercised functionally in a Node VM sandbox with a
// faithful mock of the SW APIs (caches, fetch, clients, skipWaiting).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'client', 'public');
const SW_SRC = () => readFileSync(path.join(PUB, 'sw.js'), 'utf8');
const reqKey = (req) => (typeof req === 'string' ? req : req.url);

// ---------- 10.1 installation ----------

test('manifest.json is valid (name, short_name, icons, display)', () => {
  const m = JSON.parse(readFileSync(path.join(PUB, 'manifest.json'), 'utf8'));
  assert.equal(typeof m.name, 'string', 'name required');
  assert.equal(typeof m.short_name, 'string', 'short_name required');
  assert.ok(Array.isArray(m.icons) && m.icons.length > 0, 'icons required');
  for (const ic of m.icons) {
    assert.ok(ic.src, 'icon.src required');
    assert.ok(ic.sizes, 'icon.sizes required');
    assert.ok(ic.type, 'icon.type required');
  }
  assert.match(m.display, /standalone|fullscreen|minimal-ui/);
  assert.equal(m.start_url, '/');
});

test('service worker registers: valid syntax, install/activate/fetch handlers, client registration', () => {
  new vm.Script(SW_SRC()); // throws on syntax error
  const main = readFileSync(path.join(ROOT, 'client', 'src', 'main.jsx'), 'utf8');
  assert.match(main, /navigator\.serviceWorker\.register\('\/sw\.js'\)/, 'main.jsx must register /sw.js');
  assert.match(main, /import\.meta\.env\.PROD/, 'registration must be production-only');
  const sw = runSw();
  for (const h of ['install', 'activate', 'fetch']) assert.ok(sw.handlers[h], `SW must handle "${h}"`);
});

test('install prompt prerequisites: manifest + SW + icons referenced from the app shell', () => {
  for (const f of ['manifest.json', 'sw.js', 'icon.svg']) {
    assert.ok(readFileSync(path.join(PUB, f), 'utf8').length > 0, f + ' must exist');
  }
  const html = readFileSync(path.join(ROOT, 'client', 'index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\/manifest\.json"\/>/, 'index.html must reference the manifest');
  assert.match(html, /<meta name="theme-color"/, 'theme-color required for installability');
  // The "install prompt after 2 visits" event itself is browser chrome and
  // cannot be driven without a real browser; all prerequisites are verified.
});

// ---------- service worker sandbox ----------

function runSw({ oldCaches = [] } = {}) {
  const stores = new Map(); // cacheName -> Map(url -> response)
  for (const name of oldCaches) stores.set(name, new Map());
  const handlers = {};
  const log = { skipped: false, claimed: false, deletes: [] };

  function cacheOf(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      addAll: async (urls) => {
        for (const u of urls) map.set(reqKey(u), await netFetch(u));
      },
      put: async (req, res) => map.set(reqKey(req), res),
      match: async (req) => map.get(reqKey(req)) || null,
      keys: () => [...map.keys()],
      delete: async (url) => map.delete(reqKey(url)),
    };
  }

  async function netFetch(url) {
    return { status: 200, ok: true, body: 'net:' + reqKey(url), clone() { return this; } };
  }

  const cachesMock = {
    open: (name) => Promise.resolve(cacheOf(name)),
    keys: async () => [...stores.keys()],
    delete: async (name) => {
      log.deletes.push(name);
      stores.delete(name);
    },
    match: async (req) => {
      for (const m of stores.values()) {
        const hit = m.get(reqKey(req));
        if (hit) return hit;
      }
      return null;
    },
  };

  const selfMock = {
    addEventListener(type, cb) {
      handlers[type] = cb;
    },
    skipWaiting() {
      log.skipped = true;
    },
    clients: {
      claim() {
        log.claimed = true;
      },
    },
  };

  const sandbox = {
    self: selfMock,
    caches: cachesMock,
    fetch: (u) => netFetch(u),
    URL,
    console,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SW_SRC(), ctx, { filename: 'sw.js' });
  return { handlers, stores, log, sandbox, netFetch };
}

function fire(handler, request) {
  let pending;
  handler({ request, waitUntil(p) { pending = p; } });
  return pending;
}

// ---------- 10.2 offline behaviour ----------

test('install: app shell cached in ck-v1', async () => {
  const sw = runSw();
  await fire(sw.handlers['install'], undefined);
  const installed = sw.stores.get('ck-v1');
  assert.ok(installed, 'install must create the ck-v1 cache');
  for (const u of ['/', '/index.html', '/manifest.json', '/icon.svg']) {
    assert.ok(installed.has(u), `install must cache ${u}`);
  }
});

test('offline: airplane mode -> navigation falls back to cached app shell', async () => {
  const sw = runSw({ oldCaches: ['ck-v1'] });
  // seed ck-v1 the way a real install would have
  for (const u of ['/', '/index.html', '/manifest.json', '/icon.svg']) {
    sw.stores.get('ck-v1').set(u, { status: 200, body: 'cached:' + u, clone() { return this; } });
  }
  // airplane mode: network fetch rejects
  sw.sandbox.fetch = () => Promise.reject(new Error('airplane mode'));
  const res = await fire(sw.handlers['fetch'], { url: 'http://app.test/class/5', mode: 'navigate', method: 'GET' });
  assert.equal(res.body, 'cached:/index.html', 'offline navigation must serve the cached app shell');
});

test('static assets: cache-first, network only on miss, then stored', async () => {
  const sw = runSw();
  await fire(sw.handlers['install'], undefined);
  sw.stores.get('ck-v1').set('http://app.test/assets/index.js', { status: 200, body: 'cached-asset' });
  const hit = await fire(sw.handlers['fetch'], { url: 'http://app.test/assets/index.js', mode: 'cors', method: 'GET' });
  assert.equal(hit.body, 'cached-asset', 'cached GET asset must be served from cache');
  const miss = await fire(sw.handlers['fetch'], { url: 'http://app.test/assets/new.js', mode: 'cors', method: 'GET' });
  assert.equal(miss.body, 'net:http://app.test/assets/new.js', 'miss must go to the network');
  assert.ok(sw.stores.get('ck-v1').has('http://app.test/assets/new.js'), 'fetched asset must be cached for next time');
});

test('API calls: never intercepted or cached by the SW (network-first, error UI on failure)', async () => {
  const sw = runSw();
  await fire(sw.handlers['install'], undefined);
  const handled = fire(sw.handlers['fetch'], { url: 'http://app.test/api/classes/1/activities', mode: 'cors', method: 'GET' });
  assert.equal(handled, undefined, 'API requests must pass through to the network');
  assert.ok(!sw.stores.get('ck-v1').has('http://app.test/api/classes/1/activities'), 'API responses must never be cached');
});

// ---------- 10.3 update flow ----------

test('update: activation deletes the old cache, keeps the current one, claims clients', async () => {
  const sw = runSw({ oldCaches: ['ck-v0', 'ck-v1'] });
  sw.stores.get('ck-v0').set('/index.html', { body: 'old' });
  await fire(sw.handlers['activate'], undefined);
  assert.ok(sw.log.skipped, 'SW must call skipWaiting to take control');
  assert.ok(sw.log.claimed, 'SW must claim clients');
  assert.ok(sw.log.deletes.includes('ck-v0'), 'stale cache ck-v0 must be deleted');
  assert.ok(sw.stores.has('ck-v1'), 'current cache must survive activation');

  // SPEC requires a "Доступно обновление" banner prompting a reload;
  // verify it exists somewhere in the client source.
  const files = readdirSync(path.join(ROOT, 'client', 'src'), { recursive: true, encoding: 'utf8' });
  const texts = files
    .filter((f) => /\.(jsx?|js)$/.test(f))
    .map((f) => readFileSync(path.join(ROOT, 'client', 'src', String(f)), 'utf8'))
    .join('\n');
  assert.match(texts, /Доступно обновление/, 'spec: a "Доступно обновление" banner must exist when a new version is available');
});
