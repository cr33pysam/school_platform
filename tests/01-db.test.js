// 01-db.test.js — schema integrity, data lifecycle, PRNG determinism.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import picker from '../server/modules/picker.js';
import groups from '../server/modules/groups.js';
import { hashSeed, mulberry32 } from '../server/modules/random.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = readFileSync(path.join(ROOT, 'server', 'schema.sql'), 'utf8');

function freshDb() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ck-db-'));
  const db = new Database(path.join(dir, 't.db'));
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  return { db, dir };
}

function tableCols(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name);
}

test('schema integrity: all tables exist with expected columns', () => {
  const { db, dir } = freshDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  for (const t of ['users', 'classes', 'members', 'activities', 'entries', 'sessions']) {
    assert.ok(tables.includes(t), `table ${t} missing (got: ${tables.join(',')})`);
  }
  const uCols = tableCols(db, 'users');
  for (const c of ['id', 'role', 'pin_hash', 'created_at']) assert.ok(uCols.includes(c), `users.${c} missing`);
  const cCols = tableCols(db, 'classes');
  for (const c of ['id', 'owner_id', 'title', 'join_code', 'locked']) assert.ok(cCols.includes(c), `classes.${c} missing`);
  const mCols = tableCols(db, 'members');
  for (const c of ['id', 'class_id', 'display_name', 'user_id', 'level', 'active']) assert.ok(mCols.includes(c), `members.${c} missing`);
  const aCols = tableCols(db, 'activities');
  for (const c of ['id', 'class_id', 'module_type', 'module_version', 'title', 'status', 'config_json', 'seed', 'result_json', 'created_at', 'published_at']) {
    assert.ok(aCols.includes(c), `activities.${c} missing`);
  }
  const eCols = tableCols(db, 'entries');
  for (const c of ['activity_id', 'user_id', 'joined_at', 'payload_json']) assert.ok(eCols.includes(c), `entries.${c} missing`);
  const sCols = tableCols(db, 'sessions');
  for (const c of ['id', 'user_id', 'expires_at']) assert.ok(sCols.includes(c), `sessions.${c} missing`);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('unique constraints: join_code unique, entries_uniq enforced', () => {
  const { db, dir } = freshDb();
  db.prepare("INSERT INTO users (role, created_at) VALUES ('teacher','2026-01-01')").run();
  db.prepare("INSERT INTO classes (owner_id, title, join_code) VALUES (1,'A','ABC12345')").run();
  assert.throws(() => db.prepare("INSERT INTO classes (owner_id, title, join_code) VALUES (1,'B','ABC12345')").run(), /UNIQUE/);
  db.prepare("INSERT INTO activities (class_id, module_type, title, status, created_at) VALUES (1,'picker','x','draft','2026-01-01')").run();
  db.prepare("INSERT INTO entries (activity_id, user_id, joined_at) VALUES (1, 99, '2026-01-01')").run();
  assert.throws(() => db.prepare("INSERT INTO entries (activity_id, user_id, joined_at) VALUES (1, 99, '2026-01-02')").run(), /UNIQUE/);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('foreign key relationships: app-level cascade (no declared FKs in schema)', () => {
  const { db, dir } = freshDb();
  // Document actual design: no REFERENCES clauses; cascade is enforced in routes/classes.js
  const fk = db.prepare("SELECT name FROM sqlite_master WHERE sql LIKE '%REFERENCES%'").all();
  assert.equal(fk.length, 0, 'expected no REFERENCES clauses in schema (actual design)');
  // seed data
  db.prepare("INSERT INTO users (role, created_at) VALUES ('teacher','2026-01-01')").run();
  db.prepare("INSERT INTO classes (owner_id, title, join_code) VALUES (1,'C','ZZZ99999')").run();
  db.prepare("INSERT INTO members (class_id, display_name) VALUES (1,'p')").run();
  db.prepare("INSERT INTO activities (class_id, module_type, title, status, created_at) VALUES (1,'picker','x','draft','2026-01-01')").run();
  db.prepare("INSERT INTO entries (activity_id, user_id, joined_at) VALUES (1, 7, '2026-01-01')").run();
  // app-level cascade (same order as server/routes/classes.js DELETE /classes/:id)
  const ids = db.prepare('SELECT id FROM activities WHERE class_id = ?').all(1).map((a) => a.id);
  db.prepare(`DELETE FROM entries WHERE activity_id IN (${ids.map(() => '?').join(',')})`).run(...ids);
  db.prepare('DELETE FROM activities WHERE class_id = ?').run(1);
  db.prepare('DELETE FROM members WHERE class_id = ?').run(1);
  db.prepare('DELETE FROM classes WHERE id = ?').run(1);
  for (const t of ['members', 'activities', 'entries', 'classes']) {
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t + ' not cleaned up');
  }
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('data lifecycle: teacher -> class -> roster -> claim -> activity -> join -> run -> publish', () => {
  const { db, dir } = freshDb();
  db.prepare("INSERT INTO users (role, pin_hash, created_at) VALUES ('teacher','x','2026-01-01')").run();
  db.prepare("INSERT INTO classes (owner_id, title, join_code) VALUES (1,'Математика','ABC12345')").run();
  db.prepare("INSERT INTO members (class_id, display_name, user_id, level) VALUES (1,'Аня',NULL,2)").run();
  db.prepare("INSERT INTO members (class_id, display_name, user_id, level) VALUES (1,'Боря',NULL,1)").run();
  db.prepare("INSERT INTO users (role, pin_hash, created_at) VALUES ('student','y','2026-01-01')").run();
  db.prepare('UPDATE members SET user_id = 2 WHERE id = 1').run();
  assert.equal(db.prepare('SELECT user_id FROM members WHERE id = 1').get().user_id, 2, 'claim should set user_id');
  db.prepare("INSERT INTO activities (class_id, module_type, title, status, config_json, created_at) VALUES (1,'picker','Кто отвечает?','open','{}','2026-01-01')").run();
  db.prepare("INSERT INTO entries (activity_id, user_id, joined_at) VALUES (1, 2, '2026-01-02')").run();
  const participants = db
    .prepare('SELECT m.id, m.display_name, m.level FROM members m JOIN entries e ON e.user_id = m.user_id WHERE e.activity_id = 1 AND m.class_id = 1')
    .all();
  assert.equal(participants.length, 1, 'participant should resolve through entries join');
  const result = picker.run({ participants, config: {}, seed: 'SEED1234' });
  db.prepare("UPDATE activities SET result_json = ?, seed = ?, status = 'published', published_at = ? WHERE id = 1")
    .run(JSON.stringify(result), 'SEED1234', '2026-01-03');
  const act = db.prepare('SELECT * FROM activities WHERE id = 1').get();
  assert.equal(act.status, 'published');
  assert.equal(JSON.parse(act.result_json).pickedId, 1);
  assert.equal(act.seed, 'SEED1234');
  // delete class -> everything under it goes
  const ids = db.prepare('SELECT id FROM activities WHERE class_id = 1').all().map((a) => a.id);
  db.prepare('DELETE FROM entries WHERE activity_id IN (?)').run(ids[0]);
  db.prepare('DELETE FROM activities WHERE class_id = ?').run(1);
  db.prepare('DELETE FROM members WHERE class_id = ?').run(1);
  db.prepare('DELETE FROM classes WHERE id = ?').run(1);
  for (const t of ['members', 'activities', 'entries', 'classes']) {
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t + ' not cleaned up');
  }
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('PRNG determinism: same seed + same participants -> identical results (picker & groups)', () => {
  const participants = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: 'p' + i, level: 1 + (i % 3) }));
  const a1 = picker.run({ participants, config: {}, seed: 'ABCD1234' });
  const a2 = picker.run({ participants, config: {}, seed: 'ABCD1234' });
  assert.deepEqual(a1, a2, 'picker must be deterministic for a fixed seed');
  const g1 = groups.run({ participants, config: { mode: 'count', value: 3 }, seed: 'ABCD1234' });
  const g2 = groups.run({ participants, config: { mode: 'count', value: 3 }, seed: 'ABCD1234' });
  assert.deepEqual(g1, g2, 'groups must be deterministic for a fixed seed');
});

test('PRNG: different seeds -> different results (with high probability)', () => {
  const participants = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: 'p' + i, level: 2 }));
  const picks = new Set();
  for (const seed of ['AAAA0000', 'BBBB1111', 'CCCC2222', 'DDDD3333', 'EEEE4444']) {
    picks.add(picker.run({ participants, config: {}, seed }).pickedId);
  }
  assert.ok(picks.size > 1, `expected multiple distinct picks across 5 different seeds, got ${[...picks].join(',')}`);
});

test('seed format: 8 chars, alphanumeric', () => {
  assert.match('ABCDEF23', /^[A-Za-z0-9]{8}$/, 'seed must be 8-char alphanumeric');
  // format the server actually generates (randomSeed in routes/activities.js: 8 chars from ABCDEFGHJKLMNPQRSTUVWXYZ23456789)
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  assert.equal(CODE_CHARS.length, 32);
  assert.match(CODE_CHARS.slice(0, 8), /^[A-Z0-9]{8}$/);
  // PRNG primitives are pure and deterministic
  assert.equal(hashSeed('SEED1234'), hashSeed('SEED1234'));
  assert.notEqual(hashSeed('SEED1234'), hashSeed('SEED1235'));
  const r1 = mulberry32(42);
  const r2 = mulberry32(42);
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
});
