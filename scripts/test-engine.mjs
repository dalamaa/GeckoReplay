import assert from 'node:assert/strict';
import { aggregateToUtcDays, analyzeDataset, leakageSafeBaseline, percentChange, valueAtOrBefore } from '../src/detection-engine.mjs';
import { normalizeOhlcv } from '../src/historical-data.mjs';
import { createWindow } from '../src/periods.mjs';
import { generateCard } from '../src/card-generator.mjs';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const end = Date.UTC(2026, 0, 10);
const day = (offset) => end + offset * DAY;
const point = (timestamp, value) => ({ timestamp, value });

assert.equal(percentChange(100, 110), 10);
assert.equal(percentChange(0, 10), null);
assert.deepEqual(leakageSafeBaseline([point(day(-3), 1), point(day(-2), 2), point(day(0), 99)], day(0), 14), [1, 2]);
assert.equal(valueAtOrBefore([point(day(-1), 1), point(day(1), 2)], day(0)).value, 1);
assert.deepEqual(aggregateToUtcDays([point(day(-1) + HOUR, 1), point(day(-1) + 2 * HOUR, 2)]), [point(day(-1), 2)]);

function coin(id, prices, { marketCapUsd = 100_000_000, totalVolumeUsd = 10_000_000 } = {}) {
  return { id, symbol: id.slice(0, 3), name: id, marketCapUsd, totalVolumeUsd, isStableLike: false, isWrappedLike: false, history: { prices, marketCaps: prices.map(({ timestamp, value }) => point(timestamp, value * 1_000_000)), volumes: prices.map(({ timestamp }) => point(timestamp, 10_000_000)) } };
}

const marketCap = [point(day(-4), 100), point(day(-3), 100), point(day(-2), 100), point(day(-1), 100), point(day(0), 100), point(day(1), 100), point(day(2), 100), point(day(3), 100)];
const volume = marketCap.map(({ timestamp }) => point(timestamp, 100));
const bitcoinPrices = [point(day(-4), 100), point(day(-3), 100), point(day(-2), 100), point(day(-1), 100), point(day(0), 110), point(day(1), 99), point(day(2), 99), point(day(3), 99)];
const basePrices = bitcoinPrices.map(({ timestamp }) => point(timestamp, 100));
const fixture = {
  observationEndMs: end,
  global: { daily: { marketCap, volume }, hourly: { marketCap, volume } },
  coins: [coin('bitcoin', bitcoinPrices), coin('ethereum', basePrices), coin('solana', basePrices), coin('sample-token', basePrices)],
  discovery: { selectedSolanaCoins: ['solana'] },
  sectors: { historicalMembershipAvailable: false },
  solana: { selectedPools: [] },
};

const poolHistory = [
  { timestamp: day(-4), volume: 10 }, { timestamp: day(-3), volume: 10 }, { timestamp: day(-2), volume: 10 },
  { timestamp: day(-1), volume: 10 }, { timestamp: day(0), volume: 30 }, { timestamp: day(1), volume: 1000 },
];
const poolFixture = { ...fixture, solana: { selectedPools: [1, 2].map((id) => ({ address: `pool-${id}`, name: `Pool ${id}`, history: { day: poolHistory, hour: [] } })) } };
const movementAnalysis = analyzeDataset(fixture, createWindow('3d', day(2)));
assert.ok(movementAnalysis.candidates.every((candidate) => candidate.eventEndMs <= day(2) && candidate.observationTimestampMs <= day(2)));
const movementDirections = movementAnalysis.candidates.filter((candidate) => candidate.ruleId === 'bitcoin-move').map((candidate) => candidate.direction);
assert.ok(movementDirections.includes('up'), 'major movement should detect upward movement');
assert.ok(movementDirections.includes('down'), 'major movement should detect downward movement');
for (const [ruleId, subjectId] of [['bitcoin-move', 'bitcoin'], ['ethereum-move', 'ethereum'], ['solana-move', 'solana']]) {
  assert.ok(movementAnalysis.candidates.filter((candidate) => candidate.ruleId === ruleId).every((candidate) => candidate.subjectId === subjectId), `${ruleId} must use its canonical asset`);
}
const chronological = movementAnalysis.selectedCandidates.map((candidate) => candidate.observationTimestampMs);
assert.deepEqual(chronological, [...chronological].sort((a, b) => a - b), 'selected cards must be chronological');
assert.ok(movementAnalysis.selectedCandidates.every((candidate) => candidate.coverage?.ratio >= 0.8 || candidate.category === 'overall-market'), 'selected event evidence must not be materially incomplete');
const poolAnalysis = analyzeDataset(poolFixture, createWindow('3d', end));
const poolEvent = poolAnalysis.candidates.find((candidate) => candidate.ruleId === 'solana-pool-volume-increase');
assert.ok(poolEvent, 'pool volume increase should use pre-window candles as a baseline');
assert.equal(poolEvent.evidence.baselineVolume, 20);
assert.ok(poolAnalysis.candidates.every((candidate) => candidate.eventEndMs <= end));

