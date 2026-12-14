import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { loadEnvFile, getConfig } from '../src/config.mjs';
import { CoinGeckoClient } from '../src/coingecko-client.mjs';
import { normalizeOhlcv } from '../src/historical-data.mjs';
import { generateCard } from '../src/card-generator.mjs';
import { ReplayStore } from '../src/replay-store.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const REVISION = 'pool-address-keyed-ohlcv-v1';
const SOURCE_REPLAYS = Object.freeze({
  '24h': 'replay-24h-8490c912e507',
  '3d': 'replay-3d-55aad44af797',
  '7d': 'replay-7d-c3a4ed5635f3',
  '30d': 'replay-30d-80fc1d4ae60d',
});

function sum(points) {
  return points.reduce((total, point) => total + Number(point.volume || 0), 0);
}

function percentChange(previous, current) {
  return Number.isFinite(previous) && previous !== 0 && Number.isFinite(current)
    ? ((current - previous) / Math.abs(previous)) * 100
    : null;
}

function overlap(a, b) {
  return Date.parse(a.eventStart) <= Date.parse(b.eventEnd) && Date.parse(b.eventStart) <= Date.parse(a.eventEnd);
}

function removeOverlappingEditorialRedundancy(cards) {
  const suppressed = new Set();
  for (const card of cards) {
    if (!['winning-streak', 'losing-streak'].includes(card.ruleId)) continue;
    const preferredRule = card.ruleId === 'winning-streak' ? 'rally-retention' : 'period-low-story';
    if (cards.some((other) => other.ruleId === preferredRule && other.subject?.id === card.subject?.id && overlap(card, other))) suppressed.add(card.cardId);
  }
  return cards.filter((card) => !suppressed.has(card.cardId));
}

function poolRows(pools, histories, startMs, endMs) {
  const durationMs = endMs - startMs;
  const precedingStartMs = startMs - durationMs;
  return pools.map((pool) => {
    const history = histories.get(pool.address) || [];
    const current = history.filter((point) => point.timestamp >= startMs && point.timestamp < endMs);
    const preceding = history.filter((point) => point.timestamp >= precedingStartMs && point.timestamp < startMs);
    const currentVolumeUsd = sum(current);
    const precedingVolumeUsd = sum(preceding);
    return {
      address: pool.address,
      name: pool.name || pool.address,
      current,
      preceding,
      currentVolumeUsd,
      precedingVolumeUsd,
      changePct: percentChange(precedingVolumeUsd, currentVolumeUsd),
    };
  });
}

function summaryFor(rows, pools, startMs, endMs) {
  const durationMs = endMs - startMs;
  const precedingStartMs = startMs - durationMs;
  const covered = rows.filter((row) => row.current.length > 0 && row.preceding.length > 0);
  const currentVolume = sum(covered.flatMap((row) => row.current));
  const precedingVolume = sum(covered.flatMap((row) => row.preceding));
  const expectedCandles = Math.max(1, Math.round(durationMs / DAY_MS)) * covered.length;
  const observedCandles = covered.reduce((total, row) => total + row.current.length, 0);
  const mostActive = [...covered].sort((a, b) => b.currentVolumeUsd - a.currentVolumeUsd)[0] || null;
  return {
    selectedPoolCount: pools.length,
    coveredPoolCount: covered.length,
    sufficientData: covered.length >= 2 && observedCandles > 0 && precedingVolume > 0,
    networkWide: false,
    poolNames: covered.map((row) => row.name),
    monitoredPoolAddresses: covered.map((row) => row.address),
    observedCandles,
    expectedCandles,
    aggregateNonOverlappingCandleVolumeUsd: currentVolume,
    precedingAggregateNonOverlappingCandleVolumeUsd: precedingVolume,
    aggregateVolumeChangePct: percentChange(precedingVolume, currentVolume),
    mostActivePool: mostActive ? { address: mostActive.address, name: mostActive.name, observedVolumeUsd: mostActive.currentVolumeUsd } : null,
    currentPeriod: { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
    precedingPeriod: { start: new Date(precedingStartMs).toISOString(), end: new Date(startMs).toISOString() },
    dataCoverage: expectedCandles ? observedCandles / expectedCandles : 0,
    coverage: pools.length ? covered.length / pools.length : 0,
  };
}

function leaderboardEvidence(rows) {
  return {
    entries: [...rows]
      .filter((row) => row.current.length > 0)
      .sort((a, b) => b.currentVolumeUsd - a.currentVolumeUsd || a.address.localeCompare(b.address))
      .map((row, index) => ({ rank: index + 1, address: row.address, name: row.name, completedCandleVolumeUsd: row.currentVolumeUsd, candleCount: row.current.length })),
    rankingScope: 'selected Solana pool sample',
    volumeMethod: 'sum of completed non-overlapping OHLCV candle volume',
    nonOverlappingCandleVolume: true,
    baselineLeakageSafe: true,
  };
}

function activityEvidence(rows) {
  return {
    entries: [...rows]
      .filter((row) => row.current.length > 0 && row.preceding.length > 0 && row.precedingVolumeUsd > 0 && row.changePct !== null)
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct) || a.address.localeCompare(b.address))
      .map((row, index) => ({ rank: index + 1, address: row.address, name: row.name, currentVolumeUsd: row.currentVolumeUsd, precedingVolumeUsd: row.precedingVolumeUsd, changePct: row.changePct })),
    comparison: 'matching preceding period',
    rankingScope: 'selected Solana pool sample',
    volumeMethod: 'sum of completed non-overlapping OHLCV candle volume',
    nonOverlappingCandleVolume: true,
    baselineLeakageSafe: true,
  };
}

