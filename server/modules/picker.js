import { hashSeed, mulberry32 } from './random.js';

export default {
  type: 'picker',
  title: 'Случайный ученик',
  version: 1,
  needsParticipants: true,
  defaultConfig: {},
  run({ participants, seed }) {
    const rnd = mulberry32(hashSeed(seed));
    return { pickedId: participants[Math.floor(rnd() * participants.length)].id };
  },
};
