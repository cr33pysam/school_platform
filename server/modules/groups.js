import { hashSeed, mulberry32, shuffle } from './random.js';

const DEFAULT_CONFIG = { mode: 'count', value: 4, balanceBy: 'random', avoidPairs: [] };

export default {
  type: 'groups',
  title: 'Группы',
  version: 1,
  needsParticipants: true,
  defaultConfig: DEFAULT_CONFIG,
  run({ participants, config, seed }) {
    const n = participants.length;
    if (n === 0) return { groups: [] };
    const cfg = { ...DEFAULT_CONFIG, ...config };
    const value = cfg.value ?? DEFAULT_CONFIG.value;
    if (value < 2) throw new Error('Минимум 2 группы');
    const k = Math.max(1, Math.min(n, Math.min(10, cfg.mode === 'size' ? Math.ceil(n / value) : value)));
    const groups = Array.from({ length: k }, () => []);
    if (cfg.balanceBy === 'level') {
      // level 1 (strongest) first, snake deal: 0..k-1, k-1..0, ...
      const ordered = participants
        .slice()
        .sort((a, b) => (a.level ?? 0) - (b.level ?? 0))
        .map((p) => p.id);
      let gi = 0;
      let dir = 1;
      for (const id of ordered) {
        groups[gi].push(id);
        gi += dir;
        if (gi === k) { dir = -1; gi = k - 1; }
        else if (gi === -1) { dir = 1; gi = 0; }
      }
    } else {
      const ids = shuffle(participants.map((p) => p.id), mulberry32(hashSeed(seed)));
      ids.forEach((id, i) => groups[i % k].push(id));
    }
    const pairs = Array.isArray(cfg.avoidPairs) ? cfg.avoidPairs : [];
    const rnd = mulberry32(hashSeed(seed));
    for (let pass = 0; pass < 50; pass++) {
      let found = null;
      outer: for (let gi = 0; gi < groups.length; gi++) {
        for (const [a, b] of pairs) {
          if (groups[gi].includes(a) && groups[gi].includes(b)) { found = { gi, a, b }; break outer; }
        }
      }
      if (!found) break;
      const { gi, a, b } = found;
      const moving = rnd() < 0.5 ? a : b;
      const targets = [];
      for (let i = 0; i < groups.length; i++) if (i !== gi && groups[i].length > 0) targets.push(i);
      if (!targets.length) continue;
      const target = targets[Math.floor(rnd() * targets.length)];
      const swapIdx = Math.floor(rnd() * groups[target].length);
      const swapId = groups[target][swapIdx];
      const newG = groups[gi].filter((x) => x !== moving);
      newG.push(swapId);
      const newT = groups[target].map((x) => (x === swapId ? moving : x));
      // only allow the swap if it does not create a new violation
      const already = new Set(
        pairs
          .filter(([x, y]) => groups.some((g) => g.includes(x) && g.includes(y)))
          .map(([x, y]) => `${x}:${y}`),
      );
      const createsNew = pairs.some(([x, y]) => {
        if (already.has(`${x}:${y}`)) return false;
        return (newG.includes(x) && newG.includes(y)) || (newT.includes(x) && newT.includes(y));
      });
      if (!createsNew) {
        groups[gi] = newG;
        groups[target] = newT;
      }
    }
    const unsatisfied = pairs.some(([a, b]) => groups.some((g) => g.includes(a) && g.includes(b)));
    return unsatisfied ? { groups, warning: 'Не все ограничения учтены' } : { groups };
  },
};
