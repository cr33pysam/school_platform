import test from 'node:test';
import assert from 'node:assert/strict';
import groups from './groups.js';

const participants = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

test('n=0 -> {groups: []}', () => {
  assert.deepStrictEqual(groups.run({ participants: [], config: {}, seed: 'x' }), { groups: [] });
});

test('n=1 -> one group of one', () => {
  const { groups: gs } = groups.run({ participants: participants(1), config: {}, seed: 'x' });
  assert.equal(gs.length, 1);
  assert.deepStrictEqual(gs[0], [1]);
});

test('n=7, k=3 -> sizes 3,2,2', () => {
  const { groups: gs } = groups.run({
    participants: participants(7),
    config: { mode: 'count', value: 3 },
    seed: 's',
  });
  assert.deepStrictEqual(gs.map((g) => g.length), [3, 2, 2]);
});

test('same seed twice -> identical result', () => {
  const a = groups.run({ participants: participants(7), config: {}, seed: 's' });
  const b = groups.run({ participants: participants(7), config: {}, seed: 's' });
  assert.deepStrictEqual(a, b);
});

test('avoidPairs [[1,2]] with n=6, k=3 -> 1 and 2 in different groups', () => {
  const { groups: gs } = groups.run({
    participants: participants(6),
    config: { mode: 'count', value: 3, avoidPairs: [[1, 2]] },
    seed: 's',
  });
  for (const g of gs) {
    assert.ok(!(g.includes(1) && g.includes(2)), '1 and 2 must not share a group');
  }
});

test('every id appears exactly once', () => {
  const { groups: gs } = groups.run({ participants: participants(7), config: {}, seed: 's' });
  const flat = gs.flat().sort((a, b) => a - b);
  assert.deepStrictEqual(flat, participants(7).map((p) => p.id));
});
