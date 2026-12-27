// run-all.js — orchestrator: runs every tests/NN-*.test.js sequentially with
// node --test, prints a per-suite ✅/❌ summary and a final SUMMARY block with
// exact failure details. Exits non-zero if any test fails.
//
// Usage: node tests/run-all.js [--verbose]
//   --verbose  echo each suite's raw output live (useful for debugging)

import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const verbose = process.argv.includes('--verbose');
const files = (await readdir(path.join(root, 'tests')))
  .filter((f) => /^\d{2}-.+\.test\.js$/.test(f) && f !== 'run-all.js')
  .sort();

if (files.length === 0) {
  console.error('No test files found in tests/');
  process.exit(1);
}

function runSuite(file) {
  return new Promise((resolve) => {
    const args = ['--test', `--test-timeout=300000`, path.join(root, 'tests', file)];
    const child = spawn(process.execPath, args, { cwd: root, env: process.env });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      if (verbose) process.stdout.write(`[${file}] ${d}`);
    });
    child.stderr.on('data', (d) => {
      out += d;
      if (verbose) process.stdout.write(`[${file}!] ${d}`);
    });
    child.on('close', (code) => resolve({ file, code, out }));
  });
}

// Parse node --test spec output: "ℹ tests N" / "ℹ pass N" / "ℹ fail N"
// summary lines plus the ✖ failure blocks with their detail lines.
function parse(out) {
  const lines = out.split('\n');
  const counts = { tests: 0, pass: 0, fail: 0 };
  for (const line of lines) {
    const m = line.trim().match(/^ℹ\s+(tests|pass|fail)\s+(\d+)\s*$/);
    if (m) counts[m[1]] = Number(m[2]);
  }
  const failures = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    if (!/^\s*✖\s+/.test(t)) continue;
    const name = t.replace(/^\s*✖\s+/, '').trim();
    const detail = [];
    let j = i + 1;
    while (j < lines.length && !/^\s*✖\s/.test(lines[j]) && !/^\s*✔\s/.test(lines[j]) && !/^\s*ℹ\s/.test(lines[j])) {
      if (lines[j].trim() !== '') detail.push(lines[j]);
      j++;
    }
    failures.push({ name, detail: detail.join('\n').trim() });
    i = j - 1;
  }
  return { counts, failures };
}

console.log('ClassroomKit — functional test run');
console.log('===================================\n');

const results = [];
for (const file of files) {
  const { code, out } = await runSuite(file);
  const { counts, failures } = parse(out);
  // Fallback: node --test may exit non-zero even when parsing finds the counts;
  // when counts are all zero treat the run itself as failed.
  const ok = counts.fail === 0 && counts.tests > 0 && code === 0;
  results.push({ file, ok, counts, failures, code });
  const mark = ok ? '✅' : '❌';
  console.log(
    `[${file.slice(0, 2)}] ${file}\n     tests: ${counts.tests}   pass: ${counts.pass}   fail: ${counts.fail}   → ${mark}`,
  );
  for (const f of failures) {
    console.log(`       ✖ ${f.name}`);
    if (f.detail) {
      for (const line of f.detail.split('\n')) console.log(`           ${line}`);
    }
  }
  if (counts.tests === 0) console.log('       (no tests were run — suite failed to start?)');
  console.log();
}

// ---------------- SUMMARY ----------------
const total = { tests: 0, pass: 0, fail: 0 };
for (const r of results) {
  total.tests += r.counts.tests;
  total.pass += r.counts.pass;
  total.fail += r.counts.fail;
}
const failedSuites = results.filter((r) => !r.ok);
const failedTests = results.flatMap((r) => r.failures.map((f) => ({ suite: r.file, ...f })));

console.log('SUMMARY');
console.log('=======');
console.log(`Total tests : ${total.tests}`);
console.log(`Passed      : ${total.pass}`);
console.log(`Failed      : ${total.fail}`);
console.log(`Suites      : ${results.length - failedSuites.length}/${results.length} green`);
console.log('');
if (failedTests.length === 0) {
  console.log('All suites passed. 🎉');
} else {
  console.log('Failed tests:');
  failedTests.forEach((f, i) => {
    console.log(`\n${i + 1}. [${f.suite.slice(0, 2)}] ${f.name}`);
    if (f.detail) {
      for (const line of f.detail.split('\n')) console.log(`   ${line}`);
    }
  });
  console.log('');
}
process.exit(failedTests.length === 0 && failedSuites.length === 0 ? 0 : 1);
