import { createHash } from 'node:crypto';
import { HistoricalDataCollector } from './historical-data.mjs';
import { aggregateToUtcDays, percentChange, valueAtOrBefore, analyzeDataset } from './detection-engine.mjs';
import { createWindow, getPeriod } from './periods.mjs';
import { RULE_REGISTRY } from './detection-rules.mjs';
import { generateCard } from './card-generator.mjs';
import { EDITORIAL_CRITERIA } from './editorial-registry.mjs';
import { isServableReplay } from './replay-store.mjs';
import { consumerDescription, consumerHeadline } from './editorial-copy.mjs';

function selectedSeries(series, window) {
  const normalized = window.granularity === 'daily' ? aggregateToUtcDays(series || []) : [...(series || [])];
  return normalized.filter((point) => point.timestamp <= window.endMs);
}

function periodReturn(series, window) {
  const normalized = selectedSeries(series, window);
  const start = valueAtOrBefore(normalized, window.startMs);
  const end = valueAtOrBefore(normalized, window.endMs);
  if (!start || !end) return { value: null, start: null, end: null, coverage: 0 };
  const observedDuration = Math.max(0, end.timestamp - start.timestamp);
  const coverage = Math.min(1, observedDuration / Math.max(window.endMs - window.startMs, 1));
  return { value: percentChange(start.value, end.value), start: start.timestamp, end: end.timestamp, coverage };
}

function coinReturn(dataset, id, window) {
  const coin = (dataset.coins || []).find((item) => item.id === id);
  return periodReturn(coin?.history?.prices, window);
}

function marketReturn(dataset, window) {
  const series = window.granularity === 'hourly' ? dataset.global?.hourly?.marketCap : dataset.global?.daily?.marketCap;
  return periodReturn(series, window);
}

