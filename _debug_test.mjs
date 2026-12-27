import Database from 'better-sqlite3';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ck-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new Database(dbPath);
  
  // Simulate what startServer does: create teacher user
  const { hashSecret } = await import('./server/auth.js');
  const teacherHash = hashSecret('test-teach-pass');
  db.prepare("INSERT INTO users (role, pin_hash, created_at) VALUES ('teacher', ?, ?)").run(teacherHash, new Date().toISOString());
  
  // Simulate login - create session
  const sessionId = 'test-session-123';
  const sessionMs = 30 * 86400000;
  const expiresAt = new Date(Date.now() + sessionMs).toISOString();
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(sessionId, 1, expiresAt);
  
  // Now simulate getUser from auth.js
  const row = db.prepare(`
    SELECT s.id AS session_id, s.expires_at, u.id, u.role, u.pin_hash, u.created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = ?
  `).get(sessionId);
  
  console.log("Row found:", row ? "yes" : "no");
  if (row) {
    console.log("expires_at:", row.expires_at);
    console.log("now:", Date.now());
    console.log("is expired:", new Date(row.expires_at).getTime() < Date.now());
    
    // Now delete expired session
    const delResult = db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    console.log("Deleted rows:", delResult.changes);
  }
  
  // Check count
  const count = db.prepare("SELECT COUNT(*) n FROM sessions").get().n;
  console.log("Session count after:", count);
  
  // Now test the exact scenario from the test
  // Insert an already-expired session
  db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?,?,?)").run("dead-sess", 1, new Date(Date.now() - 1000).toISOString());
  
  // Check it
  const deadRow = db.prepare(`SELECT s.id AS session_id, s.expires_at, u.id, u.role, u.pin_hash, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get("dead-sess");
  console.log("\nDead row found:", deadRow ? "yes" : "no");
  if (deadRow) {
    console.log("deadRow.expires_at:", deadRow.expires_at);
    console.log("Date.now():", Date.now());
    console.log("is expired:", new Date(deadRow.expires_at).getTime() < Date.now());
  }
  
  // Now what the test does - check count before and after
  const countBefore = db.prepare("SELECT COUNT(*) n FROM sessions").get().n;
  console.log("count before delete check:", countBefore);
  
  // The test checks: db.prepare("SELECT COUNT(*) n FROM sessions WHERE id='dead-sess'").get().n
  const checkRow = db.prepare("SELECT COUNT(*) n FROM sessions WHERE id='dead-sess'").get();
  console.log("checkRow.n:", checkRow.n);
  
  await rm(dir, { recursive: true, force: true });
  console.log("Cleaned up");
}

main().catch(console.error);
