// 03-roster.test.js — bulk import, level system, claim logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, makeClient } from './helpers/server.js';

async function setup() {
  const srv = await startServer();
  const t = makeClient(srv.url);
  await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'Ростер' } })).json;
  return { srv, t, cls };
}

// ---------- 3.1 bulk import ----------

test('bulk import: 30 names -> 30 rows; same names again -> 0 added', async () => {
  const { srv, t, cls } = await setup();
  try {
    const names = Array.from({ length: 30 }, (_, i) => `Ученик ${i + 1}`).join('\n');
    let r = await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names } });
    assert.equal(r.status, 200);
    assert.equal(r.json.added, 30, 'first import must add 30');
    let rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.equal(rows.length, 30, 'roster must contain 30 rows');

    r = await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names } });
    assert.equal(r.json.added, 0, 're-import of identical names must add 0');
    rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.equal(rows.length, 30, 'no duplicates must appear');
  } finally {
    await srv.close();
  }
});

test('bulk import: empty lines and whitespace are trimmed', async () => {
  const { srv, t, cls } = await setup();
  try {
    const r = await t.req(`/api/classes/${cls.id}/members`, {
      method: 'POST',
      body: { names: '\n   \n  Иван Петров  \n\n   Анна   \n' },
    });
    assert.equal(r.json.added, 2, 'blank lines must be dropped, names trimmed');
    const rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.deepEqual(rows.map((m) => m.display_name), ['Иван Петров', 'Анна'], 'stored names must be trimmed');
  } finally {
    await srv.close();
  }
});

test('bulk import: name longer than 100 chars must be rejected', async () => {
  const { srv, t, cls } = await setup();
  try {
    const r = await t.req(`/api/classes/${cls.id}/members`, {
      method: 'POST',
      body: { names: 'X'.repeat(120) },
    });
    assert.equal(r.status, 400, 'long name must be rejected with 400');
  } finally {
    await srv.close();
  }
});

// ---------- 3.2 level system ----------

test('levels 1, 2, 3 persist; 0 and 4 are rejected', async () => {
  const { srv, t, cls } = await setup();
  try {
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'А\nБ\nВ' } });
    const rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    for (const [id, lvl] of [[rows[0].id, 1], [rows[1].id, 3], [rows[2].id, 2]]) {
      const r = await t.req(`/api/members/${id}`, { method: 'PATCH', body: { level: lvl } });
      assert.equal(r.status, 200, `level ${lvl} must be accepted`);
      assert.equal(r.json.level, lvl, `level ${lvl} must be stored`);
    }
    // verify persistence through the members list
    const again = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.deepEqual(again.map((m) => m.level), [1, 3, 2]);
    for (const bad of [0, 4]) {
      const r = await t.req(`/api/members/${rows[0].id}`, { method: 'PATCH', body: { level: bad } });
      assert.equal(r.status, 400, `level ${bad} must be rejected`);
      assert.match(r.json.error, /1, 2 или 3/, 'rejection message must list valid levels');
    }
  } finally {
    await srv.close();
  }
});

// ---------- 3.3 claim logic ----------

test('claim: unclaimed member can be claimed; claimed member returns "Имя уже занято"', async () => {
  const { srv, t, cls } = await setup();
  try {
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Оля' } });
    const member = (await t.req(`/api/classes/${cls.id}/members`)).json[0];
    const s = makeClient(srv.url);
    let r = await s.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: member.id, pin: '1234' } });
    assert.equal(r.status, 200, 'unclaimed member must be claimable');
    assert.equal(r.json.ok, true);

    // now claimed: a second attempt with the same member must fail with the Russian message
    const s2 = makeClient(srv.url);
    r = await s2.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: member.id, pin: '9999' } });
    assert.equal(r.status, 400, 'claimed member must be rejected');
    assert.equal(r.json.error, 'Имя уже занято');
  } finally {
    await srv.close();
  }
});

test('claim race: two simultaneous claims of the same name -> exactly one succeeds', async () => {
  const { srv, t, cls } = await setup();
  try {
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Виктор' } });
    const member = (await t.req(`/api/classes/${cls.id}/members`)).json[0];
    const s1 = makeClient(srv.url);
    const s2 = makeClient(srv.url);
    const [r1, r2] = await Promise.all([
      s1.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: member.id, pin: '1111' } }),
      s2.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: member.id, pin: '2222' } }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 400], `exactly one claim must win, got ${statuses}`);
    const ok = statuses[0] === 200 ? (r1.status === 200 ? r1 : r2) : r1;
    assert.equal(ok.json.ok, true, 'the winner must receive a session');
    const rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.equal(rows.filter((m) => m.id === member.id && m.user_id !== null).length, 1, 'member must be bound to exactly one user');
  } finally {
    await srv.close();
  }
});
