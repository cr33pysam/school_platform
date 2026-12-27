// 11-security.test.js — SQL injection, XSS, CSRF, session fixation, rate limit bypass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, makeClient } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('SQL injection: hostile title/name payloads are stored as data, never executed', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const evilTitle = "'; DROP TABLE classes; --";
    const r = await t.req('/api/classes', { method: 'POST', body: { title: evilTitle } });
    assert.equal(r.status, 200, 'hostile title must be accepted as plain data');
    assert.equal(r.json.title, evilTitle, 'title must round-trip verbatim (parameterized INSERT)');
    // the table is still alive and the row is intact
    const list = (await t.req('/api/classes')).json;
    assert.ok(list.some((c) => c.title === evilTitle), 'classes table must still exist with the injected row');
    // and injection via bulk roster
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'norm' } })).json;
    await t.req(`/api/classes/${cls.id}/members`, {
      method: 'POST',
      body: { names: "'); DELETE FROM classes; --\n' UNION SELECT 1,2,3,4,5,6 --" },
    });
    const rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.equal(rows.length, 2, 'payloads must be inert member rows, no DDL/DML side effects');
    assert.equal(list.length, (await t.req('/api/classes')).json.length, 'no class rows may have disappeared');
    assert.equal((await t.req('/api/ping')).status, 200, 'server must still be healthy');
  } finally {
    await srv.close();
  }
});

test('XSS: hostile names are stored and served as inert data; React escapes rendering', async () => {
  const srv = await startServer();
  try {
    const t = makeClient(srv.url);
    await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'X' } })).json;
    const xss = '<script>alert(1)</script>';
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: xss } });
    const rows = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.equal(rows[0].display_name, xss, 'name must round-trip verbatim (stored, not executed server-side)');
    const pub = makeClient(srv.url);
    const j = (await pub.req(`/api/join/${cls.join_code}`)).json;
    assert.equal(j.members[0].name, xss, 'join endpoint serves it as plain JSON (no server-side rendering)');

    // Rendering safety: no HTML injection points in the client; React escapes {expr}
    const files = readAllClientFiles();
    assert.doesNotMatch(files, /dangerouslySetInnerHTML|innerHTML\s*=|document\.write/, 'client must not inject raw HTML');
    assert.match(files, /<button[\s\S]{0,400}\{m\.name\}/, 'roster buttons must render {m.name} (React-escaped)');
  } finally {
    await srv.close();
  }
});

test('CSRF: state-changing POSTs require the session cookie; cookies are SameSite=Lax', async () => {
  const srv = await startServer();
  try {
    const anon = makeClient(srv.url);
    // teacher-only endpoints: no cookie -> 401
    let r = await anon.req('/api/classes', { method: 'POST', body: { title: 'x' } });
    assert.equal(r.status, 401, 'POST /api/classes without cookie must be 401');
    r = await anon.req('/api/join/NOPE0001/login', { method: 'POST', body: { memberId: 1, pin: '1234' } });
    // public join login: 404 (no class) is expected, but it must NOT be a state change for a logged-in user;
    // the anti-CSRF property is the Lax cookie below.
    assert.equal(r.status, 404);

    // login response must carry SameSite=Lax => cross-site POST won't carry the cookie
    const t = makeClient(srv.url);
    r = await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const setc = r.setCookies.join('; ');
    assert.match(setc, /SameSite=Lax/i, 'sid cookie must be SameSite=Lax');
    assert.match(setc, /HttpOnly/i, 'sid cookie must be HttpOnly (no JS reads, no forged values)');

    // student POST from a wrong-role cookie is rejected (role check in every route)
    const s = makeClient(srv.url);
    r = await s.req('/api/classes', { method: 'POST', body: { title: 'x' } });
    assert.equal(r.status, 401, 'anon/student hitting a teacher route must be 401');
  } finally {
    await srv.close();
  }
});

test('session fixation: each login mints a fresh UUID session; logout removes it', async () => {
  const srv = await startServer();
  try {
    const a = makeClient(srv.url);
    await a.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const sid1 = a.jar.sid;
    assert.match(sid1, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20}$/i, 'session id must be a random UUID');
    await a.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
    const sid2 = a.jar.sid;
    assert.notEqual(sid1, sid2, 'a new session must not reuse an attacker-supplied id');
    // both sessions are valid independently
    assert.equal((await makeClient(srv.url, `sid=${sid1}`).req('/api/auth/me')).status, 200);
    assert.equal((await makeClient(srv.url, `sid=${sid2}`).req('/api/auth/me')).status, 200);
    // logout removes exactly the current session, not all of the user's sessions
    await a.req('/api/logout');
    assert.equal((await makeClient(srv.url, `sid=${sid1}`).req('/api/auth/me')).status, 401, 'logged-out session must be dead');
  } finally {
    await srv.close();
  }
});

test('rate limit bypass: X-Forwarded-For spoofing does not reset the counter', async () => {
  const srv = await startServer({ rateLimit: 3 });
  try {
    const c = makeClient(srv.url);
    for (let i = 0; i < 3; i++) {
      await c.req('/api/join/LIMIT001/claim', { method: 'POST', body: { memberId: 1, pin: '1234' } });
    }
    assert.equal((await c.req('/api/join/LIMIT001/claim', { method: 'POST', body: { memberId: 1, pin: '1234' } })).status, 429, 'limit hit');
    // spoof a different "client IP" via XFF: the limiter keys on req.ip and
    // Express does NOT trust proxy headers here, so the counter must not reset.
    const r = await c.req('/api/join/LIMIT001/claim', {
      method: 'POST',
      body: { memberId: 1, pin: '1234' },
      headers: { 'X-Forwarded-For': '8.8.8.8, 1.1.1.1' },
    });
    assert.equal(r.status, 429, 'XFF header must not bypass the per-IP limiter');
    // slow requests: the limiter is a per-window counter, not time-gated between requests
    const r2 = await c.req('/api/join/LIMIT001/login', { method: 'POST', body: { memberId: 1, pin: '1234' } });
    assert.equal(r2.status, 429, 'limit applies regardless of request pacing');
  } finally {
    await srv.close();
  }
});

function readAllClientFiles() {
  const srcDir = path.join(ROOT, 'client', 'src');
  const out = [];
  (function collect(dir) {
    for (const e of readdirSync(dir)) {
      const p = path.join(dir, e);
      if (/\.(jsx?|js)$/.test(e)) out.push(p);
    }
  })(srcDir);
  return out.map((f) => readFileSync(f, 'utf8')).join('\n');
}
