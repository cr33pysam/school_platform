import { Router } from 'express';
import { randomInt } from 'node:crypto';
import db from '../db.js';
import { getUser, requireTeacher, requireStudent } from '../auth.js';
import { send } from '../sse.js';
import { MODULES } from '../modules/index.js';

const router = Router();

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomSeed() {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_CHARS[randomInt(0, CODE_CHARS.length)];
  return s;
}

// Load participants: manual list from config, else members who joined through entries
function getParticipants(activity) {
  const config = JSON.parse(activity.config_json || '{}');
  let rows;
  if (Array.isArray(config.manualParticipants) && config.manualParticipants.length) {
    const ids = config.manualParticipants.map(Number).filter((n) => !Number.isNaN(n));
    if (!ids.length) {
      rows = [];
    } else {
      const ph = ids.map(() => '?').join(',');
      rows = db
        .prepare(`SELECT id, display_name, level FROM members WHERE class_id = ? AND active = 1 AND id IN (${ph})`)
        .all(activity.class_id, ...ids);
    }
  } else {
    rows = db
      .prepare(
        `SELECT m.id, m.display_name, m.level
         FROM members m JOIN entries e ON e.user_id = m.user_id
         WHERE e.activity_id = ? AND m.class_id = ? AND m.active = 1`,
      )
      .all(activity.id, activity.class_id);
  }
  return rows.map((m) => ({ id: m.id, name: m.display_name, level: m.level }));
}

function ownClass(id, userId) {
  return db.prepare('SELECT * FROM classes WHERE id = ? AND owner_id = ?').get(id, userId);
}

function classAccess(classId, user) {
  if (user.role === 'teacher') return ownClass(classId, user.id);
  if (user.role !== 'student') return null;
  return db
    .prepare(
      'SELECT c.* FROM classes c JOIN members m ON m.class_id = c.id WHERE c.id = ? AND m.user_id = ? AND m.active = 1',
    )
    .get(classId, user.id);
}

// Access helper: load activity + class, check teacher owner or student member
function loadAccess(activityId, user) {
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!activity) return { code: 404, error: 'Активность не найдена' };
  const cls = classAccess(activity.class_id, user);
  if (!cls) return { code: 403, error: 'Нет доступа' };
  let myMemberId = null;
  let joinedByMe = false;
  if (user.role === 'student') {
    myMemberId = db
      .prepare('SELECT id FROM members WHERE class_id = ? AND user_id = ? AND active = 1')
      .get(cls.id, user.id).id;
    joinedByMe = !!db.prepare('SELECT 1 FROM entries WHERE activity_id = ? AND user_id = ?').get(activity.id, user.id);
  }
  const entriesCount = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE activity_id = ?').get(activity.id).n;
  return { activity, cls, myMemberId, joinedByMe, entriesCount };
}

router.post('/classes/:id/activities', requireTeacher, (req, res) => {
  const cls = ownClass(Number(req.params.id), req.user.id);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const module_type = String((req.body && req.body.module_type) || '').trim();
  const title = String((req.body && req.body.title) || '').trim();
  if (!module_type) return res.status(400).json({ error: 'Укажи модуль' });
  if (!title) return res.status(400).json({ error: 'Укажи название' });
  const config = req.body && req.body.config;
  const r = db
    .prepare(
      "INSERT INTO activities (class_id, module_type, module_version, title, status, config_json, created_at) VALUES (?, ?, 1, ?, 'draft', ?, ?)",
    )
    .run(cls.id, module_type, title, JSON.stringify(config || {}), new Date().toISOString());
  const row = db.prepare('SELECT * FROM activities WHERE id = ?').get(r.lastInsertRowid);
  send(cls.id, 'activity:created', { id: row.id });
  res.json(row);
});

router.get('/classes/:id/activities', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  const cls = classAccess(Number(req.params.id), user);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const activities = db
    .prepare(
      'SELECT a.*, (SELECT COUNT(*) FROM entries e WHERE e.activity_id = a.id) AS entriesCount FROM activities a WHERE a.class_id = ? ORDER BY a.id DESC',
    )
    .all(cls.id);
  res.json({ class: { id: cls.id, title: cls.title, join_code: cls.join_code }, activities });
});

router.get('/activities/:id', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  const r = loadAccess(Number(req.params.id), user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  res.json({ activity: r.activity, entriesCount: r.entriesCount, myMemberId: r.myMemberId, joinedByMe: r.joinedByMe });
});

router.all('/activities/:id/open', requireTeacher, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  if (r.activity.status === 'archived' || r.activity.status === 'published')
    return res.status(400).json({ error: 'Активность в архиве' });
  db.prepare("UPDATE activities SET status = 'open' WHERE id = ?").run(r.activity.id);
  send(r.cls.id, 'activity:updated', { id: r.activity.id });
  res.json({ ok: true });
});

