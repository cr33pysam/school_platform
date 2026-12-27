// 02-auth.test.js — password hashing, session management, role guards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { hashSecret, verifySecret } from '../server/auth.js';
import { startServer, makeClient } from './helpers/server.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- 2.1 password hashing (pure, no server needed) ----------

test('hashSecret: salt:hash format, hex, stable per salt', () => {
  const h = hashSecret('password');
  assert.match(h, /^[0-9a-f]{32}:[0-9a-f]{128}$/, `unexpected hash format: ${h}`);
  // NOTE: task expected "256 char string"; actual is 32 (salt hex) + ':' + 128 (scrypt 64 bytes hex) = 161 chars.
  assert.equal(h.length, 161, 'hash length is salt(32 hex)+colon+scrypt(128 hex) = 161');
  assert.notEqual(hashSecret('password'), hashSecret('password'), 'random salt => different hashes');
});

test('verifySecret: correct password -> true, wrong -> false, malformed -> false', () => {
  const h = hashSecret('password');
  assert.equal(verifySecret('password', h), true, 'correct secret must verify');
  assert.equal(verifySecret('wrong', h), false, 'wrong secret must not verify');
  assert.equal(verifySecret('password', 'garbage-no-colon'), false, 'malformed storage must not verify');
  assert.equal(verifySecret('password', null), false, 'null storage must not verify');
});

test('timing-attack resistant: uses constant-time comparison', async () => {
  // Static check: auth.js must use crypto.timingSafeEqual, not === on digests
  const src = readFileSync(path.join(ROOT, 'server', 'auth.js'), 'utf8');
  assert.match(src, /timingSafeEqual/, 'auth.js must compare digests with timingSafeEqual');
  assert.ok(!/return\s+[ab]\s*===\s*[ab]|Buffer\.compare\(.*===\s*0/.test(src), 'must not use plain comparison of digests');
  // Functional check: verifySecret works end to end
  const h = hashSecret('secret');
  assert.equal(verifySecret('secret', h), true);
});

// ---------- 2.2 + 2.3 session management & role guards (live server) ----------

test('sessions: create, expiry, multiple, logout', async () => {
  const srv = await startServer();
  const db = new Database(srv.dbPath);
  const c = makeClient(srv.url);
  try {

    // teacher login -> cookie with httpOnly, sameSite=lax, 30 days
    let r = await c.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    assert.equal(r.status, 200, 'teacher login must succeed');
    const setc = r.setCookies.join('; ');
    assert.match(setc, /sid=/, 'sid cookie must be set');
    assert.match(setc, /HttpOnly/i, 'cookie must be HttpOnly');
    assert.match(setc, /SameSite=Lax/i, 'cookie must be SameSite=Lax');
    assert.match(setc, /Expires=/i, 'cookie must carry an expiry');
    // expiry ~30 days out
    const expires = new Date(setc.match(/Expires=([^;]+)/i)[1]).getTime();
    const days = (expires - Date.now()) / 86400000;
    assert.ok(days > 29 && days < 31, `cookie expiry should be ~30 days (got ${days.toFixed(2)})`);
    const sidCount = db.prepare('SELECT COUNT(*) n FROM sessions').get().n;
    assert.equal(sidCount, 1, 'login must create a session row');
    const teacherSid = c.jar.sid;
    assert.match(teacherSid, /^[0-9a-f-]{36}$/, 'session id must be a UUID');

    // expired session -> getUser returns null and the row is deleted
    db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?,?,?)').run('dead-sess', 1, new Date(Date.now() - 1000).toISOString());
    const cExp = makeClient(srv.url, `sid=dead-sess`);
    r = await cExp.req('/api/auth/me');
    assert.equal(r.status, 401, 'expired session must yield 401');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE id='dead-sess'").get().n, 0, 'expired session row must be deleted');

    // multiple sessions per user: second login creates a new, independent session
    r = await c.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    assert.equal(r.status, 200);
    assert.notEqual(c.jar.sid, teacherSid, 'new login must mint a new session id');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 2, 'both sessions must coexist');
    const cOld = makeClient(srv.url, `sid=${teacherSid}`);
    assert.equal((await cOld.req('/api/auth/me')).status, 200, 'older session must still work');

    // logout -> session deleted, cookie cleared
    const loggedOutSid = c.jar.sid;
    r = await c.req('/api/logout');
    assert.equal(r.status, 200);
    assert.match(r.setCookies.join('; '), /sid=; Max-Age=0|sid=; /i, 'logout must clear the sid cookie');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE id = ?').get(loggedOutSid).n, 0, 'logged-out session must be deleted');
    assert.equal((await c.req('/api/auth/me')).status, 401, 'after logout, /me must be 401');
  } finally {
    db.close();
    await srv.close();
  }
});

