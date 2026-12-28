// Test harness: spawn the real server as a child process with an isolated DB.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

async function waitForPing(url, timeoutMs = 20000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(url + '/api/ping');
      if (r.ok) return;
    } catch {}
    if (Date.now() - t0 > timeoutMs) throw new Error('server did not become ready: ' + url);
    await new Promise((r) => setTimeout(r, 150));
  }
}

/**
 * Start a fresh server instance.
 * @param {object} opts
 * @param {string} [opts.teacherPassword='test-teach-pass']
 * @param {number} [opts.rateLimit]  JOIN_RATE_LIMIT (default: 100000 so functional tests never hit 429)
 * @param {object} [opts.env]        extra env vars
 * @returns {Promise<{url, port, proc, dbPath, close()}>}
 */
export async function startServer({ teacherPassword = 'test-teach-pass', rateLimit = 100000, env: extraEnv = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ck-test-'));
  const dbPath = path.join(dir, 'test.db');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const proc = spawn(
    process.execPath,
    [path.join(ROOT, 'server', 'index.js')],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: dbPath,
        TEACHER_PASSWORD: teacherPassword,
        SESSION_DAYS: '30',
        JOIN_RATE_LIMIT: String(rateLimit),
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let serverLog = '';
  proc.stdout.on('data', (d) => (serverLog += d));
  proc.stderr.on('data', (d) => (serverLog += d));
  await waitForPing(url);
  return {
    url,
    port,
    dbPath,
    proc,
    log: () => serverLog,
    close: async () => {
      proc.kill();
      await new Promise((r) => proc.on('exit', r));
      // On Windows the -shm/-wal files may be briefly locked; retry a few times.
      for (let i = 0; i < 10; i++) {
        try {
          await rm(dir, { recursive: true, force: true });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    },
  };
}

/**
 * Cookie-jar fetch client.
 * @param {string} base
 * @param {string} [cookie]  initial "sid=..." cookie
 */
export function makeClient(base, cookie = '') {
  let jar = {};
  if (cookie) {
    const i = cookie.indexOf('=');
    jar[cookie.slice(0, i)] = cookie.slice(i + 1);
  }

  function cookieHeader() {
    return Object.entries(jar).map(([k, v]) => (v === '' ? `${k}=; Max-Age=0` : `${k}=${v}`)).join('; ');
  }

  async function req(pathname, { method = 'GET', body, headers = {}, noCookie = false, raw = false } = {}) {
    const opts = { method, redirect: 'manual' };
    const h = { ...headers };
    if (body !== undefined) {
      h['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const ck = cookieHeader();
    if (ck && !noCookie) h.cookie = ck;
    const res = await fetch(base + pathname, { ...opts, headers: h });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) {
        const name = pair.slice(0, i).trim();
        const value = pair.slice(i + 1).trim();
        if (value === '' || /Max-Age=0/i.test(c) || /expires=.*1970/i.test(c)) delete jar[name];
        else jar[name] = value;
      }
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      status: res.status,
      headers: res.headers,
      json,
      text,
      // cookie that was sent
      sentCookie: ck,
      // set-cookie values for assertions
      setCookies,
    };
  }
  return { req, jar, cookieHeader };
}

/**
 * Minimal SSE client on top of fetch streaming.
 * @returns {{events: Array<{event, data}>, wait(type, ms), close()}}
 */
export async function sseConnect(base, classId, cookie) {
  // cookie may be the raw sid value ("c40e...") or a full header ("sid=c40e...").
  const cookieHeader = cookie && !cookie.includes('=') ? `sid=${cookie}` : cookie || '';
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/class/${classId}/stream`, {
    headers: { accept: 'text/event-stream', cookie: cookieHeader },
    signal: ctrl.signal,
  });
  if (res.status !== 200) {
    ctrl.abort();
    throw new Error(`SSE connect failed: ${res.status}`);
  }
  const events = [];
  const rawLines = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let closed = false;
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const chunk = buf.slice(0, idx + 2);
          buf = buf.slice(idx + 2);
          rawLines.push(chunk);
          let event = 'message';
          let data = '';
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).trim();
          }
          if (event !== 'message' || data) events.push({ event, data: data ? JSON.parse(data) : null });
        }
      }
    } catch {
      /* aborted */
    } finally {
      closed = true;
    }
  })();
  function waitFor(type, ms = 3000) {
    const t0 = Date.now();
    return new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        const found = events.find((e) => e.event === type);
        if (found) {
          clearInterval(timer);
          resolve(found);
        } else if (Date.now() - t0 > ms) {
          clearInterval(timer);
          reject(new Error(`SSE event "${type}" not received within ${ms}ms (got: ${events.map((e) => e.event).join(',')})`));
        }
      }, 50);
    });
  }
  function count(type) {
    return events.filter((e) => e.event === type).length;
  }
  return {
    events,
    raw: () => rawLines,
    waitFor,
    count,
    close: async () => {
      ctrl.abort();
      await new Promise((r) => setTimeout(r, 200));
    },
  };
}
