import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SubscriptionStore } from '../src/subscription-store.mjs';
import { formatCardContent, formatEmailDigest } from '../src/content-formatting.mjs';
import { createShareImageSvg } from '../src/share-image.mjs';
import { createXPostPreview } from '../src/x-distribution.mjs';

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'geckoreplay-distribution-'));
try {
  const subscriptions = new SubscriptionStore(path.join(temporary, 'subscriptions.json'));
  const created = await subscriptions.upsert('distribution-test@example.test', ['daily', 'weekly']);
  assert.equal(created.kind, 'created');
  assert.equal((await subscriptions.confirm(created.confirmationToken)).status, 'confirmed');
  assert.equal((await subscriptions.upsert('distribution-test@example.test', ['daily', 'weekly'])).kind, 'duplicate');
  assert.equal((await subscriptions.unsubscribe(created.unsubscribeToken)).status, 'unsubscribed');

  const replay = JSON.parse(await fs.readFile(path.resolve('data/replays/replay-7d-4c6e347c2982.json'), 'utf8'));
  const card = replay.cards.find((item) => item.ruleId === 'solana-pool-activity-change') || replay.cards[0];
  const content = formatCardContent(replay, card, { baseUrl: 'http://localhost:4185' });
  const digest = formatEmailDigest(replay, { baseUrl: 'http://localhost:4185', limit: 5 });
  const svg = createShareImageSvg(replay, card, { baseUrl: 'http://localhost:4185', format: 'portrait' });
  const x = createXPostPreview(replay, card, { baseUrl: 'http://localhost:4185' });
  assert.equal(content.replayId, replay.replayId);
  assert.ok(digest.highlights.length <= 5);
  assert.match(content.link, new RegExp(`/r/${replay.replayId}/card/`));
  assert.match(svg, /<svg[\s\S]*GeckoReplay/);
  assert.match(x.imageUrl, /format=landscape/);
  console.log(JSON.stringify({ status: 'ok', replayId: replay.replayId, digestHighlights: digest.highlights.length, cardId: card.cardId }, null, 2));
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
