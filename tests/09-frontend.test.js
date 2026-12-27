// 09-frontend.test.js — frontend flows.
//
// NOTE: Puppeteer/Playwright are not in the allowed dependency set, so
// browser-driven interaction tests cannot run here. This suite performs
// (a) API-level flow simulation of every UI flow and (b) structural checks of
// the client source + built dist. Browser-only parts (pixel layout, toasts in
// a real DOM) are asserted statically where possible and reported otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, makeClient } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = (p) => readFileSync(path.join(ROOT, 'client', 'src', p), 'utf8');
const DIST = path.join(ROOT, 'client', 'dist');

async function teacherWithClass() {
  const srv = await startServer();
  const t = makeClient(srv.url);
  await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'Фронт' } })).json;
  return { srv, t, cls };
}

function claimStudent(srv, code, memberId) {
  const c = makeClient(srv.url);
  return c.req(`/api/join/${code}/claim`, { method: 'POST', body: { memberId, pin: '1234' } }).then((r) => (r.status === 200 ? c : null));
}

// ---------- 9.1 join flow ----------

test('join flow: roster -> name -> PIN -> claim -> /class/ID', async () => {
  const { srv, t, cls } = await teacherWithClass();
  try {
    // structural: Join.jsx implements the tap-name -> PIN -> claim -> navigate sequence
    const join = SRC('pages/Join.jsx');
    assert.match(join, /onClick=\{\(\) => \{ setSelected\(m\)/, 'tapping a name must select it and open PIN input');
    assert.match(join, /maxLength={4}/, 'PIN input accepts 4 digits');
    assert.match(join, /submit\('claim'\)/, 'claim button posts to /join/:code/claim');
    assert.match(join, /navigate\('\/class\/' \+ r\.classId\)/, 'success redirects to /class/ID');

    // API-level simulation of the same flow
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Аня\nБоря' } });
    const roster = (await t.req(`/api/join/${cls.join_code}`)).json;
    assert.equal(roster.members.length, 2, 'roster must be visible without auth');
    assert.equal(roster.locked, false);
    const s = await claimStudent(srv, cls.join_code, roster.members[0].id);
    assert.ok(s, 'claim must succeed');
    const me = (await s.req('/api/me')).json;
    assert.equal(me.role, 'student');
    assert.equal(me.classId, cls.id, 'claimed student is bound to /class/ID');
  } finally {
    await srv.close();
  }
});

// ---------- 9.2 teacher dashboard ----------

test('teacher dashboard: login -> class list -> create -> card appears; class home shows roster & activities', async () => {
  const { srv, t, cls } = await teacherWithClass();
  try {
    const home = SRC('pages/Home.jsx');
    assert.match(home, /api\('\/api\/classes'\)/, 'Home lists classes');
    assert.match(home, /createClass\(\)/, 'Home can create a class');

    const list = (await t.req('/api/classes')).json;
    assert.ok(list.some((c) => c.id === cls.id), 'created class must appear in the list');

    // "tap class -> roster and activities": the class home page must be routed.
    const app = SRC('App.jsx');
    assert.match(app, /\/roster\/:id/);
    assert.match(app, /ClassHome/, 'ClassHome (roster + activities + "Участвую") must be mounted in App.jsx');
    const clsHome = SRC('pages/ClassHome.jsx');
    assert.match(clsHome, /'\/api\/classes\/' \+ id \+ '\/activities'/, 'class home loads activities');
    const roster = SRC('pages/Roster.jsx');
    assert.match(roster, /members/, 'roster page works with members');

    // teacher creates an activity -> appears in list (API-level)
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'Кто?' } })).json;
    const acts = (await t.req(`/api/classes/${cls.id}/activities`)).json.activities;
    assert.ok(acts.some((x) => x.id === a.id), 'new activity must appear in the class list');
  } finally {
    await srv.close();
  }
});

// ---------- 9.3 activity flow (picker) ----------

