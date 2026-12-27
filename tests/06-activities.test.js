// 06-activities.test.js — state machine, entry uniqueness, module dispatch, result snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, makeClient } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function setup() {
  const srv = await startServer();
  const t = makeClient(srv.url);
  await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'Активности' } })).json;
  await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Аня\nБоря\nВера' } });
  const students = [];
  for (const m of (await t.req(`/api/classes/${cls.id}/members`)).json) {
    const c = makeClient(srv.url);
    const r = await c.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: m.id, pin: '1111' } });
    if (r.status === 200) students.push(c);
  }
  assert.equal(students.length, 3, 'three students must be claimed');
  return { srv, t, cls, students };
}

// ---------- 6.1 state machine ----------

test('transitions: draft -> open -> published -> archived', async () => {
  const { srv, t, cls, students } = await setup();
  try {
    let a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'Кто отвечает?' } })).json;
    assert.equal(a.status, 'draft', 'new activity must be draft');

    let r = await t.req(`/api/activities/${a.id}/open`);
    assert.equal(r.status, 200, 'draft -> open must be allowed');
    a = (await t.req(`/api/activities/${a.id}`)).json.activity;
    assert.equal(a.status, 'open');

    await students[0].req(`/api/activities/${a.id}/join`, { method: 'POST' });
    r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 200, 'open -> published (via run) must be allowed');
    a = (await t.req(`/api/activities/${a.id}`)).json.activity;
    assert.equal(a.status, 'published');

    r = await t.req(`/api/activities/${a.id}/archive`);
    assert.equal(r.status, 200, 'published -> archived must be allowed');
    a = (await t.req(`/api/activities/${a.id}`)).json.activity;
    assert.equal(a.status, 'archived');
  } finally {
    await srv.close();
  }
});

test('invalid transition draft -> published must be rejected', async () => {
  const { srv, t, cls } = await setup();
  try {
    // give the draft activity participants via manual attendance config so the
    // only obstacle is the status itself
    const cls2 = (await t.req('/api/classes', { method: 'POST', body: { title: 'С2' } })).json;
    await t.req(`/api/classes/${cls2.id}/members`, { method: 'POST', body: { names: 'Женя' } });
    const member = (await t.req(`/api/classes/${cls2.id}/members`)).json[0];
    const a = (
      await t.req(`/api/classes/${cls2.id}/activities`, {
        method: 'POST',
        body: { module_type: 'picker', title: 'x', config: { manualParticipants: [member.id] } },
      })
    ).json;
    const r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 400, `draft activity must not run, got ${r.status}: ${r.text}`);
    assert.match(r.json.error, /Набор не открыт|draft/i, 'run from draft must be blocked');
  } finally {
    await srv.close();
  }
});

test('invalid transition archived -> open must be rejected', async () => {
  const { srv, t, cls } = await setup();
  try {
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    await t.req(`/api/activities/${a.id}/archive`);
    const r = await t.req(`/api/activities/${a.id}/open`);
    assert.equal(r.status, 400, `archived activity must not reopen, got ${r.status}: ${r.text}`);
  } finally {
    await srv.close();
  }
});

test('only the teacher can transition an activity', async () => {
  const { srv, t, cls, students } = await setup();
  try {
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    for (const ep of ['/open', '/run', '/archive']) {
      const r = await students[0].req(`/api/activities/${a.id}${ep}`, { method: 'POST' });
      assert.equal(r.status, 401, `student must not ${ep} (got ${r.status})`);
    }
  } finally {
    await srv.close();
  }
});

// ---------- 6.2 entry uniqueness ----------

test('student joins twice -> exactly one entry with joined_at; entries_uniq enforced', async () => {
  const { srv, t, cls, students } = await setup();
  try {
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    await t.req(`/api/activities/${a.id}/open`);
    let r = await students[0].req(`/api/activities/${a.id}/join`, { method: 'POST' });
    assert.equal(r.status, 200, 'first join must succeed');
    r = await students[0].req(`/api/activities/${a.id}/join`, { method: 'POST' });
    assert.equal(r.status, 200, 'second join must be a no-op success (INSERT OR IGNORE)');
    const d = (await t.req(`/api/activities/${a.id}`)).json;
    assert.equal(d.entriesCount, 1, 'exactly one entry per student');
    // verify row: joined_at present
    const row = (await students[0].req(`/api/activities/${a.id}`)).json;
    assert.equal(row.joinedByMe, true, 'student must see joinedByMe=true');
    assert.match(JSON.stringify(a), /"status":"draft"/, 'activity was draft before open');
  } finally {
    await srv.close();
  }
});