const card = generateCard(poolEvent, { period: '3d' });
assert.match(card.cardId, /^card-[a-f0-9]{16}$/u);
assert.equal(card.evidenceAndCalculation.baselineLeakageSafe, true);
assert.equal(generateCard(poolEvent, { period: '3d' }).cardId, card.cardId);

const recoverySeries = [
  point(day(-4), 100), point(day(-3), 100), point(day(-2), 100), point(day(-1), 100), point(day(0), 80), point(day(1), 95), point(day(2), 95),
];
const recoveryFixture = {
  ...fixture,
  global: { daily: { marketCap: recoverySeries, volume }, hourly: { marketCap: recoverySeries, volume } },
  coins: [coin('bitcoin', recoverySeries), coin('ethereum', basePrices), coin('solana', basePrices), coin('sample-token', basePrices)],
};
const recoveryAnalysis = analyzeDataset(recoveryFixture, createWindow('3d', day(2)));
const recovery = recoveryAnalysis.candidates.find((candidate) => candidate.ruleId === 'major-recovery' && candidate.subjectId === 'bitcoin');
assert.ok(recovery, 'major recovery should be detected');
assert.equal(Math.round(recovery.metricValue * 100) / 100, 75, 'recovery must use the fraction of the absolute loss');
assert.equal(Math.round(recovery.evidence.priceIncreaseFromLowPct * 100) / 100, 18.75);
assert.equal(Math.round(recovery.evidence.returnFromAnchorPct * 100) / 100, -5);
assert.ok(recovery.eventStartMs >= createWindow('3d', day(2)).startMs, 'recovery event must start inside the selected replay window');
assert.doesNotMatch(generateCard(recovery, { period: '3d' }).description, /100% price rally/u, 'recovery must not be described as a price rally');

const sevenDayWindow = createWindow('7d', day(3));
const thirtyDayWindow = createWindow('30d', day(3));
const sevenDayBitcoinMove = analyzeDataset(fixture, sevenDayWindow).candidates.find((candidate) => candidate.ruleId === 'bitcoin-move' && candidate.observationTimestampMs === day(0));
const thirtyDayBitcoinMove = analyzeDataset(fixture, thirtyDayWindow).candidates.find((candidate) => candidate.ruleId === 'bitcoin-move' && candidate.observationTimestampMs === day(0));
assert.ok(sevenDayBitcoinMove && thirtyDayBitcoinMove, 'equivalent overlapping observation interval must be available in both replays');
assert.equal(sevenDayBitcoinMove.metricValue, thirtyDayBitcoinMove.metricValue, 'equivalent observation intervals must calculate the same return');

const ohlcvResponse = { data: { attributes: { ohlcv_list: [[(day(-1) / 1000), 1, 2, 0.5, 1.5, 10], [(day(0) / 1000), 1.5, 2, 1, 1.8, 20]] } } };
assert.equal(normalizeOhlcv(ohlcvResponse, { timeframe: 'day', endMs: day(0) }).length, 1, 'unfinished current daily candle must be excluded');

const bitcoinCandidate = movementAnalysis.candidates.find((candidate) => candidate.ruleId === 'bitcoin-move');
assert.ok(bitcoinCandidate);
assert.throws(() => generateCard({ ...bitcoinCandidate, evidence: { ...bitcoinCandidate.evidence, assetId: 'ethereum' } }, { period: '3d' }), /asset ID does not match/u);
assert.equal(new Set(movementAnalysis.disabledRules.map((rule) => rule.id)).size, 6, 'the six documented disabled rules remain explicit');

console.log(`Engine tests passed: ${movementAnalysis.candidates.length} synthetic candidates, ${poolAnalysis.candidates.length} pool candidates.`);