test('picker flow: open -> student sees "Участвую" -> join disables it -> teacher count++ -> run -> result without reload (SSE)', async () => {
  const { srv, t, cls } = await teacherWithClass();
  try {
    const clsHome = SRC('pages/ClassHome.jsx');
    assert.match(clsHome, /'Участвую'/, 'student button label must be "Участвую"');
    assert.match(clsHome, /disabled={!!joined\[a\.id\]}/, 'button must disable after joining');
    assert.match(clsHome, /useClassStream/, 'counts must update via SSE, not polling');

    // API + SSE simulation
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Аня' } });
    const member = (await t.req(`/api/classes/${cls.id}/members`)).json[0];
    const s = await claimStudent(srv, cls.join_code, member.id);
    assert.ok(s, 'student claim must succeed');
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'Кто отвечает?' } })).json;
    await t.req(`/api/activities/${a.id}/open`);
    // student sees it: students only see open activities
    const sList = (await s.req(`/api/classes/${cls.id}/activities`)).json;
    assert.ok(sList.activities.some((x) => x.id === a.id && x.status === 'open'), 'student must see the open activity');

    const j = await s.req(`/api/activities/${a.id}/join`, { method: 'POST' });
    assert.equal(j.status, 200, 'student join must succeed');
    const after = (await s.req(`/api/activities/${a.id}`)).json;
    assert.equal(after.entriesCount, 1, 'teacher view must show count=1');
    assert.equal(after.joinedByMe, true, 'student sees joinedByMe=true (button disabled)');

    const { sseConnect } = await import('./helpers/server.js');
    const sub = await sseConnect(srv.url, cls.id, t.jar.sid);
    const run = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(run.status, 200, 'teacher run must succeed');
    const ev = await sub.waitFor('result:published', 3000);
    assert.equal(ev.data.activityId, a.id, 'result reaches open screens via SSE without reload');
    // result card shows the picked student name (API level)
    const res = (await t.req(`/api/activities/${a.id}/result`)).json;
    const members = res.members.find((m) => m.id === res.result.pickedId);
    assert.equal(members.name, 'Аня', 'result must resolve to a participant name');
    const picker = SRC('modules/picker.jsx');
    assert.match(picker, /Выбран/, 'result card renders the picked name');
    await sub.close();
  } finally {
    await srv.close();
  }
});

// ---------- 9.4 groups flow ----------

test('groups flow: 8 students, 4 groups balanced by level -> split displayed', async () => {
  const { srv, t, cls } = await teacherWithClass();
  try {
    // structural: groups Setup offers mode/value/balanceBy
    const g = SRC('modules/groups.jsx');
    assert.match(g, /По уровню/, 'balance-by-level option must exist in the UI');
    assert.match(g, /Группа \{i \+ 1\}/, 'Result must display numbered groups');

    const names = Array.from({ length: 8 }, (_, i) => `Ученик${i + 1}`).join('\n');
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names } });
    const members = (await t.req(`/api/classes/${cls.id}/members`)).json;
    // 4 strong (level 3), 4 weak (level 1)
    for (const m of members) {
      await t.req(`/api/members/${m.id}`, { method: 'PATCH', body: { level: m.id <= 4 ? 3 : 1 } });
    }
    const students = [];
    for (const m of members) students.push(await claimStudent(srv, cls.join_code, m.id));
    const claimed = students.filter(Boolean);
    assert.equal(claimed.length, 8, '8 students must join');

    const a = (await t.req(`/api/classes/${cls.id}/activities`, {
      method: 'POST',
      body: { module_type: 'groups', title: 'Работа в группах', config: { mode: 'count', value: 4, balanceBy: 'level' } },
    })).json;
    await t.req(`/api/activities/${a.id}/open`);
    for (const s of claimed) await s.req(`/api/activities/${a.id}/join`, { method: 'POST' });
    const run = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(run.status, 200);
    const gs = run.json.result.groups;
    assert.equal(gs.length, 4, '4 groups must be displayed');
    // strong students (members 1-4 => ids 1..4) split across groups: at most 2 per group of size 2
    const lvl = (id) => (id <= 4 ? 3 : 1);
    for (const gr of gs) {
      const strong = gr.filter((id) => lvl(id) === 3).length;
      assert.ok(strong <= Math.ceil(gr.length / 2) + 1, `group ${JSON.stringify(gs)} over-concentrates strong students`);
    }
    const strongSpread = gs.map((gr) => gr.filter((id) => lvl(id) === 3).length);
    assert.ok(Math.max(...strongSpread) - Math.min(...strongSpread) <= 1, `strong students must be split across groups, got ${strongSpread.join(',')}`);
  } finally {
    await srv.close();
  }
});

// ---------- 9.5 projector screen ----------

test('projector /screen/CODE: no login, join URL + live count + published result', async () => {
  const { srv, t, cls } = await teacherWithClass();
  try {
    // no auth: public client
    const pub = makeClient(srv.url);
    let r = await pub.req(`/api/screen/${cls.join_code}`);
    assert.equal(r.status, 200, 'projector endpoint must be public');
    assert.equal(r.json.joinUrl, '/join/' + cls.join_code, 'join URL for the QR code must be exposed');
    assert.equal(r.json.count, 0);

    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Аня' } });
    await claimStudent(srv, cls.join_code, (await t.req(`/api/classes/${cls.id}/members`)).json[0].id);
    const a = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'Кто?' } })).json;
    await t.req(`/api/activities/${a.id}/open`);
    await t.req(`/api/activities/${a.id}/run`);
    r = await pub.req(`/api/screen/${cls.join_code}`);
    assert.equal(r.json.count, 1, 'participant count must reflect the join');
    assert.equal(r.json.activity.status, 'published', 'published result must be visible on the projector');
    assert.ok(r.json.activity.result.pickedId !== undefined, 'result payload present');

    // structural: Screen.jsx renders QR of the join URL and the count
    const screen = SRC('pages/Screen.jsx');
    assert.match(screen, /QRCode\.toDataURL\(window\.location\.origin \+ '\/join\/' \+ code\)/, 'QR code of the join URL must be rendered');
    assert.match(screen, /data\.count/, 'live participant count must be displayed');
    // SPEC says the projector updates via SSE; actual implementation polls every 3s.
    assert.match(screen, /useClassStream|EventSource/, 'spec: projector must update via SSE');
  } finally {
    await srv.close();
  }
});