function poolSummary(dataset, window) {
  const key = window.granularity === 'hourly' ? 'hour' : 'day';
  const intervalMs = window.granularity === 'hourly' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const durationMs = window.endMs - window.startMs;
  const precedingStartMs = window.startMs - durationMs;
  const pools = dataset.solana?.selectedPools || [];
  const observed = pools.map((pool) => {
    const candles = (pool.history?.[key] || []).filter((point) => point.timestamp >= window.startMs && point.timestamp < window.endMs);
    const precedingCandles = (pool.history?.[key] || []).filter((point) => point.timestamp >= precedingStartMs && point.timestamp < window.startMs);
    return {
      poolId: pool.address,
      name: pool.name,
      candles,
      precedingCandles,
      volume: candles.reduce((sum, point) => sum + point.volume, 0),
      precedingVolume: precedingCandles.reduce((sum, point) => sum + point.volume, 0),
    };
  });
  // Only compare pools observed in both equivalent periods. This prevents the
  // membership denominator from changing between the current and baseline
  // volume totals.
  const covered = observed.filter((pool) => pool.candles.length > 0 && pool.precedingCandles.length > 0);
  const currentVolume = covered.reduce((sum, pool) => sum + pool.volume, 0);
  const precedingVolume = covered.reduce((sum, pool) => sum + pool.precedingVolume, 0);
  const expectedCandles = Math.max(1, Math.round(durationMs / intervalMs)) * covered.length;
  const observedCandles = covered.reduce((sum, pool) => sum + pool.candles.length, 0);
  const mostActive = [...covered].sort((a, b) => b.volume - a.volume)[0] || null;
  return {
    selectedPoolCount: pools.length,
    coveredPoolCount: covered.length,
    sufficientData: covered.length >= 2 && observedCandles > 0 && precedingVolume > 0,
    networkWide: false,
    poolNames: covered.map((pool) => pool.name || pool.poolId),
    monitoredPoolAddresses: covered.map((pool) => pool.poolId),
    observedCandles,
    expectedCandles,
    aggregateNonOverlappingCandleVolumeUsd: currentVolume,
    precedingAggregateNonOverlappingCandleVolumeUsd: precedingVolume,
    aggregateVolumeChangePct: percentChange(precedingVolume, currentVolume),
    mostActivePool: mostActive ? { address: mostActive.poolId, name: mostActive.name || mostActive.poolId, observedVolumeUsd: mostActive.volume } : null,
    currentPeriod: { start: new Date(window.startMs).toISOString(), end: new Date(window.endMs).toISOString() },
    precedingPeriod: { start: new Date(precedingStartMs).toISOString(), end: new Date(window.startMs).toISOString() },
    dataCoverage: expectedCandles ? observedCandles / expectedCandles : 0,
    coverage: pools.length ? covered.length / pools.length : 0,
  };
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

function prepareReplayForServing(replay) {
  if (!replay?.window || !Array.isArray(replay.cards)) return replay;
  const startMs = Number(replay.window.startMs ?? Date.parse(replay.window.start));
  const endMs = Number(replay.window.endMs ?? Date.parse(replay.window.end));
  const boundaryCards = replay.cards.filter((card) => {
    const eventStartMs = Date.parse(card.eventStart);
    const eventEndMs = Date.parse(card.eventEnd);
    const observationMs = Date.parse(card.observationTimestamp);
    return Number.isFinite(eventStartMs) && Number.isFinite(eventEndMs) && Number.isFinite(observationMs)
      && eventStartMs >= startMs && eventEndMs <= endMs && observationMs >= startMs && observationMs <= endMs;
  });
  const cards = boundaryCards.map((card) => {
    const headline = consumerHeadline(card);
    const description = consumerDescription(card) || card.description || card.explanation || headline;
    return headline === card.headline && description === card.description
      ? card
      : { ...card, headline, description, explanation: description, shareTitle: headline, shareDescription: description };
  });
  const boundaryFiltered = cards.length !== replay.cards.length;
  const copyChanged = cards.some((card, index) => card !== replay.cards[index]);
  if (!boundaryFiltered && !copyChanged) return replay;
  return {
    ...replay,
    ...(boundaryFiltered ? {
      validation: {
        ...replay.validation,
        status: 'sanitized',
        originalStatus: replay.validation?.status || 'unknown',
        boundaryFilteredCards: replay.cards.length - cards.length,
      },
      summary: { ...replay.summary, cardCount: cards.length },
      detection: { ...replay.detection, selectedCandidateCount: cards.length },
    } : {}),
    cards,
  };
}

export class ReplayService {
  constructor({ client, config, store }) {
    this.client = client;
    this.config = config;
    this.store = store;
    this.collector = new HistoricalDataCollector(client, config);
    this.datasetPromise = null;
    this.datasetGeneratedAtMs = 0;
    this.generationInFlight = new Map();
  }

  async collectDataset({ force = false } = {}) {
    if (force || !this.datasetPromise || Date.now() - this.datasetGeneratedAtMs > this.config.replaySnapshotTtlMs) {
      this.datasetGeneratedAtMs = Date.now();
      this.datasetPromise = this.collector.collect(this.datasetGeneratedAtMs).catch((error) => {
        this.datasetPromise = null;
        throw error;
      });
    }
    return this.datasetPromise;
  }

  async generate(periodKey, { force = false } = {}) {
    const period = getPeriod(periodKey).key;
    if (!force) {
      const existing = await this.store.latestForPeriod(period);
      if (existing && Date.now() - Date.parse(existing.generatedAt) <= this.config.replaySnapshotTtlMs) return prepareReplayForServing(existing);
    }
    if (this.generationInFlight.has(period)) return this.generationInFlight.get(period);
    const promise = this.generateFresh(period, { forceSnapshot: force && !this.datasetPromise }).finally(() => this.generationInFlight.delete(period));
    this.generationInFlight.set(period, promise);
    return promise;
  }

  async generateFresh(period, { forceSnapshot = false } = {}) {
    const startedAt = Date.now();
    const dataset = await this.collectDataset({ force: forceSnapshot });
    const window = createWindow(period, dataset.observationEndMs);
    const analysis = analyzeDataset(dataset, window);
    const rejectedCards = [];
    const cards = [];
    for (const candidate of analysis.selectedCandidates) {
      try {
        cards.push(generateCard(candidate, { period }));
      } catch (error) {
        rejectedCards.push({ ruleId: candidate.ruleId, subjectId: candidate.subjectId, eventEndMs: candidate.eventEndMs, reason: error?.message || 'card validation failed' });
      }
    }
    const replayFingerprint = JSON.stringify({ period, end: window.endMs, cards: cards.map((card) => card.cardId) });
    const replayId = `replay-${period}-${createHash('sha256').update(replayFingerprint).digest('hex').slice(0, 12)}`;
    const generatedAt = new Date().toISOString();
    const replay = {
      replayId,
      phase: 2,
      schemaVersion: '2.1',
      validation: { status: 'validated', rejectedCards },
      generatedAt,
      period,
      periodLabel: getPeriod(period).label,
      window: {
        start: new Date(window.startMs).toISOString(),
        end: new Date(window.endMs).toISOString(),
        startMs: window.startMs,
        endMs: window.endMs,
        granularity: window.granularity,
      },
      summary: {
        marketReturn: marketReturn(dataset, window),
        majorReturns: {
          bitcoin: coinReturn(dataset, 'bitcoin', window),
          ethereum: coinReturn(dataset, 'ethereum', window),
          solana: coinReturn(dataset, 'solana', window),
        },
        cardCount: cards.length,
        storyCount: cards.length,
        solana: poolSummary(dataset, window),
      },
      cards,
      coverage: {
        discoveryUniverseCount: dataset.discovery?.universeCount || 0,
        detailedShortlistCount: dataset.discovery?.shortlistCount || 0,
        coinHistorySuccessCount: dataset.coverage?.coinHistorySuccessCount || 0,
        selectedSolanaPoolCount: dataset.solana?.selectedPools?.length || 0,
        poolHistorySuccessCount: dataset.coverage?.poolHistorySuccessCount || 0,
        currentDiscoveryIsNotHistorical: true,
        historicalCategoryMembershipAvailable: Boolean(dataset.sectors?.historicalMembershipAvailable),
        historicalNetworkWideSolanaActivityAvailable: Boolean(dataset.solana?.historicalNetworkWideActivityAvailable),
        collectionErrors: dataset.coverage?.errors || [],
      },
      detection: {
        candidateCount: analysis.candidates.length,
        mergedCandidateCount: analysis.mergedCandidates.length,
        selectedCandidateCount: analysis.selectedCandidates.length,
        enabledRuleCount: RULE_REGISTRY.filter((rule) => rule.enabled).length,
        enabledEditorialCriterionCount: EDITORIAL_CRITERIA.filter((criterion) => criterion.enabled).length,
        disabledRules: analysis.disabledRules,
        rejectedCards,
      },
      editorial: {
        registryVersion: '1.0',
        criteria: EDITORIAL_CRITERIA,
        enabledCriteria: EDITORIAL_CRITERIA.filter((criterion) => criterion.enabled).map((criterion) => criterion.id),
        disabledCriteria: EDITORIAL_CRITERIA.filter((criterion) => !criterion.enabled).map((criterion) => ({ id: criterion.id, number: criterion.number, label: criterion.label, limitations: criterion.limitations })),
        selectedStoryTypes: [...new Set(cards.map((card) => card.storyType).filter(Boolean))],
      },
      source: {
        provider: 'CoinGecko',
        currency: 'usd',
        endpoints: unique(analysis.selectedCandidates.flatMap((candidate) => candidate.sourceEndpoints || [])),
        currentDiscoveryIsNotHistorical: true,
        selectedSolanaPoolsAreNotNetworkWide: true,
      },
      usage: {
        apiRequests: dataset.usage?.networkRequests || 0,
        cacheHits: dataset.usage?.cacheHits || 0,
        collectionLatencyMs: dataset.usage?.latencyMs || null,
        generationLatencyMs: Date.now() - startedAt,
      },
    };
    return this.store.write(replay);
  }

  async getOrGenerate(periodKey) {
    return this.generate(periodKey);
  }

  async getById(replayId) {
    const replay = await this.store.read(replayId);
    return isServableReplay(replay) ? prepareReplayForServing(replay) : null;
  }

  async getCard(replayId, cardId) {
    const replay = await this.getById(replayId);
    return replay ? replay.cards.find((card) => card.cardId === cardId) || null : null;
  }
}
