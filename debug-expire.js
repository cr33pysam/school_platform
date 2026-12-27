import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ck-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new Database(dbPath);

  // Insert expired session
  db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?,?,?)").run("dead-sess", 1, new Date(Date.now() - 1000).toISOString());

  // Simulate getUser
  const sid = "dead-sess";
  const row = db.prepare(`SELECT s.id AS session_id, s.expires_at, u.id, u.role, u.pin_hash, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(sid);
  console.log("Row found:", row ? "yes" : "no");
  if (row) {
    console.log("expires_at:", row.expires_at);
    console.log("now:", Date.now());
    console.log("is expired:", new Date(row.expires_at).getTime() < Date.now());
    const delResult = db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
    console.log("Deleted rows:", delResult.changes);
  }
  const count = db.prepare("SELECT COUNT(*) n FROM sessions WHERE id = ?").get(sid).n;
  console.log("Session count after:", count);

  await rm(dir, { recursive: true, force: true });
}

main();