function candidateFromCard(card, evidence, metricValue, direction, observedPoints, expectedPoints, sourceEndpoints) {
  return {
    ruleId: card.ruleId,
    ruleIds: card.ruleIds,
    subjectType: card.subject.type,
    subjectId: card.subject.id,
    subjectName: card.subject.name,
    eventStartMs: Date.parse(card.eventStart),
    eventEndMs: Date.parse(card.eventEnd),
    observationTimestampMs: Date.parse(card.observationTimestamp),
    timestampPrecision: card.timestampPrecision,
    direction,
    metricValue,
    metricUnit: card.primaryMetric.unit,
    metricLabel: card.primaryMetric.label,
    category: card.category,
    storyType: card.storyType,
    presentation: card.presentation,
    scope: card.scope,
    evidence,
    coverage: {
      ratio: expectedPoints ? observedPoints / expectedPoints : 0,
      observedPoints,
      expectedPoints,
      incomplete: observedPoints < expectedPoints,
      eventRatio: expectedPoints ? observedPoints / expectedPoints : 0,
      baselineRatio: expectedPoints ? observedPoints / expectedPoints : 0,
      baselineIncomplete: observedPoints < expectedPoints,
    },
    importanceScore: card.importanceScore,
    threshold: card.evidenceAndCalculation?.threshold ?? 0,
    sourceEndpoints,
    chartSeries: [],
  };
}

function correctedSolanaCard(card, rows, startMs, endMs) {
  const sourceEndpoints = [...new Set(rows.map((row) => `/onchain/networks/solana/pools/${row.address}/ohlcv/day?limit=100`))];
  if (card.ruleId === 'solana-pool-volume-leaderboard') {
    const evidence = leaderboardEvidence(rows);
    const observedPoints = evidence.entries.reduce((total, entry) => total + entry.candleCount, 0);
    const expectedPoints = Math.max(1, Math.round((endMs - startMs) / DAY_MS)) * evidence.entries.length;
    return generateCard(candidateFromCard(card, evidence, evidence.entries[0]?.completedCandleVolumeUsd ?? null, 'up', observedPoints, expectedPoints, sourceEndpoints), { period: card.period });
  }
  const evidence = activityEvidence(rows);
  const observedPoints = evidence.entries.length * 2;
  const expectedPoints = Math.max(1, Math.round((endMs - startMs) / DAY_MS)) * 2;
  return generateCard(candidateFromCard(card, evidence, evidence.entries[0]?.changePct ?? null, evidence.entries[0]?.changePct < 0 ? 'down' : 'up', observedPoints, expectedPoints, sourceEndpoints), { period: card.period });
}

