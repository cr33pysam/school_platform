// Debug script for expired session issue
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ck-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new Database(dbPath);
  
  // Simulate schema
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, pin_hash TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);
  `);
  
  // Create teacher user
  const teacherHash = 'a1b2c3d4e5f60123456789abcdef0123456789abcdef0123456789abcdef01234567:f5a7b9c2d4e6f80123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  db.prepare("INSERT INTO users (role, pin_hash, created_at) VALUES ('teacher', ?, ?)").run(teacherHash, new Date().toISOString());
  
  // Create session
  const sessionId = 'test-session-123';
  const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(sessionId, 1, expiresAt);
  
  // Simulate login setting cookie
  console.log("=== After login ===");
  console.log("Session ID set:", sessionId);
  
  // Now simulate expired session scenario from test
  console.log("\n=== Inserting expired session ===");
  db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?,?,?)").run("dead-sess", 1, new Date(Date.now() - 1000).toISOString());
  
  // Now test: what does getUser see?
  const sid = "dead-sess";
  const row = db.prepare(`SELECT s.id AS session_id, s.expires_at, u.id, u.role, u.pin_hash, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(sid);
  
  console.log("\n=== Checking dead session ===");
  console.log("Row exists:", row ? "yes" : "no");
  if (row) {
    console.log("expires_at:", row.expires_at);
    console.log("now:", Date.now());
    console.log("is expired (row.expires_at < now):", new Date(row.expires_at).getTime() < Date.now());
    console.log("is expired (new Date(expires_at) < now):", new Date(row.expires_at).getTime() < Date.now());
  }
  
  // What the test checks: SELECT COUNT(*) FROM sessions WHERE id='dead-sess'
  const countResult = db.prepare("SELECT COUNT(*) n FROM sessions WHERE id='dead-sess'").get();
  console.log("\n=== Test check ===");
  console.log("db.prepare('SELECT COUNT(*) n FROM sessions WHERE id=\\'dead-sess\\'').get().n:", countResult.n);
  
  // What happens after deletion
  console.log("\n=== After manual deletion ===");
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
  const countAfter = db.prepare("SELECT COUNT(*) n FROM sessions WHERE id='dead-sess'").get();
  console.log("Count after deletion:", countAfter.n);
  
  await rm(dir, { recursive: true, force: true });
  console.log("\nDone");
}

main().catch(console.error);
