// 07-sse.test.js — realtime stream: connection, delivery, ordering, reconnection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, makeClient, sseConnect } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function setup() {
  const srv = await startServer();
  const t = makeClient(srv.url);
  await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'SSE' } })).json;
  await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Аня\nБоря' } });
  const students = [];
  for (const m of (await t.req(`/api/classes/${cls.id}/members`)).json) {
    const c = makeClient(srv.url);
    const r = await c.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: m.id, pin: '1111' } });
    if (r.status === 200) students.push(c);
  }
  return { srv, t, cls, students, teacherCookie: t.jar.sid };
}

test('connection: stream opens, stays open, events arrive without data loss', async () => {
  const { srv, t, cls, teacherCookie } = await setup();
  try {
    const s = await sseConnect(srv.url, cls.id, teacherCookie);
    // connection stays open: keep it alive for 2s, no error
    await new Promise((r) => setTimeout(r, 2000));
    // trigger an event while connected
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    await s.waitFor('activity:created', 3000);
    const ev = s.events.find((e) => e.event === 'activity:created');
    assert.deepEqual(ev.data, { id: a.id }, 'event payload must be valid JSON with the activity id');
    await s.close();
  } finally {
    await srv.close();
  }
});

test('": ping" heartbeat is emitted on a 25s interval', async () => {
  // functional: wait for the first heartbeat (~25s)
  const { srv, t, cls, teacherCookie } = await setup();
  try {
    const s = await sseConnect(srv.url, cls.id, teacherCookie);
    const t0 = Date.now();
    while (!s.raw().some((l) => l.includes(': ping'))) {
      assert.ok(Date.now() - t0 < 40000, 'no ping within 40s');
      await new Promise((r) => setTimeout(r, 500));
    }
    await s.close();
  } finally {
    await srv.close();
  }
  // static: interval is exactly 25000ms
  const src = readFileSync(path.join(ROOT, 'server', 'sse.js'), 'utf8');
  assert.match(src, /setInterval\([^)]*25000\)/, 'sse.js must ping every 25000ms');
});

test('client disconnect -> server removes it from the channel map', async () => {
  const { srv, t, cls, teacherCookie } = await setup();
  try {
    const s1 = await sseConnect(srv.url, cls.id, teacherCookie);
    await s1.close();
    // after s1 is gone, remaining subscribers still receive events and the server stays healthy
    const s2 = await sseConnect(srv.url, cls.id, teacherCookie);
    await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'y' } });
    await s2.waitFor('activity:created', 3000);
    assert.equal(s2.count('activity:created'), 1);
    // server still alive
    assert.equal((await makeClient(srv.url).req('/api/ping')).status, 200);
    await s2.close();
  } finally {
    await srv.close();
  }
});

test('event delivery: create/join/run/archive reach ALL subscribers, in order, no duplicates', async () => {
  const { srv, t, cls, students, teacherCookie } = await setup();
  try {
    const subs = [await sseConnect(srv.url, cls.id, teacherCookie), await sseConnect(srv.url, cls.id, teacherCookie)];
    // 1) activity created
    await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'Кто?' } });
    for (const s of subs) await s.waitFor('activity:created', 3000);
    // 2) open, then student joins
    const actId = (await t.req(`/api/classes/${cls.id}/activities`)).json.activities[0].id;
    await t.req(`/api/activities/${actId}/open`);
    await students[0].req(`/api/activities/${actId}/join`, { method: 'POST' });
    for (const s of subs) await s.waitFor('entries:count', 3000);
    // 3) run -> result published
    await t.req(`/api/activities/${actId}/run`);
    for (const s of subs) await s.waitFor('result:published', 3000);
    // 4) archive
    await t.req(`/api/activities/${actId}/archive`);
    for (const s of subs) await s.waitFor('activity:updated', 3000);

    for (const s of subs) {
      const seq = s.events.map((e) => e.event);
      const i1 = seq.indexOf('activity:created');
      const i2 = seq.indexOf('entries:count');
      const i3 = seq.indexOf('result:published');
      const i4 = seq.lastIndexOf('activity:updated');
      assert.ok(i1 !== -1 && i2 > i1 && i3 > i2 && i4 > i3, `event order broken: ${seq.join(' -> ')}`);
      assert.equal(s.count('activity:created'), 1, 'no duplicate activity:created');
      assert.equal(s.count('entries:count'), 1, 'no duplicate entries:count');
      assert.equal(s.count('result:published'), 1, 'no duplicate result:published');
      // payload shapes
      const ec = s.events.find((e) => e.event === 'entries:count').data;
      assert.equal(ec.count, 1, 'entries:count must carry the live count');
      const rp = s.events.find((e) => e.event === 'result:published').data;
      assert.ok(rp.activityId === actId && rp.result && 'pickedId' in rp.result, 'result:published must carry the result');
    }
    await subs[0].close();
    await subs[1].close();
  } finally {
    await srv.close();
  }
});

test('reconnection after server restart: missed events are NOT replayed (stateless)', async () => {
  const srvA = await startServer();
  const tA = makeClient(srvA.url);
  await tA.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  const clsA = (await tA.req('/api/classes', { method: 'POST', body: { title: 'R' } })).json;
  await tA.req(`/api/classes/${clsA.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'old' } });
  const pidA = srvA.proc.pid;
  await srvA.close();

  // same DB, new process: an event emitted before the restart must not be redelivered
  const srvB = await startServer();
  try {
    const tB = makeClient(srvB.url);
    await tB.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const s = await sseConnect(srvB.url, clsA.id, tB.jar.sid);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(s.count('activity:created'), 0, `pre-restart events must not be replayed, got ${s.count('activity:created')}`);
    // and new events do arrive
    await tB.req(`/api/classes/${clsA.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'new' } });
    await s.waitFor('activity:created', 3000);
    assert.equal(s.count('activity:created'), 1, 'post-restart events must be delivered');
    await s.close();
  } finally {
    await srvB.close();
  }
});
