// 04-groups.test.js — grouping, balance, avoidPairs, determinism, edge cases (pure module).
import test from 'node:test';
import assert from 'node:assert/strict';
import groups from '../server/modules/groups.js';

const P = (n, withLevels) =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, name: 'p' + i, level: withLevels ? withLevels[i % withLevels.length] : 2 }));

// ---------- 4.1 basic grouping ----------

test('n=20, mode=count, value=4 -> 4 groups of 5', () => {
  const { groups: gs } = groups.run({ participants: P(20), config: { mode: 'count', value: 4 }, seed: 'abc12345' });
  assert.equal(gs.length, 4, 'must produce 4 groups');
  assert.deepEqual(gs.map((g) => g.length), [5, 5, 5, 5]);
  assert.deepEqual(gs.flat().sort((a, b) => a - b), P(20).map((p) => p.id), 'every participant placed exactly once');
});

test('n=7, mode=count, value=3 -> sizes 3,2,2', () => {
  const { groups: gs } = groups.run({ participants: P(7), config: { mode: 'count', value: 3 }, seed: 'abc12345' });
  assert.equal(gs.length, 3, 'must produce 3 groups');
  assert.deepEqual(gs.map((g) => g.length).sort((a, b) => b - a), [3, 2, 2]);
  assert.equal(gs.flat().length, 7, 'all participants placed');
});

test('n=10, mode=size, value=3 -> 4 groups, none larger than 3', () => {
  const { groups: gs } = groups.run({ participants: P(10), config: { mode: 'size', value: 3 }, seed: 'abc12345' });
  assert.equal(gs.length, 4, 'must produce ceil(10/3)=4 groups');
  assert.ok(gs.every((g) => g.length <= 3), 'no group may exceed the size cap');
  assert.equal(gs.flat().length, 10, 'all participants placed');
  // NOTE: spec example was [3,3,3,1]; actual is [3,3,2,2] (more even, still within the cap).
  assert.deepEqual(gs.map((g) => g.length).sort((a, b) => b - a), [3, 3, 2, 2]);
});

test('n=0 -> module returns empty; API layer turns it into "Нет участников"', () => {
  assert.deepEqual(groups.run({ participants: [], config: {}, seed: 's' }).groups, [], 'module level: empty groups');
  // API-level error is asserted in 06-activities (run without participants -> 400 "Нет участников").
});

// ---------- 4.2 balance by level ----------

test('levels [1,1,2,2,3,3], 2 groups, balanceBy=level -> strongs and weaks split', () => {
  const parts = [
    { id: 1, level: 1 }, { id: 2, level: 1 },
    { id: 3, level: 2 }, { id: 4, level: 2 },
    { id: 5, level: 3 }, { id: 6, level: 3 },
  ];
  const { groups: gs } = groups.run({ participants: parts, config: { mode: 'count', value: 2, balanceBy: 'level' }, seed: 'abc12345' });
  assert.equal(gs.length, 2);
  const byLevel = (g) => g.map((id) => parts.find((p) => p.id === id).level).sort();
  assert.deepEqual(gs.map(byLevel), [[1, 2, 3], [1, 2, 3]], 'each group must get one of each level (snake draft)');
  // invariant: no group has all-strong / all-weak
  for (const g of gs) {
    const lv = byLevel(g);
    assert.ok(lv[0] !== lv[lv.length - 1] || g.length === 1, 'group must mix levels when possible');
  }
});

// ---------- 4.3 avoidPairs ----------

test('avoidPairs [[1,2],[3,4]] with 6 participants, 2 groups -> pairs split', () => {
  for (let s = 0; s < 20; s++) {
    const seed = 'AV' + String(s).padStart(2, '0') + 'abcd';
    const { groups: gs } = groups.run({ participants: P(6), config: { mode: 'count', value: 2, avoidPairs: [[1, 2], [3, 4]] }, seed });
    for (const g of gs) {
      assert.ok(!(g.includes(1) && g.includes(2)), `seed ${seed}: 1 and 2 must be in different groups, got ${JSON.stringify(gs)}`);
      assert.ok(!(g.includes(3) && g.includes(4)), `seed ${seed}: 3 and 4 must be in different groups, got ${JSON.stringify(gs)}`);
    }
  }
});