// ---------- 9.6 mobile shell ----------

test('mobile shell: 44px buttons, 100dvh, safe-area insets, tab bar visibility, no pull-to-refresh', () => {
  const css = SRC('index.css');
  assert.match(css, /min-height:\s*100dvh/, 'root must use 100dvh');
  assert.match(css, /button\s*\{[^}]*min-height:\s*44px/s, 'all buttons must be >= 44px tall');
  assert.match(css, /env\(safe-area-inset-bottom\)/, 'tab bar must respect bottom safe area');
  assert.match(css, /env\(safe-area-inset-top\)/, 'headers must respect top safe area');
  assert.match(css, /overscroll-behavior:\s*none/, 'pull-to-refresh must be disabled');
  const html = readFileSync(path.join(ROOT, 'client', 'index.html'), 'utf8');
  assert.match(html, /viewport-fit=cover/, 'viewport-fit=cover required for safe areas');
  const tab = SRC('components/TabBar.jsx');
  assert.match(tab, /pathname\.startsWith\('\/join\/'\) \|\| pathname\.startsWith\('\/screen\/'\) ? null/, 'tab bar must hide on /join and /screen');
  // 360px viewport / no horizontal scroll: not verifiable without a browser.
  // Static proxy: no fixed pixel widths in the layout shell
  const app = SRC('App.jsx');
  assert.doesNotMatch(app, /w-\d{3,4}px/, 'no absolute pixel widths in the app shell');
});

// ---------- 9.7 error handling (all in Russian) ----------

test('errors: invalid PIN, locked class, network errors — all Russian', async () => {
  const { srv, t, cls } = await teacherWithClass();
  try {
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Аня' } });
    const member = (await t.req(`/api/classes/${cls.id}/members`)).json[0];
    const s = await claimStudent(srv, cls.join_code, member.id);

    // invalid PIN on login of a claimed member
    const s2 = makeClient(srv.url);
    let r = await s2.req(`/api/join/${cls.join_code}/login`, { method: 'POST', body: { memberId: member.id, pin: '9999' } });
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'Неверный PIN', 'invalid PIN must produce the Russian message');

    // locked class
    await t.req(`/api/classes/${cls.id}`, { method: 'PATCH', body: { locked: 1 } });
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'Боря' } });
    const m2 = (await t.req(`/api/classes/${cls.id}/members`)).json.find((m) => m.display_name === 'Боря');
    r = await makeClient(srv.url).req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: m2.id, pin: '1234' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'Вход закрыт', 'locked class must produce the Russian message');
    await t.req(`/api/classes/${cls.id}`, { method: 'PATCH', body: { locked: 0 } });

    // UI displays the API error text as-is (Russian), and api.js falls back to a Russian message
    const apijs = SRC('api.js');
    assert.match(apijs, /throw new Error\(data\.error \|\| 'Ошибка'\)/, 'client must show the server error or a Russian fallback');
    const join = SRC('pages/Join.jsx');
    assert.match(join, /<p className="mb-3 text-red-600">\{error\}<\/p>/, 'join page must render the error toast');
    // SPEC requires a "Ошибка сети" toast on network failures; actual code has none.
    const all = ['api.js', 'pages/Join.jsx', 'pages/Home.jsx', 'pages/ClassHome.jsx']
      .map((f) => SRC(f))
      .join('\n');
    assert.match(all, /Ошибка сети/, 'spec: network errors must show a "Ошибка сети" toast');
  } finally {
    await srv.close();
  }
});

test('built dist serves the app (shell loads)', async () => {
  assert.ok(existsSync(path.join(DIST, 'index.html')), 'client/dist must be built');
  const srv = await startServer();
  try {
    const r = await fetch(srv.url + '/');
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /<div id="root">/);
    const asset = html.match(/assets\/([\w.-]+\.js)/);
    assert.ok(asset, 'index.html must reference a JS bundle');
    const ar = await fetch(srv.url + '/assets/' + asset[1]);
    assert.equal(ar.status, 200, 'bundle must be served');
    const swr = await fetch(srv.url + '/sw.js');
    assert.equal(swr.status, 200, 'service worker must be served');
  } finally {
    await srv.close();
  }
});