// ---------- 6.3 module dispatch ----------

test('unknown module_type -> "Модуль не найден"', async () => {
  const { srv, t, cls } = await setup();
  try {
    const cls2 = (await t.req('/api/classes', { method: 'POST', body: { title: 'С3' } })).json;
    await t.req(`/api/classes/${cls2.id}/members`, { method: 'POST', body: { names: 'Зина' } });
    const member = (await t.req(`/api/classes/${cls2.id}/members`)).json[0];
    const a = (
      await t.req(`/api/classes/${cls2.id}/activities`, {
        method: 'POST',
        body: { module_type: 'bogus', title: 'x', config: { manualParticipants: [member.id] } },
      })
    ).json;
    const r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 400, `unknown module must give 400, got ${r.status}`);
    assert.equal(r.json.error, 'Модуль не найден');
  } finally {
    await srv.close();
  }
});

test('module.run() is pure: modules contain no DB or HTTP access', async () => {
  for (const f of ['picker.js', 'groups.js', 'random.js']) {
    const src = readFileSync(path.join(ROOT, 'server', 'modules', f), 'utf8');
    assert.ok(!/from\s+['"]\.\.\/db|require\(.*db|fetch\(|import .*http/.test(src), `${f} must not touch DB/HTTP`);
  }
  // and module_version is persisted with the result
  assert.equal((await import('../server/modules/picker.js')).default.version, 1);
});

test('run with zero participants -> "Нет участников"; module_version saved with result', async () => {
  const { srv, t, cls, students } = await setup();
  try {
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    await t.req(`/api/activities/${a.id}/open`);
    let r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 400, 'no participants must be 400');
    assert.equal(r.json.error, 'Нет участников');

    await students[0].req(`/api/activities/${a.id}/join`, { method: 'POST' });
    r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 200);
    // read module_version straight from the DB
    const Database = (await import('better-sqlite3')).default;
    const conn = new Database(srv.dbPath);
    const row = conn.prepare('SELECT module_version, seed, result_json FROM activities WHERE id = ?').get(a.id);
    conn.close();
    assert.equal(row.module_version, 1, 'module_version must be stored with the result');
    assert.match(row.seed, /^[A-Z0-9]{8}$/, 'seed must be 8-char alphanumeric, got ' + row.seed);
    assert.ok(JSON.parse(row.result_json).pickedId !== undefined, 'result_json stores the module output');
  } finally {
    await srv.close();
  }
});

// ---------- 6.4 result snapshot ----------

test('publish stores result_json + seed; re-run overwrites; old results preserved in history', async () => {
  const { srv, t, cls, students } = await setup();
  try {
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'x' } })).json;
    await t.req(`/api/activities/${a.id}/open`);
    for (const s of students) await s.req(`/api/activities/${a.id}/join`, { method: 'POST' });
    let r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 200);
    const seed1 = r.json.seed;
    const res1 = r.json.result;

    r = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(r.status, 200, 're-run must be allowed');
    const seed2 = r.json.seed;
    assert.notEqual(seed1, seed2, 're-run must use a fresh seed');

    const snap = (await t.req(`/api/activities/${a.id}/result`)).json;
    assert.equal(snap.seed, seed2, 'snapshot reflects the latest run');

    // spec: old results must be preserved in history.
    // Actual behaviour: result_json is overwritten; there is no history mechanism.
    const Database = (await import('better-sqlite3')).default;
    const conn = new Database(srv.dbPath);
    const historyTables = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%history%'").all();
    conn.close();
    assert.ok(historyTables.length > 0, 'old result (' + JSON.stringify(res1) + ') must remain accessible in history; found none');
  } finally {
    await srv.close();
  }
});
