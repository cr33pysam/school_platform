// 05-picker.test.js — random selection, determinism, single participant.
import test from 'node:test';
import assert from 'node:assert/strict';
import picker from '../server/modules/picker.js';

const P = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: 'p' + i, level: 2 }));

test('30 participants, 100 runs -> each picked at least once (spec expectation)', () => {
  const picks = {};
  for (let s = 0; s < 100; s++) {
    const r = picker.run({ participants: P(30), config: {}, seed: 'SP' + String(s).padStart(2, '0') + 'abcd' });
    picks[r.pickedId] = (picks[r.pickedId] || 0) + 1;
  }
  const pickedCount = Object.keys(picks).length;
  assert.equal(pickedCount, 30, `expected every one of 30 participants to be picked in 100 runs; only ${pickedCount} were`);
});

test('distribution roughly uniform (chi-square, 1000 runs, 30 participants)', () => {
  const cnt = Array(31).fill(0);
  for (let s = 0; s < 1000; s++) {
    const r = picker.run({ participants: P(30), config: {}, seed: 'CHI' + String(s).padStart(4, '0') });
    cnt[r.pickedId]++;
  }
  const expected = 1000 / 30;
  const chi2 = cnt.slice(1).reduce((a, c) => a + ((c - expected) ** 2) / expected, 0);
  // df = 29; critical value at p=0.05 is ~42.56
  assert.ok(chi2 < 42.56, `chi-square ${chi2.toFixed(2)} exceeds uniformity threshold 42.56 (df=29)`);
});

test('determinism: same seed -> same pickedId; different seeds -> different picks', () => {
  const a = picker.run({ participants: P(20), config: {}, seed: 'SAMESEED' }).pickedId;
  const b = picker.run({ participants: P(20), config: {}, seed: 'SAMESEED' }).pickedId;
  assert.equal(a, b, 'same seed must give the same pick');
  const other = picker.run({ participants: P(20), config: {}, seed: 'DIFFSEED' }).pickedId;
  assert.notEqual(a, other, 'different seed should give a different pick (high probability)');
});

test('single participant -> always picked', () => {
  for (const seed of ['a', 'b', 'c', 'dddddd']) {
    const r = picker.run({ participants: P(1), config: {}, seed });
    assert.equal(r.pickedId, 1, `seed ${seed}`);
  }
});