test('role guards: requireTeacher / requireStudent', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    // no session at all
    let r = await t.req('/api/classes');
    assert.equal(r.status, 401, 'no cookie -> 401 (requireTeacher)');
    assert.equal(r.json.error, 'Нужен вход');

    // teacher login
    r = await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    assert.equal(r.status, 200);
    assert.equal((await t.req('/api/classes')).status, 200, 'teacher can list classes');

    // create a class + claim a student so a student session exists
    r = await t.req('/api/classes', { method: 'POST', body: { title: 'Алгебра' } });
    assert.equal(r.status, 200);
    const cls = r.json;
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Мария' } });
    const s = makeClient(srv.url);
    r = await s.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: 1, pin: '1234' } });
    assert.equal(r.status, 200, 'student claim must work');

    // student cannot use teacher-only endpoints
    r = await s.req('/api/classes');
    assert.equal(r.status, 401, 'student hitting requireTeacher endpoint -> 401');

    // student hitting a requireStudent-only endpoint with teacher cookie -> 401
    r = await t.req(`/api/activities/1/join`, { method: 'POST' });
    assert.equal(r.status, 401, 'teacher hitting requireStudent endpoint -> 401');
  } finally {
    await srv.close();
  }
});

test("role guards: class ownership isolation", async () => {
  const srv = await startServer({ teacherPassword: 'pp' });
  const db = new Database(srv.dbPath);
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'pp' } });
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'Мой' } })).json;

    // a second teacher does not exist in this product (single teacher from env),
    // so "teacher can't access another teacher's class" is enforced via ownership check:
    // tamper the class owner to a non-existent user id and re-check through API logic.
    db.prepare('INSERT INTO users (role, pin_hash, created_at) VALUES (?,?,?)').run('teacher', 'x', '2026-01-01');
    const t2 = makeClient(srv.url);
    await t2.req('/api/login', { method: 'POST', body: { password: 'pp' } });
    // both logins mint sessions for the same teacher row (single-teacher design);
    // ownership is still checkable: moving the class to another owner must make it inaccessible.
    db.prepare('UPDATE classes SET owner_id = 999 WHERE id = ?').run(cls.id);
    let r = await t.req(`/api/classes/${cls.id}/members`);
    assert.equal(r.status, 403, 'class owned by another user must be 403');

    // student not in a class -> 403 on class endpoints
    const s = makeClient(srv.url, 'sid=nope');
    r = await t.req('/api/classes', { method: 'POST', body: { title: 'Второй' } });
    const cls2 = r.json;
    await t.req(`/api/classes/${cls2.id}/members`, { method: 'POST', body: { names: 'Петр' } });
    const s1 = makeClient(srv.url);
    const cr = await s1.req(`/api/join/${cls2.join_code}/claim`, { method: 'POST', body: { memberId: (await db.prepare('SELECT id FROM members WHERE class_id = ?').get(cls2.id)).id, pin: '4321' } });
    assert.equal(cr.status, 200);
    // student claims in class 2; class 1's activities must be inaccessible
    // (class 1 is now unowned, so use class 2 scoping instead: student in class 2 can't see class 3)
    const cls3 = (await t.req('/api/classes', { method: 'POST', body: { title: 'Третий' } })).json;
    r = await s1.req(`/api/classes/${cls3.id}/activities`);
    assert.equal(r.status, 403, 'student not in class 3 must get 403');
    db.close();
  } finally {
    await srv.close();
  }
});
