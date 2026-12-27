// 13-e2e.test.js — end-to-end lesson flows over the real HTTP API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, makeClient } from './helpers/server.js';

async function teacher() {
  const srv = await startServer();
  const t = makeClient(srv.url);
  await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  return { srv, t };
}

function claim(srv, code, memberId, pin = '1234') {
  const c = makeClient(srv.url);
  return c.req(`/api/join/${code}/claim`, { method: 'POST', body: { memberId, pin } }).then((r) => (r.status === 200 ? c : null));
}

// ---------- 13.1 full lesson flow ----------

test('full lesson: 25 names, 20 claims, lock, picker, groups, archive, history', async () => {
  const { srv, t } = await teacher();
  try {
    // 1-2. class "Математика 7Б"
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'Математика 7Б' } })).json;
    // 3. 25 student names
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: Array.from({ length: 25 }, (_, i) => `Ученик ${i + 1}`).join('\n') } });
    assert.equal((await t.req(`/api/classes/${cls.id}/members`)).json.length, 25);
    // 4. QR: the projector endpoint exposes the join URL (the client renders it as a QR)
    const screen = (await makeClient(srv.url).req(`/api/screen/${cls.join_code}`)).json;
    assert.equal(screen.joinUrl, '/join/' + cls.join_code);
    // 5. 20 students claim names and set PINs
    const members = (await t.req(`/api/classes/${cls.id}/members`)).json;
    const students = [];
    for (let i = 0; i < 20; i++) students.push(await claim(srv, cls.join_code, members[i].id));
    assert.equal(students.filter(Boolean).length, 20, '20 claims must succeed');
    assert.equal((await t.req(`/api/join/${cls.join_code}`)).json.members.filter((m) => m.taken).length, 20, 'roster must show 20 taken');
    // 6. lock claiming
    await t.req(`/api/classes/${cls.id}`, { method: 'PATCH', body: { locked: 1 } });
    const lockProbe = await claim(srv, cls.join_code, members[20].id);
    assert.equal(lockProbe, null, 'new claims must be blocked after lock ("Вход закрыт")');
    await t.req(`/api/classes/${cls.id}`, { method: 'PATCH', body: { locked: 0 } });

    // 7-10. picker "Кто отвечает?"
    const picker = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'Кто отвечает?' } })).json;
    await t.req(`/api/activities/${picker.id}/open`);
    for (const s of students) assert.equal((await s.req(`/api/activities/${picker.id}/join`, { method: 'POST' })).status, 200);
    assert.equal((await t.req(`/api/activities/${picker.id}`)).json.entriesCount, 20, 'teacher sees 20 participants');
    const run = await t.req(`/api/activities/${picker.id}/run`);
    assert.equal(run.status, 200);
    const picked = run.json.result.pickedId;
    const names = (await t.req(`/api/classes/${cls.id}/members`)).json;
    assert.ok(names.find((m) => m.id === picked), 'pickedId must map to a real roster member');

    // 11-14. groups "Работа в парах" (2 groups), balanced by level
    for (const m of members) {
      await t.req(`/api/members/${m.id}`, { method: 'PATCH', body: { level: m.id % 2 ? 1 : 3 } });
    }
    const gr = (
      await t.req(`/api/classes/${cls.id}/activities`, {
        method: 'POST',
        body: { module_type: 'groups', title: 'Работа в парах', config: { mode: 'count', value: 2, balanceBy: 'level' } },
      })
    ).json;
    await t.req(`/api/activities/${gr.id}/open`);
    for (const s of students) await s.req(`/api/activities/${gr.id}/join`, { method: 'POST' });
    const grRun = await t.req(`/api/activities/${gr.id}/run`);
    assert.equal(grRun.status, 200);
    const groups = grRun.json.result.groups;
    assert.equal(groups.length, 2, 'two groups must be displayed');
    assert.equal(groups.flat().length, 20, 'all 20 participants placed exactly once');
    // level balance: 20 students => 10 level-1, 10 level-3; each group of 10 gets ~5/5
    const lvl = (id) => (id % 2 ? 1 : 3);
    for (const g of groups) {
      const strong = g.filter((x) => lvl(x) === 3).length;
      assert.ok(Math.abs(strong - 5) <= 1, `group level balance off: ${strong} strong of ${g.length} (groups ${JSON.stringify(groups)})`);
    }
    // 15-16. archive -> visible in /history
    await t.req(`/api/activities/${gr.id}/archive`);
    await t.req(`/api/activities/${picker.id}/archive`);
    // /history (teacher) = published+archived activities across all classes
    const classes = (await t.req('/api/classes')).json;
    const history = [];
    for (const c of classes) {
      const d = (await t.req(`/api/classes/${c.id}/activities`)).json;
      history.push(...d.activities.filter((a) => a.status === 'published' || a.status === 'archived'));
    }
    assert.ok(history.some((a) => a.id === picker.id && a.class_id === cls.id), 'picker must appear in history');
    assert.ok(history.some((a) => a.id === gr.id && a.status === 'archived'), 'archived groups must appear in history');

    // student history: only this class's activities
    const studentHist = (await students[0].req(`/api/classes/${cls.id}/activities`)).json.activities.filter(
      (a) => a.status === 'published' || a.status === 'archived',
    );
    assert.equal(studentHist.length, 2, 'student history shows the 2 finished activities');
  } finally {
    await srv.close();
  }
});

