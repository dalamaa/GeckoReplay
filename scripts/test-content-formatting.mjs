import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  formatCardContent,
  formatDailyMarketHighlights,
  formatEmailDigest,
  formatReplayLinks,
  formatSocialPost,
} from '../src/content-formatting.mjs';
import { consumerHeadline, consumerDescription } from '../src/editorial-copy.mjs';
import { isServableReplay } from '../src/replay-store.mjs';
import { EDITORIAL_CRITERIA } from '../src/editorial-registry.mjs';

const replay = JSON.parse(fs.readFileSync('data/replays/replay-7d-4c6e347c2982.json', 'utf8'));
const card = replay.cards[0];
const content = formatCardContent(replay, card.cardId, { baseUrl: 'https://example.test' });
assert.equal(content.cardId, card.cardId);
assert.equal(content.headline, consumerHeadline(card));
assert.equal(content.whatHappened, consumerDescription(card));
assert.equal(content.evidence, card.supportingStatistics);
assert.match(content.link, new RegExp(`/r/${replay.replayId}/card/${card.cardId}$`));

const social = formatSocialPost(replay, card, { baseUrl: 'https://example.test' });
assert.ok(social.length <= 280);
assert.match(social, /https:\/\/example\.test/u);

const daily = formatDailyMarketHighlights(replay, { baseUrl: 'https://example.test', limit: 2 });
assert.ok(daily.length > 0);
assert.ok(daily.every((group) => group.highlights.length <= 2));

const digest = formatEmailDigest(replay, { baseUrl: 'https://example.test' });
assert.match(digest.headline, /stories worth knowing/u);
assert.equal(digest.replayLink, `https://example.test/r/${replay.replayId}`);
assert.ok(digest.highlights.length <= 3);

const links = formatReplayLinks(replay, { baseUrl: 'https://example.test' });
assert.equal(links.cards.length, replay.cards.length);
assert.equal(links.replay, digest.replayLink);

for (const item of replay.cards) {
  const rendered = formatCardContent(replay, item);
  assert.doesNotMatch(`${rendered.headline} ${rendered.whatHappened} ${rendered.context || ''}`, /configured|threshold|baseline leakage|observed points|supporting CoinGecko|show evidence|calculation/iu);
}

assert.throws(() => formatCardContent({ ...replay, validation: { status: 'sanitized' } }, card), /validated replay snapshot/u);
assert.equal(isServableReplay(replay), true);
assert.equal(isServableReplay({ ...replay, cards: [], validation: { status: 'validated' } }), false);
assert.equal(isServableReplay({ ...replay, schemaVersion: 'legacy', validation: { status: 'validated' } }), false);
assert.equal(EDITORIAL_CRITERIA.length, 40);
assert.deepEqual(EDITORIAL_CRITERIA.filter((criterion) => !criterion.enabled).map((criterion) => criterion.number), [5, 7, 35, 37, 38, 39, 40]);
console.log('Content formatting tests passed.');
