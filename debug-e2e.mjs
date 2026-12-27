import { startServer, makeClient } from './tests/helpers/server.js';

for (let run = 0; run < 3; run++) {
  const srv = await startServer();
  const t = makeClient(srv.url);
  await t.req('/api/login', { method: 'POST', body: { password: 'test-teach-pass' } });
  const cls = (await t.req('/api/classes', { method: 'POST', body: { title: 'X' } })).json;
  await t.req(`/api/classes/${cls.id}/members`, { method: 'POST', body: { names: 'A\nB\nC' } });
  const members = (await t.req(`/api/classes/${cls.id}/members`)).json;
  const c = makeClient(srv.url);
  await c.req(`/api/join/${cls.join_code}/claim`, { method: 'POST', body: { memberId: members[0].id, pin: '1234' } });
  const picker = (await t.req(`/api/classes/${cls.id}/activities`, { method: 'POST', body: { module_type: 'picker', title: 'P' } })).json;

  const openR = await t.req(`/api/activities/${picker.id}/open`);
  console.log(`[run ${run}] open via t.req -> status ${openR.status}, body: ${openR.text.slice(0, 40)}`);
  const after = await t.req(`/api/activities/${picker.id}`);
  console.log(`[run ${run}] activity status now: ${after.json.activity.status}`);
  await srv.close();
}