// ---------- 13.2 multi-class teacher ----------

test('multi-class: 3 classes each with an activity; history has class names; students are scoped to their class', async () => {
  const { srv, t } = await teacher();
  try {
    const c1 = (await t.req('/api/classes', { method: 'POST', body: { title: 'А' } })).json;
    const c2 = (await t.req('/api/classes', { method: 'POST', body: { title: 'Б' } })).json;
    const c3 = (await t.req('/api/classes', { method: 'POST', body: { title: 'В' } })).json;
    for (const c of [c1, c2, c3]) {
      await t.req(`/api/classes/${c.id}/members`, { method: 'POST', body: { names: 'С1\nС2' } });
      const a = (await t.req(`/api/classes/${c.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'тест' } })).json;
      await t.req(`/api/activities/${a.id}/open`);
      // one claimed student per class so the run succeeds
      const m = (await t.req(`/api/classes/${c.id}/members`)).json[0];
      const s = await claim(srv, c.join_code, m.id);
      assert.ok(s, 'student claim must succeed');
      await s.req(`/api/activities/${a.id}/join`, { method: 'POST' });
      const r = await t.req(`/api/activities/${a.id}/run`);
      assert.equal(r.status, 200, `run in class ${c.title} must publish`);
    }

    // /history lists all three with their class titles
    const list = (await t.req('/api/classes')).json;
    const rows = [];
    for (const c of list) {
      const d = (await t.req(`/api/classes/${c.id}/activities`)).json;
      rows.push(...d.activities.map((a) => ({ ...a, classTitle: c.title })));
    }
    assert.equal(rows.filter((r) => r.status === 'published').length, 3, 'all three classes have a published activity');
    // a new student of class 1 must not see activities of class 2
    const mNew = (await t.req(`/api/classes/${c1.id}/members`)).json[1];
    const s1 = await claim(srv, c1.join_code, mNew.id);
    assert.ok(s1, 'student claim in class 1');
    assert.equal((await s1.req(`/api/classes/${c2.id}/activities`)).status, 403, 'class 1 student must get 403 on class 2');
    assert.equal((await s1.req(`/api/classes/${c1.id}/activities`)).status, 200, 'class 1 student sees class 1');
  } finally {
    await srv.close();
  }
});

// ---------- 13.3 zero-device mode ----------

test('zero-device: teacher marks 15 present via attendance and runs groups from manualParticipants', async () => {
  const { srv, t } = await teacher();
  try {
    const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'Без устройств' } })).json;
    await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: Array.from({ length: 15 }, (_, i) => 'З' + i).join('\n') } });
    const members = (await t.req(`/api/classes/${cls.id}/members`)).json;
    for (const m of members) await t.req(`/api/members/${m.id}`, { method: 'PATCH', body: { level: 1 + (m.id % 3) } });
    // no student sessions at all: zero devices
    const a = (
      await t.req(`/api/classes/${cls.id}/activities`, {
        method: 'POST',
        body: { module_type: 'groups', title: 'Группы без устройств', config: { mode: 'count', value: 5, balanceBy: 'level' } },
      })
    ).json;
    await t.req(`/api/activities/${a.id}/open`);
    const att = await t.req(`/api/activities/${a.id}/attendance`, { method: 'POST', body: { memberIds: members.map((m) => m.id) } });
    assert.equal(att.status, 200);
    assert.equal(att.json.count, 15, 'teacher marked 15 present');
    const run = await t.req(`/api/activities/${a.id}/run`);
    assert.equal(run.status, 200, 'run must work with manual participants only');
    const gs = run.json.result.groups;
    assert.equal(gs.length, 5, '5 groups formed');
    assert.equal(gs.flat().length, 15, 'groups formed from the 15 present students');
    assert.deepEqual(new Set(gs.flat()), new Set(members.map((m) => m.id)), 'exactly the marked students are grouped');
  } finally {
    await srv.close();
  }
});
