import { createHash } from 'node:crypto';
import { consumerDescription, consumerHeadline } from '../src/editorial-copy.mjs';
import { ReplayStore } from '../src/replay-store.mjs';

const SOURCE_REPLAYS = Object.freeze({
  '24h': 'replay-24h-6e6aaeb65d34',
  '3d': 'replay-3d-289ef0573bb2',
  '7d': 'replay-7d-6705326a61bd',
  '30d': 'replay-30d-bfa790574c49',
});
const REVISION = 'pool-address-keyed-ohlcv-v1-editorial-v2';

const store = new ReplayStore();
const generatedAt = new Date().toISOString();
for (const [period, sourceReplayId] of Object.entries(SOURCE_REPLAYS)) {
  const source = await store.read(sourceReplayId);
  if (!source) throw new Error(`Missing corrected snapshot ${sourceReplayId}.`);
  const cards = source.cards
    .filter((card) => !(card.ruleId.startsWith('solana-pool-') && (!source.summary.solana?.sufficientData || !(card.supportingStatistics?.entries || []).length)))
    .map((card) => {
    const headline = consumerHeadline(card);
    const description = consumerDescription(card) || card.description || card.explanation || headline;
    return { ...card, headline, description, explanation: description, shareTitle: headline, shareDescription: description };
  });
  const replayId = `replay-${period}-${createHash('sha256').update(JSON.stringify({ sourceReplayId, generatedAt, revision: REVISION, cards: cards.map((card) => card.cardId) })).digest('hex').slice(0, 12)}`;
  await store.write({
    ...source,
    replayId,
    generatedAt,
    validation: { ...source.validation, correction: REVISION, correctedFrom: sourceReplayId },
    summary: { ...source.summary, cardCount: cards.length, storyCount: cards.length },
    cards,
    detection: { ...source.detection, selectedCandidateCount: cards.length },
    editorial: { ...source.editorial, selectedStoryTypes: [...new Set(cards.map((card) => card.storyType).filter(Boolean))] },
    source: { ...source.source, endpoints: [...new Set(cards.flatMap((card) => card.source?.endpoints || []))] },
    correction: { ...source.correction, revision: REVISION, correctedFrom: sourceReplayId, copyRefreshed: true, emptyInsufficientStoriesRemoved: source.cards.length - cards.length },
  });
  console.log(`${period} ${replayId} ${cards.length} cards`);
}