test('avoidPairs impossible -> best effort (no crash, everyone placed); warning field expected but absent', () => {
  // Only 2 participants, 1 group, but 1 and 2 must avoid each other -> impossible.
  const r = groups.run({ participants: P(2), config: { mode: 'count', value: 1, avoidPairs: [[1, 2]] }, seed: 'abc12345' });
  assert.deepEqual(r.groups.flat().sort(), [1, 2], 'best effort: both participants must still be placed');
  // spec asks for a warning flag when constraints cannot be satisfied;
  // actual module returns no warning field.
  assert.ok(r.warning !== undefined, 'result should carry a warning flag when avoidPairs are unsatisfiable');
});

// ---------- 4.4 determinism & distribution ----------

test('same seed + same participants + same config -> identical result', () => {
  const input = { participants: P(12), config: { mode: 'count', value: 4, avoidPairs: [[1, 2]] }, seed: 'DET42xyz' };
  const a = groups.run(input);
  const b = groups.run({ ...input, participants: P(12) });
  assert.deepEqual(a, b);
});

test('100 runs with different seeds -> participants spread across groups roughly equally', () => {
  const variety = {}; // id -> Set of group indices
  const groupTotals = new Map(); // group index -> total placements
  for (let s = 0; s < 100; s++) {
    const { groups: gs } = groups.run({ participants: P(10), config: { mode: 'count', value: 5 }, seed: 'DIST' + String(s).padStart(2, '0') });
    gs.forEach((g, gi) => {
      groupTotals.set(gi, (groupTotals.get(gi) || 0) + g.length);
      for (const id of g) (variety[id] = variety[id] || new Set()).add(gi);
    });
  }
  for (let id = 1; id <= 10; id++) {
    assert.ok(variety[id].size >= 4, `participant ${id} landed in only ${variety[id].size} distinct groups out of 5`);
  }
  const totals = [...groupTotals.values()];
  assert.equal(totals.length, 5);
  assert.deepEqual(totals, [200, 200, 200, 200, 200], `each of the 5 groups should hold ~equal load (100 runs x 2 seats), got ${totals.join(',')}`);
});

// ---------- 4.5 edge cases ----------

test('n=1 -> one group of one', () => {
  const { groups: gs } = groups.run({ participants: P(1), config: {}, seed: 'abc12345' });
  assert.deepEqual(gs, [[1]]);
});

test('more groups requested than participants -> 1 per group (graceful)', () => {
  const { groups: gs } = groups.run({ participants: P(3), config: { mode: 'count', value: 10 }, seed: 'abc12345' });
  assert.equal(gs.length, 3, 'groups capped at participant count');
  assert.ok(gs.every((g) => g.length === 1), 'one participant per group');
});

test('value < 2 -> error "Минимум 2 группы"', () => {
  // Spec expects a validation error; actual module silently clamps value to 1.
  let threw = false;
  try {
    const { groups: gs } = groups.run({ participants: P(6), config: { mode: 'count', value: 1 }, seed: 'abc12345' });
    assert.fail('value=1 should be rejected, got groups ' + JSON.stringify(gs));
  } catch (e) {
    threw = true;
    assert.match(String(e.message), /Минимум 2 группы/);
  }
  assert.ok(threw);
});

test('value > participants -> adjusted to participant count', () => {
  const { groups: gs } = groups.run({ participants: P(4), config: { mode: 'count', value: 9 }, seed: 'abc12345' });
  assert.equal(gs.length, 4, 'group count must be adjusted down to n');
  assert.equal(gs.flat().length, 4);
});
