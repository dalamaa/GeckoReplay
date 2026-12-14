import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isServableReplay } from '../src/replay-store.mjs';

const expected = new Map([
  ['24h', 'replay-24h-1d723a2f0586'],
  ['3d', 'replay-3d-8bcaa4ddbbf8'],
  ['7d', 'replay-7d-4c6e347c2982'],
  ['30d', 'replay-30d-f0dd882c7119'],
]);
for (const [period, replayId] of expected) {
  const filePath = path.resolve('data/seed-replays', `${replayId}.json`);
  const replay = JSON.parse(await fs.readFile(filePath, 'utf8'));
  assert.equal(replay.period, period);
  assert.equal(replay.replayId, replayId);
  assert.equal(isServableReplay(replay), true);
}
console.log(`Vercel build validation passed for ${expected.size} immutable seed replays.`);