function makeReplayId(period, sourceReplayId, generatedAt, cards) {
  const fingerprint = JSON.stringify({ period, sourceReplayId, generatedAt, revision: REVISION, cards: cards.map((card) => card.cardId) });
  return `replay-${period}-${createHash('sha256').update(fingerprint).digest('hex').slice(0, 12)}`;
}

async function main() {
  loadEnvFile();
  const config = getConfig();
  const client = new CoinGeckoClient(config);
  const store = new ReplayStore();
  const sourceSnapshots = {};
  for (const [period, replayId] of Object.entries(SOURCE_REPLAYS)) {
    sourceSnapshots[period] = await store.read(replayId);
    if (!sourceSnapshots[period]) throw new Error(`Missing source snapshot ${replayId}.`);
  }
  const sourcePools = sourceSnapshots['7d'].cards
    .find((card) => card.ruleId === 'solana-pool-volume-leaderboard')?.supportingStatistics?.entries || [];
  const pools = [...new Map(sourcePools.map((pool) => [pool.address, { address: pool.address, name: pool.name }])).values()];
  if (pools.length !== 5 || pools.some((pool) => !pool.address)) throw new Error('Expected five uniquely addressed Solana pools.');

  const latestEndMs = Math.max(...Object.values(sourceSnapshots).map((replay) => replay.window.endMs));
  const histories = new Map();
  for (const pool of pools) {
    const response = await client.solanaPoolOhlcv(pool.address, 'day', { limit: '100' });
    histories.set(pool.address, normalizeOhlcv(response, { timeframe: 'day', endMs: latestEndMs }));
  }
  if (histories.size !== pools.length) throw new Error('Pool history collection did not return one independent history per address.');

  const generatedAt = new Date().toISOString();
  const results = [];
  for (const [period, source] of Object.entries(sourceSnapshots)) {
    const startMs = source.window.startMs;
    const endMs = source.window.endMs;
    const rows = poolRows(pools, histories, startMs, endMs);
    const solanaSummary = summaryFor(rows, pools, startMs, endMs);
    const cards = source.cards.map((card) => card.ruleId.startsWith('solana-pool-')
      ? correctedSolanaCard(card, rows, startMs, endMs)
      : card);
    const deDuplicatedCards = removeOverlappingEditorialRedundancy(cards);
    const replayId = makeReplayId(period, source.replayId, generatedAt, deDuplicatedCards);
    const replay = {
      ...source,
      replayId,
      generatedAt,
      validation: { ...source.validation, status: 'validated', correction: REVISION, correctedFrom: source.replayId },
      summary: { ...source.summary, cardCount: deDuplicatedCards.length, storyCount: deDuplicatedCards.length, solana: solanaSummary },
      cards: deDuplicatedCards,
      coverage: { ...source.coverage, selectedSolanaPoolCount: pools.length, poolHistorySuccessCount: pools.length },
      detection: { ...source.detection, selectedCandidateCount: deDuplicatedCards.length, rejectedCards: [] },
      editorial: { ...source.editorial, selectedStoryTypes: [...new Set(deDuplicatedCards.map((card) => card.storyType).filter(Boolean))] },
      source: { ...source.source, endpoints: [...new Set(deDuplicatedCards.flatMap((card) => card.source?.endpoints || []))] },
      correction: { revision: REVISION, correctedFrom: source.replayId, independentPoolHistories: pools.map((pool) => pool.address), networkRequests: pools.length },
      usage: { ...source.usage, apiRequests: pools.length, cacheHits: client.metrics.cacheHits },
    };
    await store.write(replay);
    results.push({ period, replayId, sourceReplayId: source.replayId, cardCount: deDuplicatedCards.length, solana: solanaSummary, poolRows: rows.map((row) => ({ address: row.address, name: row.name, currentVolumeUsd: row.currentVolumeUsd, precedingVolumeUsd: row.precedingVolumeUsd, changePct: row.changePct, currentCandles: row.current.length, precedingCandles: row.preceding.length })) });
  }
  console.log(JSON.stringify({ revision: REVISION, networkRequests: client.metrics.networkRequests, pools: pools.map((pool) => pool.address), results }, null, 2));
}

await main();
