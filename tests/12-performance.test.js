// 12-performance.test.js — response times, concurrency, bundle size.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, makeClient, sseConnect } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'client', 'dist');

function timeit(fn) {
  const t0 = process.hrtime.bigint();
  return Promise.resolve()
    .then(fn)
    .then((v) => ({ v, ms: Number(process.hrtime.bigint() - t0) / 1e6 }));
}

test('GET /api/ping < 50ms (warm)', async () => {
  const srv = await startServer();
  try {
    const c = makeClient(srv.url);
    for (let i = 0; i < 5; i++) await c.req('/api/ping'); // warm
    const { v, ms } = await timeit(async () => (await c.req('/api/ping')).status);
    assert.equal(v, 200);
    assert.ok(ms < 50, `ping took ${ms.toFixed(1)}ms (limit 50ms)`);
  } finally {
    await srv.close();
  }
});

test('POST /api/login < 200ms (scrypt expected to dominate)', async () => {
  const srv = await startServer();
  try {
    const c = makeClient(srv.url);
    const { v, ms } = await timeit(async () => (await c.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } })).status);
    assert.equal(v, 200, 'login must succeed');
    assert.ok(ms < 200, `login took ${ms.toFixed(1)}ms (limit 200ms)`);
  } finally {
    await srv.close();
  }
});

test('GET /classes/:id/activities with 100 activities < 100ms', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'P' } })).json;
    for (let i = 0; i < 100; i++) {
      await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'a' + i } });
    }
    await t.req(`/api/classes/${cls.id}/activities`); // warm
    const { v, ms } = await timeit(async () => (await t.req(`/api/classes/${cls.id}/activities`)).json);
    assert.equal(v.activities.length, 100);
    assert.ok(ms < 100, `100-activity list took ${ms.toFixed(1)}ms (limit 100ms)`);
  } finally {
    await srv.close();
  }
});

test('POST /activities/:id/run with 30 participants < 500ms', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'P2' } })).json;
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: Array.from({ length: 30 }, (_, i) => 'S' + i).join('\n') } });
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'groups', title: 'g', config: { manualParticipants: [] } } })).json;
    const members = (await t.req(`/api/classes/${cls.id}/members`)).json;
    // zero-device mode: 30 participants via manual attendance (no claim needed)
    await t.req(`/api/activities/${a.id}/open`);
    await t.req(`/api/activities/${a.id}/attendance`, { method: 'POST', body: { memberIds: members.map((m) => m.id) } });
    const { v, ms } = await timeit(async () => t.req(`/api/activities/${a.id}/run`));
    assert.equal(v.status, 200, 'run must succeed');
    assert.ok(ms < 500, `run with 30 participants took ${ms.toFixed(1)}ms (limit 500ms)`);
  } finally {
    await srv.close();
  }
});

test('concurrency: 30 students join the same activity simultaneously -> all succeed', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'C30' } })).json;
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: Array.from({ length: 30 }, (_, i) => 'У' + i).join('\n') } });
    const members = (await t.req(`/api/classes/${cls.id}/members`)).json;
    const students = [];
    for (const m of members) {
      const c = makeClient(srv.url);
      const r = await c.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: m.id, pin: '1234' } });
      assert.equal(r.status, 200, `claim ${m.display_name}`);
      students.push(c);
    }
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    await t.req(`/api/activities/${a.id}/open`);
    const results = await Promise.all(students.map((s) => s.req(`/api/activities/${a.id}/join`, { method: 'POST' })));
    assert.ok(results.every((r) => r.status === 200), `all 30 joins must succeed, got ${results.filter((r) => r.status !== 200).length} failures`);
    const d = (await t.req(`/api/activities/${a.id}`)).json;
    assert.equal(d.entriesCount, 30, 'exactly 30 entries must exist (no duplicates under concurrency)');
  } finally {
    await srv.close();
  }
});

test('concurrency: 10 SSE streams open simultaneously -> all receive the event', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'S10' } })).json;
    const subs = [];
    for (let i = 0; i < 10; i++) subs.push(await sseConnect(srv.url, cls.id, t.jar.sid));
    await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } });
    for (const s of subs) await s.waitFor('activity:created', 5000);
    for (const s of subs) {
      assert.equal(s.count('activity:created'), 1, 'each of the 10 streams must get exactly one event');
      await s.close();
    }
  } finally {
    await srv.close();
  }
});

test('1000 requests: server stable, no latency degradation (proxy for memory leak)', async () => {
  const srv = await startServer();
  try {
    const c = makeClient(srv.url);
    const first = [];
    for (let i = 0; i < 50; i++) {
      const { ms } = await timeit(async () => (await c.req('/api/ping')).status);
      first.push(ms);
    }
    for (let i = 0; i < 1000; i++) await c.req('/api/ping');
    const last = [];
    for (let i = 0; i < 50; i++) {
      const { ms } = await timeit(async () => (await c.req('/api/ping')).status);
      last.push(ms);
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    assert.ok(srv.proc.exitCode === null, 'server must still be alive after 1000+ requests');
    assert.ok(avg(last) < 3 * avg(first), `latency degraded: first-50 avg ${avg(first).toFixed(1)}ms vs last-50 avg ${avg(last).toFixed(1)}ms`);
  } finally {
    await srv.close();
  }
});

test('bundle size: client/dist < 500KB gzipped; single JS+CSS chunk (tree-shaken)', () => {
  const files = [
    path.join(DIST, 'index.html'),
    path.join(DIST, 'sw.js'),
    path.join(DIST, 'manifest.json'),
    path.join(DIST, 'icon.svg'),
    ...readdirSync(path.join(DIST, 'assets')).map((f) => path.join(DIST, 'assets', f)),
  ];
  let total = 0;
  for (const f of files) total += gzipSync(readFileSync(f)).length;
  const kb = total / 1024;
  assert.ok(kb < 500, `dist gzipped total ${kb.toFixed(1)}KB exceeds 500KB`);
  const jsAssets = readdirSync(path.join(DIST, 'assets')).filter((a) => a.endsWith('.js'));
  const cssAssets = readdirSync(path.join(DIST, 'assets')).filter((a) => a.endsWith('.css'));
  assert.equal(jsAssets.length, 1, 'single JS bundle expected (tree-shaken, no dead code)');
  assert.equal(cssAssets.length, 1, 'single CSS bundle expected');
});