router.post('/activities/:id/attendance', requireTeacher, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  if (r.activity.status !== 'draft' && r.activity.status !== 'open')
    return res.status(400).json({ error: 'Набор не открыт' });
  const rawIds = (req.body && req.body.memberIds) || [];
  if (!Array.isArray(rawIds) || !rawIds.every((x) => typeof x === 'number' && Number.isFinite(x)))
    return res.status(400).json({ error: 'Укажи список присутствующих' });
  const memberIds = rawIds.map(Number).filter((n) => !Number.isNaN(n));
  const valid = new Set(
    db.prepare('SELECT id FROM members WHERE class_id = ? AND active = 1').all(r.cls.id).map((m) => m.id),
  );
  const config = JSON.parse(r.activity.config_json || '{}');
  const manual = [...new Set(memberIds)].filter((id) => valid.has(id));
  config.manualParticipants = manual;
  db.prepare('UPDATE activities SET config_json = ? WHERE id = ?').run(JSON.stringify(config), r.activity.id);
  const count = manual.length;
  send(r.cls.id, 'entries:count', { activityId: r.activity.id, count });
  res.json({ ok: true, count });
});

router.post('/activities/:id/join', requireStudent, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  if (r.activity.status !== 'open') return res.status(400).json({ error: 'Набор не открыт' });
  db.prepare('INSERT OR IGNORE INTO entries (activity_id, user_id, joined_at) VALUES (?, ?, ?)').run(
    r.activity.id,
    req.user.id,
    new Date().toISOString(),
  );
  const count = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE activity_id = ?').get(r.activity.id).n;
  send(r.cls.id, 'entries:count', { activityId: r.activity.id, count });
  res.json({ ok: true });
});

router.all('/activities/:id/run', requireTeacher, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  const mod = MODULES[r.activity.module_type];
  if (!mod) return res.status(400).json({ error: 'Модуль не найден' });
  if (r.activity.status !== 'open' && r.activity.status !== 'published')
    return res.status(400).json({ error: 'Активность нельзя запустить: Набор не открыт' });
  const participants = getParticipants(r.activity);
  if (!participants.length) return res.status(400).json({ error: 'Нет участников' });
  const seed = randomSeed();
  const config = JSON.parse(r.activity.config_json || '{}');
  let result;
  try {
    result = mod.run({ participants, config, seed });
  } catch (e) {
    return res.status(400).json({ error: String(e.message || e) });
  }
  db.prepare(
    "UPDATE activities SET result_json = ?, seed = ?, module_version = ?, status = 'published', published_at = ? WHERE id = ?",
  ).run(JSON.stringify(result || {}), seed, mod.version, new Date().toISOString(), r.activity.id);
  db.prepare(
    'INSERT INTO activity_result_history (activity_id, result_json, seed, module_version, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(r.activity.id, JSON.stringify(result || {}), seed, mod.version, new Date().toISOString());
  send(r.cls.id, 'result:published', { activityId: r.activity.id, result });
  res.json({ result, seed });
});

router.all('/activities/:id/archive', requireTeacher, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  db.prepare("UPDATE activities SET status = 'archived' WHERE id = ?").run(r.activity.id);
  send(r.cls.id, 'activity:updated', { id: r.activity.id });
  res.json({ ok: true });
});

router.get('/activities/:id/result', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  const r = loadAccess(Number(req.params.id), user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  const members = getParticipants(r.activity).map((p) => ({ id: p.id, name: p.name }));
  res.json({ result: JSON.parse(r.activity.result_json || 'null'), seed: r.activity.seed, members });
});

// Public read-only projector route: no auth
router.get('/screen/:code', (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE join_code = ?').get(req.params.code);
  if (!cls) return res.status(404).json({ error: 'Класс не найден' });
  const row = db
    .prepare("SELECT * FROM activities WHERE class_id = ? AND status != 'archived' ORDER BY id DESC LIMIT 1")
    .get(cls.id);
  let activity = null;
  if (row) {
    const members = getParticipants(row).map((p) => ({ id: p.id, name: p.name }));
    activity = {
      id: row.id,
      title: row.title,
      status: row.status,
      module_type: row.module_type,
      result: JSON.parse(row.result_json || 'null'),
      members,
    };
  }
  const participants = activity ? activity.members.map((m) => m.name) : [];
  res.json({
    title: cls.title,
    joinUrl: '/join/' + cls.join_code,
    activity,
    participants,
    count: participants.length,
  });
});

export default router;
