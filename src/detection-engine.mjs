import { getRule, RULE_REGISTRY } from './detection-rules.mjs';
import { isWithinWindow, utcDayStart } from './periods.mjs';
import { discoverEditorialStories } from './editorial-discovery.mjs';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CORE_IDS = new Set(['bitcoin', 'ethereum', 'solana']);
const ASSET_RULE_IDS = Object.freeze({
  'bitcoin-move': 'bitcoin',
  'ethereum-move': 'ethereum',
  'solana-move': 'solana',
});

// These detectors remain available for diagnostics and historical comparison,
// but they are routine alert primitives rather than finished editorial stories.
// The editorial discovery layer replaces them with scoped comparisons, trends,
// and dated relationships before cards are selected for a replay.
const EDITORIAL_REPLACED_RULES = new Set([
  'global-significant-rally',
  'global-significant-selloff',
  'market-volatility',
  'broad-rally-participation',
  'broad-selloff-participation',
  'global-volume-anomaly',
  'reported-volume-2x',
  'reported-volume-4x',
  'rising-volume-rising-price',
  'rising-volume-falling-price',
  'high-volume-flat-price',
  'price-move-low-volume',
  'market-cap-growth',
  'token-rallies-against-market',
  'token-declines-against-market',
  'sustained-price-rally',
  'ethereum-outperforms-btc',
  'solana-outperforms-btc-eth',
  'bitcoin-move',
  'ethereum-move',
  'solana-move',
  'exceptional-price-gain',
  'exceptional-price-decline',
  'major-period-extreme',
  'recovery-from-period-low',
  'collapse-from-period-high',
  'solana-pool-volume-increase',
  'solana-pool-volume-decline',
  'solana-pool-exceptional-activity',
  'solana-ecosystem-outperformance',
]);

function clamp(value, min = 0, max = 1) {
  return Math.min(Math.max(value, min), max);
}

export function percentChange(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function median(values) {
  const usable = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!usable.length) return null;
  const middle = Math.floor(usable.length / 2);
  return usable.length % 2 ? usable[middle] : (usable[middle - 1] + usable[middle]) / 2;
}

export function standardDeviation(values) {
  const usable = values.filter(Number.isFinite);
  if (usable.length < 2) return 0;
  const average = usable.reduce((sum, value) => sum + value, 0) / usable.length;
  return Math.sqrt(usable.reduce((sum, value) => sum + (value - average) ** 2, 0) / usable.length);
}

export function valueAtOrBefore(series, timestamp) {
  let result = null;
  for (const point of series || []) {
    if (point.timestamp > timestamp) break;
    result = point;
  }
  return result;
}

export function leakageSafeBaseline(series, timestamp, count = 14) {
  return (series || [])
    .filter((point) => point.timestamp < timestamp && Number.isFinite(point.value))
    .slice(-count)
    .map((point) => point.value);
}

export function aggregateToUtcDays(series = []) {
  const byDay = new Map();
  for (const point of series) {
    if (!Number.isFinite(point.timestamp) || !Number.isFinite(point.value)) continue;
    byDay.set(utcDayStart(point.timestamp), { timestamp: utcDayStart(point.timestamp), value: point.value });
  }
  return [...byDay.values()].sort((a, b) => a.timestamp - b.timestamp);
}

function seriesForWindow(series, window) {
  const normalized = window.granularity === 'daily' ? aggregateToUtcDays(series) : [...(series || [])];
  return normalized.filter((point) => point.timestamp <= window.endMs);
}

function pointsInWindow(series, window) {
  return seriesForWindow(series, window).filter((point) => isWithinWindow(point.timestamp, window));
}

function seriesSlice(series, startMs, endMs, maxPoints = 24) {
  const points = (series || []).filter((point) => point.timestamp >= startMs && point.timestamp <= endMs);
  if (points.length <= maxPoints) return points;
  const step = (points.length - 1) / (maxPoints - 1);
  return Array.from({ length: maxPoints }, (_, index) => points[Math.round(index * step)]);
}

function selectedGlobalSeries(dataset, window, key) {
  const source = window.granularity === 'hourly' ? dataset.global?.hourly?.[key] : dataset.global?.daily?.[key];
  return seriesForWindow(source || [], window);
}

function selectedCoinSeries(coin, window, key) {
  return seriesForWindow(coin?.history?.[key] || [], window);
}

function findPreviousPoint(series, timestamp) {
  let previous = null;
  for (const point of series || []) {
    if (point.timestamp >= timestamp) break;
    previous = point;
  }
  return previous;
}

function alignReturn(series, timestamp) {
  const current = valueAtOrBefore(series, timestamp);
  const previous = current ? findPreviousPoint(series, current.timestamp) : null;
  const change = previous && current ? percentChange(previous.value, current.value) : null;
  return { current, previous, change };
}

function eligibleCoins(dataset, { includeStable = false } = {}) {
  return (dataset.coins || []).filter((coin) => coin.history?.prices?.length > 1 && (includeStable || (!coin.isStableLike && !coin.isWrappedLike)));
}

function subjectName(coin) {
  return coin?.name || coin?.symbol?.toUpperCase() || coin?.id || 'Asset';
}

function sourceEndpointsFor(candidate) {
  if (candidate.subjectType === 'global') return ['/global/market_cap_chart'];
  if (candidate.subjectType === 'pool') return ['/onchain/networks/solana/pools/{address}/ohlcv/{timeframe}'];
  if (candidate.subjectType === 'sector') return ['/coins/categories'];
  return [`/coins/${candidate.subjectId}/market_chart/range`];
}

function historicalAlignedValue(coin, window, key, timestamp) {
  return valueAtOrBefore(selectedCoinSeries(coin, window, key), timestamp)?.value ?? null;
}

function recoveryEvidence(anchor, pivot, current, mode) {
  if (![anchor, pivot, current].every(Number.isFinite)) return null;
  if (mode === 'recovery') {
    const declinePct = percentChange(anchor, pivot);
    const priceIncreaseFromLowPct = percentChange(pivot, current);
    const returnFromAnchorPct = percentChange(anchor, current);
    const recoveryFractionOfLosses = (current - pivot) / (anchor - pivot);
    if (declinePct === null || priceIncreaseFromLowPct === null || returnFromAnchorPct === null || !Number.isFinite(recoveryFractionOfLosses)) return null;
    return { declinePct, priceIncreaseFromLowPct, returnFromAnchorPct, recoveryFractionOfLosses, recoveryFractionPct: recoveryFractionOfLosses * 100 };
  }
  const rallyPct = percentChange(anchor, pivot);
  const priceDeclineFromPeakPct = percentChange(pivot, current);
  const returnFromAnchorPct = percentChange(anchor, current);
  const surrenderFractionOfGains = (pivot - current) / (pivot - anchor);
  if (rallyPct === null || priceDeclineFromPeakPct === null || returnFromAnchorPct === null || !Number.isFinite(surrenderFractionOfGains)) return null;
  return { rallyPct, priceDeclineFromPeakPct, returnFromAnchorPct, surrenderFractionOfGains, surrenderFractionPct: surrenderFractionOfGains * 100 };
}

function createCandidate(rule, data) {
  const magnitude = Number.isFinite(data.magnitude) ? data.magnitude : Math.abs(data.metricValue || 0);
  const threshold = Number.isFinite(data.threshold) && data.threshold > 0 ? data.threshold : 1;
  const unusualness = Number.isFinite(data.unusualness) ? data.unusualness : clamp(magnitude / threshold);
  const coverage = Number.isFinite(data.coverage) ? clamp(data.coverage) : 1;
  const eventCoverage = Number.isFinite(data.eventCoverage) ? clamp(data.eventCoverage) : 1;
  const baselineCoverage = Number.isFinite(data.baselineCoverage) ? clamp(data.baselineCoverage) : 1;
  const evidenceQuality = Number.isFinite(data.evidenceQuality) ? clamp(data.evidenceQuality) : Math.min(eventCoverage, baselineCoverage);
  const importanceInputs = {
    magnitude: clamp(magnitude / threshold),
    marketRelevance: clamp(data.marketRelevance ?? (CORE_IDS.has(data.subjectId) ? 0.9 : data.subjectType === 'global' ? 1 : data.subjectType === 'pool' ? 0.55 : 0.6)),
    unusualness: clamp(unusualness),
    breadth: clamp(data.breadth ?? coverage),
    evidenceQuality,
  };
  const score = Object.entries(importanceInputs).reduce((sum, [key, value]) => sum + value * rule.importance[key], 0);

  const minimumCoverage = Number.isFinite(data.minimumCoverage) ? clamp(data.minimumCoverage) : 0.8;
  if (coverage < minimumCoverage || eventCoverage < 0.8 || baselineCoverage < 0.8 || evidenceQuality <= 0) return null;
  if (![data.eventStartMs, data.eventEndMs || data.eventStartMs, data.observationTimestampMs || data.eventEndMs || data.eventStartMs].every(Number.isFinite)) return null;
  return {
    ruleId: rule.id,
    ruleIds: [rule.id],
    category: rule.category,
    subjectType: data.subjectType || 'coin',
    subjectId: data.subjectId || null,
    subjectName: data.subjectName || data.subjectId || 'Market',
    deduplicationGroup: rule.deduplicationGroup,
    eventStartMs: data.eventStartMs,
    eventEndMs: data.eventEndMs || data.eventStartMs,
    observationTimestampMs: data.observationTimestampMs || data.eventEndMs || data.eventStartMs,
    timestampPrecision: data.timestampPrecision || 'hour',
    direction: data.direction || null,
    metricValue: data.metricValue ?? null,
    metricUnit: data.metricUnit || 'percent',
    metricLabel: data.metricLabel || 'change',
    threshold,
    explanation: data.explanation || rule.condition,
    reportingTemplate: data.reportingTemplate || null,
    evidence: data.evidence || {},
    chartSeries: data.chartSeries || [],
    coverage: {
      ratio: coverage,
      observedPoints: data.observedPoints ?? null,
      expectedPoints: data.expectedPoints ?? null,
      incomplete: coverage < 0.8,
      eventRatio: eventCoverage,
      baselineRatio: baselineCoverage,
      baselineIncomplete: baselineCoverage < 0.8,
    },
    importanceInputs,
    importanceScore: score,
    sourceEndpoints: data.sourceEndpoints || sourceEndpointsFor({ subjectType: data.subjectType || 'coin', subjectId: data.subjectId }),
  };
}

function globalDirectionCandidates(dataset, window, rule) {
  const direction = rule.id.includes('rally') ? 'up' : 'down';
  const series = selectedGlobalSeries(dataset, window, 'marketCap');
  const threshold = window.granularity === 'hourly' ? rule.thresholds.hourlyPct : rule.thresholds.dailyPct;
  const candidates = [];
  for (let index = 1; index < series.length; index += 1) {
    const current = series[index];
    if (!isWithinWindow(current.timestamp, window)) continue;
    const previous = series[index - 1];
    const change = percentChange(previous.value, current.value);
    if (change === null || (direction === 'up' ? change < threshold : change > -threshold)) continue;
    const magnitude = Math.abs(change);
    candidates.push(createCandidate(rule, {
      subjectType: 'global',
      subjectId: 'global-market',
      subjectName: 'Global crypto market',
      eventStartMs: previous.timestamp,
      eventEndMs: current.timestamp,
      observationTimestampMs: current.timestamp,
      timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day',
      direction,
      metricValue: change,
      metricUnit: 'percent',
      metricLabel: 'market-cap change',
      magnitude,
      threshold,
      evidence: { previousMarketCap: previous.value, currentMarketCap: current.value, changePct: change, baselineLeakageSafe: true },
      chartSeries: seriesSlice(series, previous.timestamp, current.timestamp),
      observedPoints: 2,
      expectedPoints: 2,
      coverage: 1,
    }));
  }
  return candidates.filter(Boolean);
}

function recoveryOrReversalCandidates(dataset, window, rule) {
  const direction = rule.id.includes('recovery') ? 'recovery' : 'reversal';
  const series = selectedGlobalSeries(dataset, window, 'marketCap');
  const qualifyingMove = direction === 'recovery' ? -rule.thresholds.declinePct : rule.thresholds.rallyPct;
  const candidates = [];
  for (let index = 2; index < series.length; index += 1) {
    const first = series[index - 2];
    const pivot = series[index - 1];
    const current = series[index];
    if (!isWithinWindow(current.timestamp, window) || first.timestamp < window.startMs) continue;
    const metrics = recoveryEvidence(first.value, pivot.value, current.value, direction);
    if (!metrics) continue;
    const qualifies = direction === 'recovery'
      ? metrics.declinePct <= qualifyingMove && current.value > pivot.value && metrics.recoveryFractionOfLosses >= rule.thresholds.recoveryFraction
      : metrics.rallyPct >= qualifyingMove && current.value < pivot.value && metrics.surrenderFractionOfGains >= rule.thresholds.reversalFraction;
    if (!qualifies) continue;
    candidates.push(createCandidate(rule, {
      subjectType: 'global',
      subjectId: 'global-market',
      subjectName: 'Global crypto market',
      eventStartMs: first.timestamp,
      eventEndMs: current.timestamp,
      observationTimestampMs: current.timestamp,
      timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day',
      direction,
      metricValue: direction === 'recovery' ? metrics.recoveryFractionPct : metrics.surrenderFractionPct,
      metricLabel: direction === 'recovery' ? 'loss recovered' : 'gain surrendered',
      magnitude: direction === 'recovery' ? metrics.recoveryFractionPct : metrics.surrenderFractionPct,
      threshold: Math.abs(qualifyingMove),
      evidence: { anchorMarketCap: first.value, pivotMarketCap: pivot.value, currentMarketCap: current.value, anchorTimestamp: first.timestamp, pivotTimestamp: pivot.timestamp, currentTimestamp: current.timestamp, ...metrics, baselineLeakageSafe: true },
      chartSeries: seriesSlice(series, first.timestamp, current.timestamp),
      observedPoints: 3,
      expectedPoints: 3,
      coverage: 1,
    }));
  }
  return candidates.filter(Boolean);
}

function volumeAnomalyCandidates(dataset, window, rule, global = false) {
  const subjects = global
    ? [{ id: 'global-market', name: 'Global crypto market', type: 'global', series: selectedGlobalSeries(dataset, window, 'volume') }]
    : eligibleCoins(dataset).map((coin) => ({ id: coin.id, name: subjectName(coin), type: 'coin', series: selectedCoinSeries(coin, window, 'volumes') }));
  const candidates = [];
  for (const subject of subjects) {
    for (const point of pointsInWindow(subject.series, window)) {
      const baseline = leakageSafeBaseline(subject.series, point.timestamp, window.granularity === 'hourly' ? 24 : 14);
      const baselineValue = median(baseline);
      if (baseline.length < 4 || !baselineValue || baselineValue <= 0) continue;
      const ratio = point.value / baselineValue;
      if (ratio < rule.thresholds.baselineMultiple) continue;
      candidates.push(createCandidate(rule, {
        subjectType: subject.type,
        subjectId: subject.id,
        subjectName: subject.name,
        eventStartMs: findPreviousPoint(subject.series, point.timestamp)?.timestamp || point.timestamp,
        eventEndMs: point.timestamp,
        observationTimestampMs: point.timestamp,
        timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day',
        direction: 'up',
        metricValue: ratio,
        metricUnit: 'multiple',
        metricLabel: 'reported volume baseline multiple',
        magnitude: ratio,
        threshold: rule.thresholds.baselineMultiple,
        unusualness: clamp((ratio - 1) / Math.max(rule.thresholds.baselineMultiple, 1)),
        evidence: { reportedVolume: point.value, baselineVolume: baselineValue, baselineObservations: baseline.length, baselineLeakageSafe: true },
        chartSeries: seriesSlice(subject.series, Math.max(window.startMs, point.timestamp - 7 * DAY_MS), point.timestamp),
        observedPoints: baseline.length + 1,
        expectedPoints: baseline.length + 1,
        coverage: 1,
      }));
    }
  }
  return candidates.filter(Boolean);
}

function breadthCandidates(dataset, window, rule) {
  const coins = eligibleCoins(dataset);
  const seriesByCoin = coins.map((coin) => ({ coin, series: selectedCoinSeries(coin, window, 'prices') }));
  const timestamps = [...new Set(seriesByCoin.flatMap(({ series }) => series.filter((point) => isWithinWindow(point.timestamp, window)).map((point) => point.timestamp)))].sort((a, b) => a - b);
  const direction = rule.id.includes('rally') ? 'up' : 'down';
  const candidates = [];
  for (const timestamp of timestamps) {
    let rising = 0;
    let falling = 0;
    let covered = 0;
    for (const { series } of seriesByCoin) {
      const current = valueAtOrBefore(series, timestamp);
      const previous = current ? findPreviousPoint(series, current.timestamp) : null;
      const change = previous && current ? percentChange(previous.value, current.value) : null;
      if (change === null) continue;
      covered += 1;
      if (change > 0) rising += 1;
      if (change < 0) falling += 1;
    }
    if (covered < rule.thresholds.minimumAssets) continue;
    const matching = direction === 'up' ? rising : falling;
    const participation = (matching / covered) * 100;
    if (participation < rule.thresholds.participationPct) continue;
    candidates.push(createCandidate(rule, {
      subjectType: 'global',
      subjectId: 'tracked-assets',
      subjectName: 'Covered tracked assets',
      eventStartMs: timestamp - (window.granularity === 'hourly' ? HOUR_MS : DAY_MS),
      eventEndMs: timestamp,
      observationTimestampMs: timestamp,
      timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day',
      direction,
      metricValue: participation,
      metricUnit: 'percent',
      metricLabel: 'participation',
      magnitude: participation,
      threshold: rule.thresholds.participationPct,
      breadth: participation / 100,
      evidence: { rising, falling, coveredAssets: covered, participationPct: participation, baselineLeakageSafe: true },
      observedPoints: covered,
      expectedPoints: coins.length,
      coverage: covered / Math.max(coins.length, 1),
      minimumCoverage: 0.5,
    }));
  }
  return candidates.filter(Boolean);
}

function volatilityCandidates(dataset, window, rule) {
  const coins = eligibleCoins(dataset);
  const seriesByCoin = coins.map((coin) => ({ coin, series: selectedCoinSeries(coin, window, 'prices') }));
  const timestamps = [...new Set(seriesByCoin.flatMap(({ series }) => series.filter((point) => isWithinWindow(point.timestamp, window)).map((point) => point.timestamp)))].sort((a, b) => a - b);
  const candidates = [];
  for (const timestamp of timestamps) {
    const returns = [];
    for (const { series } of seriesByCoin) {
      const current = valueAtOrBefore(series, timestamp);
      const previous = current ? findPreviousPoint(series, current.timestamp) : null;
      const change = previous && current ? percentChange(previous.value, current.value) : null;
      if (change !== null) returns.push(change);
    }
    if (returns.length < rule.thresholds.minimumAssets) continue;
    const priorReturns = [];
    for (const { series } of seriesByCoin) {
      const current = valueAtOrBefore(series, timestamp - (window.granularity === 'hourly' ? HOUR_MS : DAY_MS));
      const previous = current ? findPreviousPoint(series, current.timestamp) : null;
      const change = previous && current ? percentChange(previous.value, current.value) : null;
      if (change !== null) priorReturns.push(change);
    }
    const currentSpread = standardDeviation(returns);
    const baselineSpread = standardDeviation(priorReturns);
    if (!baselineSpread || currentSpread < baselineSpread * rule.thresholds.standardDeviationMultiple) continue;
    candidates.push(createCandidate(rule, {
      subjectType: 'global', subjectId: 'tracked-assets', subjectName: 'Covered tracked assets',
      eventStartMs: timestamp - (window.granularity === 'hourly' ? HOUR_MS : DAY_MS), eventEndMs: timestamp, observationTimestampMs: timestamp,
      timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', metricValue: currentSpread, metricUnit: 'percentage-points', metricLabel: 'return dispersion', magnitude: currentSpread,
      threshold: Math.max(baselineSpread, 0.01), unusualness: currentSpread / baselineSpread, evidence: { currentSpread, baselineSpread, coveredAssets: returns.length, baselineLeakageSafe: true }, observedPoints: returns.length, expectedPoints: coins.length, coverage: returns.length / Math.max(coins.length, 1), minimumCoverage: 0.5,
    }));
  }
  return candidates.filter(Boolean);
}

function coinDirectionCandidates(dataset, window, rule, { major = false } = {}) {
  const requiredAssetId = ASSET_RULE_IDS[rule.id];
  const coins = major
    ? eligibleCoins(dataset).filter((coin) => requiredAssetId ? coin.id === requiredAssetId : CORE_IDS.has(coin.id))
    : eligibleCoins(dataset);
  const directions = major ? ['up', 'down'] : [rule.id.includes('decline') ? 'down' : 'up'];
  const threshold = window.granularity === 'hourly' ? rule.thresholds.hourlyPct : rule.thresholds.dailyPct;
  const candidates = [];
  for (const coin of coins) {
    const series = selectedCoinSeries(coin, window, 'prices');
    for (let index = 1; index < series.length; index += 1) {
      const current = series[index];
      if (!isWithinWindow(current.timestamp, window)) continue;
      const previous = series[index - 1];
      const change = percentChange(previous.value, current.value);
      if (change === null) continue;
      for (const direction of directions) {
        if (direction === 'up' ? change < threshold : change > -threshold) continue;
        candidates.push(createCandidate(rule, {
          subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: previous.timestamp, eventEndMs: current.timestamp, observationTimestampMs: current.timestamp,
          timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction, metricValue: change, metricUnit: 'percent', metricLabel: 'price change', magnitude: Math.abs(change), threshold,
          marketRelevance: CORE_IDS.has(coin.id) ? 0.9 : 0.6, evidence: {
            assetId: coin.id,
            previousPrice: previous.value,
            currentPrice: current.value,
            changePct: change,
            historicalMarketCapUsd: historicalAlignedValue(coin, window, 'marketCaps', current.timestamp),
            historicalReportedVolumeUsd: historicalAlignedValue(coin, window, 'volumes', current.timestamp),
            baselineLeakageSafe: true,
          }, chartSeries: seriesSlice(series, previous.timestamp, current.timestamp), observedPoints: 2, expectedPoints: 2, coverage: 1,
        }));
      }
    }
  }
  return candidates.filter(Boolean);
}

function relativeMajorCandidates(dataset, window, rule) {
  const byId = new Map(dataset.coins.map((coin) => [coin.id, coin]));
  const ids = rule.id.includes('ethereum') ? ['ethereum', 'bitcoin'] : ['solana', 'bitcoin', 'ethereum'];
  if (ids.some((id) => !byId.get(id)?.history?.prices?.length)) return [];
  const baseSeries = selectedGlobalSeries(dataset, window, 'marketCap');
  const candidates = [];
  const leadId = ids[0];
  const leadSeries = selectedCoinSeries(byId.get(leadId), window, 'prices');
  for (const point of pointsInWindow(leadSeries, window)) {
    const leadReturn = alignReturn(leadSeries, point.timestamp).change;
    if (leadReturn === null) continue;
    const comparisonReturns = ids.slice(1).map((id) => alignReturn(selectedCoinSeries(byId.get(id), window, 'prices'), point.timestamp).change).filter((value) => value !== null);
    if (comparisonReturns.length !== ids.length - 1) continue;
    const spread = Math.min(...comparisonReturns.map((value) => leadReturn - value));
    if (spread < rule.thresholds.spreadPctPoints) continue;
    const marketReturn = alignReturn(baseSeries, point.timestamp).change;
    candidates.push(createCandidate(rule, {
      subjectType: 'coin', subjectId: leadId, subjectName: subjectName(byId.get(leadId)), eventStartMs: findPreviousPoint(leadSeries, point.timestamp)?.timestamp || point.timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp,
      timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: 'up', metricValue: spread, metricUnit: 'percentage-points', metricLabel: 'outperformance', magnitude: spread, threshold: rule.thresholds.spreadPctPoints, marketRelevance: 0.9,
      evidence: { leadReturnPct: leadReturn, comparisonReturnsPct: comparisonReturns, marketReturnPct: marketReturn, baselineLeakageSafe: true }, observedPoints: ids.length, expectedPoints: ids.length, coverage: 1,
    }));
  }
  return candidates.filter(Boolean);
}

function coinRecoveryCandidates(dataset, window, rule) {
  const direction = rule.id.includes('recovery') ? 'recovery' : 'reversal';
  const candidates = [];
  for (const coin of eligibleCoins(dataset).filter((item) => CORE_IDS.has(item.id))) {
    const series = selectedCoinSeries(coin, window, 'prices');
    for (let index = 2; index < series.length; index += 1) {
      const first = series[index - 2]; const pivot = series[index - 1]; const current = series[index];
      if (!isWithinWindow(current.timestamp, window) || first.timestamp < window.startMs) continue;
      const metrics = recoveryEvidence(first.value, pivot.value, current.value, direction);
      if (!metrics) continue;
      const qualifies = direction === 'recovery'
        ? metrics.declinePct <= -rule.thresholds.declinePct && current.value > pivot.value && metrics.recoveryFractionOfLosses >= rule.thresholds.recoveryFraction
        : metrics.rallyPct >= rule.thresholds.rallyPct && current.value < pivot.value && metrics.surrenderFractionOfGains >= rule.thresholds.reversalFraction;
      if (!qualifies) continue;
      const fraction = direction === 'recovery' ? metrics.recoveryFractionPct : metrics.surrenderFractionPct;
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: first.timestamp, eventEndMs: current.timestamp, observationTimestampMs: current.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction, metricValue: fraction, metricLabel: direction === 'recovery' ? 'loss recovered' : 'gain surrendered', magnitude: fraction, threshold: rule.thresholds.declinePct || rule.thresholds.rallyPct, marketRelevance: 0.9, evidence: { assetId: coin.id, anchorPrice: first.value, pivotPrice: pivot.value, currentPrice: current.value, anchorTimestamp: first.timestamp, pivotTimestamp: pivot.timestamp, currentTimestamp: current.timestamp, ...metrics, baselineLeakageSafe: true }, chartSeries: seriesSlice(series, first.timestamp, current.timestamp), observedPoints: 3, expectedPoints: 3, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function majorPeriodExtremeCandidates(dataset, window, rule) {
  const candidates = [];
  for (const coin of eligibleCoins(dataset).filter((item) => CORE_IDS.has(item.id))) {
    const series = selectedCoinSeries(coin, window, 'prices');
    const inWindow = pointsInWindow(series, window);
    for (const point of inWindow) {
      const pastPoints = inWindow.filter((candidate) => candidate.timestamp < point.timestamp);
      const past = pastPoints.map((candidate) => candidate.value);
      if (past.length < 3) continue;
      const highPoint = pastPoints.reduce((best, candidate) => candidate.value > best.value ? candidate : best, pastPoints[0]);
      const lowPoint = pastPoints.reduce((best, candidate) => candidate.value < best.value ? candidate : best, pastPoints[0]);
      const high = highPoint.value; const low = lowPoint.value;
      const highBreak = point.value > high * (1 + rule.thresholds.breakoutPct / 100);
      const lowBreak = point.value < low * (1 - rule.thresholds.breakoutPct / 100);
      if (!highBreak && !lowBreak) continue;
      const direction = highBreak ? 'high' : 'low';
      const metric = highBreak ? percentChange(high, point.value) : percentChange(low, point.value);
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: pastPoints[0].timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction, metricValue: metric, metricLabel: `period ${direction} break`, magnitude: Math.abs(metric || 0), threshold: rule.thresholds.breakoutPct, marketRelevance: 0.9, evidence: { precedingHigh: high, precedingHighTimestamp: highPoint.timestamp, precedingLow: low, precedingLowTimestamp: lowPoint.timestamp, currentPrice: point.value, currentTimestamp: point.timestamp, baselineLeakageSafe: true }, chartSeries: seriesSlice(inWindow, pastPoints[0].timestamp, point.timestamp), observedPoints: past.length + 1, expectedPoints: past.length + 1, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function coinRelativeCandidates(dataset, window, rule) {
  const globalSeries = selectedGlobalSeries(dataset, window, 'marketCap');
  const candidates = [];
  for (const coin of eligibleCoins(dataset)) {
    const series = selectedCoinSeries(coin, window, 'prices');
    for (const point of pointsInWindow(series, window)) {
      const coinReturn = alignReturn(series, point.timestamp).change;
      const marketReturn = alignReturn(globalSeries, point.timestamp).change;
      if (coinReturn === null || marketReturn === null) continue;
      const spread = coinReturn - marketReturn;
      const isValid = rule.id.includes('rallies') ? coinReturn > 0 && marketReturn < 0 && spread >= rule.thresholds.relativeSpreadPctPoints : coinReturn < 0 && marketReturn > 0 && -spread >= rule.thresholds.relativeSpreadPctPoints;
      if (!isValid) continue;
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: findPreviousPoint(series, point.timestamp)?.timestamp || point.timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: coinReturn > 0 ? 'up' : 'down', metricValue: Math.abs(spread), metricUnit: 'percentage-points', metricLabel: 'relative spread', magnitude: Math.abs(spread), threshold: rule.thresholds.relativeSpreadPctPoints, evidence: { coinReturnPct: coinReturn, marketReturnPct: marketReturn, baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function marketCapCandidates(dataset, window, rule) {
  const threshold = window.granularity === 'hourly' ? rule.thresholds.hourlyPct : rule.thresholds.dailyPct;
  const candidates = [];
  for (const coin of eligibleCoins(dataset)) {
    const series = selectedCoinSeries(coin, window, 'marketCaps');
    for (let index = 1; index < series.length; index += 1) {
      const current = series[index]; if (!isWithinWindow(current.timestamp, window)) continue;
      const previous = series[index - 1]; const change = percentChange(previous.value, current.value);
      if (change === null || change < threshold) continue;
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: previous.timestamp, eventEndMs: current.timestamp, observationTimestampMs: current.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: 'up', metricValue: change, metricLabel: 'market-cap change', magnitude: change, threshold, evidence: { previousMarketCap: previous.value, currentMarketCap: current.value, changePct: change, baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function sustainedTrendCandidates(dataset, window, rule) {
  const threshold = window.granularity === 'hourly' ? rule.thresholds.hourlyPct : rule.thresholds.dailyPct;
  const candidates = [];
  for (const coin of eligibleCoins(dataset)) {
    const series = selectedCoinSeries(coin, window, 'prices');
    for (let index = rule.thresholds.observations; index < series.length; index += 1) {
      const points = series.slice(index - rule.thresholds.observations, index + 1);
      if (points.at(-1).timestamp < window.startMs) continue;
      const changes = points.slice(1).map((point, offset) => percentChange(points[offset].value, point.value));
      if (changes.length !== rule.thresholds.observations || changes.some((change) => change === null || change < threshold)) continue;
      const cumulative = percentChange(points[0].value, points.at(-1).value);
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: points[0].timestamp, eventEndMs: points.at(-1).timestamp, observationTimestampMs: points.at(-1).timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: 'up', metricValue: cumulative, metricLabel: 'cumulative sustained return', magnitude: Math.abs(cumulative || 0), threshold: threshold * rule.thresholds.observations, evidence: { intervalChangesPct: changes, cumulativeReturnPct: cumulative, baselineLeakageSafe: true }, chartSeries: points, observedPoints: points.length, expectedPoints: points.length, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function periodExtremeRecoveryCandidates(dataset, window, rule, collapse = false) {
  const candidates = [];
  for (const coin of eligibleCoins(dataset)) {
    const series = selectedCoinSeries(coin, window, 'prices');
    const inWindow = pointsInWindow(series, window);
    if (inWindow.length < 3) continue;
    for (let index = 2; index < inWindow.length; index += 1) {
      const point = inWindow[index];
      const observedBefore = inWindow.slice(0, index);
      const anchorPoint = observedBefore[0];
      const extremePoint = collapse
        ? observedBefore.reduce((best, candidate) => candidate.value > best.value ? candidate : best, observedBefore[0])
        : observedBefore.reduce((best, candidate) => candidate.value < best.value ? candidate : best, observedBefore[0]);
      if (extremePoint.timestamp <= anchorPoint.timestamp) continue;
      const metrics = recoveryEvidence(anchorPoint.value, extremePoint.value, point.value, collapse ? 'reversal' : 'recovery');
      if (!metrics) continue;
      const fraction = collapse ? metrics.surrenderFractionOfGains : metrics.recoveryFractionOfLosses;
      const qualifies = collapse
        ? metrics.rallyPct >= rule.thresholds.rallyPct && point.value < extremePoint.value && fraction >= rule.thresholds.collapseFraction
        : metrics.declinePct <= -rule.thresholds.declinePct && point.value > extremePoint.value && fraction >= rule.thresholds.recoveryFraction;
      if (!qualifies) continue;
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: anchorPoint.timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: collapse ? 'down' : 'up', metricValue: fraction * 100, metricLabel: collapse ? 'gain surrendered' : 'loss recovered', magnitude: fraction * 100, threshold: rule.thresholds[collapse ? 'rallyPct' : 'declinePct'], evidence: { assetId: coin.id, anchorPrice: anchorPoint.value, extremePrice: extremePoint.value, currentPrice: point.value, anchorTimestamp: anchorPoint.timestamp, extremeTimestamp: extremePoint.timestamp, currentTimestamp: point.timestamp, ...metrics, baselineObservations: observedBefore.length, baselineCoverage: 1, baselineLeakageSafe: true }, chartSeries: seriesSlice(inWindow, anchorPoint.timestamp, point.timestamp), observedPoints: 3, expectedPoints: 3, coverage: 1, baselineCoverage: 1 }));
      break;
    }
  }
  return candidates.filter(Boolean);
}

function volumeWithPriceCandidates(dataset, window, rule) {
  const candidates = [];
  for (const coin of eligibleCoins(dataset)) {
    const prices = selectedCoinSeries(coin, window, 'prices');
    const volumes = selectedCoinSeries(coin, window, 'volumes');
    for (const point of pointsInWindow(prices, window)) {
      const previousPrice = findPreviousPoint(prices, point.timestamp);
      const volume = valueAtOrBefore(volumes, point.timestamp);
      if (!previousPrice || !volume) continue;
      const priceChange = percentChange(previousPrice.value, point.value);
      const baseline = leakageSafeBaseline(volumes, volume.timestamp, window.granularity === 'hourly' ? 24 : 14);
      const baselineValue = median(baseline);
      if (priceChange === null || !baselineValue || baseline.length < 4) continue;
      const ratio = volume.value / baselineValue;
      const isFlat = Math.abs(priceChange) <= (rule.thresholds.flatPricePct || -1);
      const directionMatch = rule.id.includes('rising-volume-rising-price') ? priceChange >= rule.thresholds.minimumPriceMovePct : rule.id.includes('rising-volume-falling-price') ? priceChange <= -rule.thresholds.minimumPriceMovePct : isFlat && ratio >= rule.thresholds.baselineMultiple;
      if (rule.id === 'high-volume-flat-price' && !directionMatch) continue;
      if (rule.id !== 'high-volume-flat-price' && (!directionMatch || ratio < rule.thresholds.baselineMultiple)) continue;
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: previousPrice.timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: priceChange >= 0 ? 'up' : 'down', metricValue: ratio, metricUnit: 'multiple', metricLabel: 'reported volume baseline multiple', magnitude: ratio, threshold: rule.thresholds.baselineMultiple, evidence: { priceChangePct: priceChange, reportedVolume: volume.value, baselineVolume: baselineValue, baselineObservations: baseline.length, baselineLeakageSafe: true }, chartSeries: seriesSlice(prices, previousPrice.timestamp, point.timestamp), observedPoints: baseline.length + 2, expectedPoints: baseline.length + 2, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function lowVolumeMovementCandidates(dataset, window, rule) {
  const candidates = [];
  for (const coin of eligibleCoins(dataset)) {
    const prices = selectedCoinSeries(coin, window, 'prices'); const volumes = selectedCoinSeries(coin, window, 'volumes');
    for (const point of pointsInWindow(prices, window)) {
      const previous = findPreviousPoint(prices, point.timestamp); const volume = valueAtOrBefore(volumes, point.timestamp);
      if (!previous || !volume) continue;
      const change = percentChange(previous.value, point.value); const baseline = median(leakageSafeBaseline(volumes, volume.timestamp, window.granularity === 'hourly' ? 24 : 14));
      if (change === null || baseline === null || baseline <= 0 || Math.abs(change) < rule.thresholds.minimumPriceMovePct || volume.value / baseline > rule.thresholds.maximumBaselineMultiple) continue;
      candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: coin.id, subjectName: subjectName(coin), eventStartMs: previous.timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: change > 0 ? 'up' : 'down', metricValue: change, metricLabel: 'price change', magnitude: Math.abs(change), threshold: rule.thresholds.minimumPriceMovePct, evidence: { priceChangePct: change, reportedVolume: volume.value, baselineVolume: baseline, baselineMultiple: volume.value / baseline, baselineLeakageSafe: true }, chartSeries: seriesSlice(prices, previous.timestamp, point.timestamp), observedPoints: 2, expectedPoints: 2, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function poolSeries(dataset, window) {
  const key = window.granularity === 'hourly' ? 'hour' : 'day';
  return (dataset.solana?.selectedPools || []).map((pool) => ({ pool, series: (pool.history?.[key] || [])
    .filter((point) => Number.isFinite(point.timestamp) && Number.isFinite(point.volume))
    .map((point) => ({ timestamp: point.timestamp, value: point.volume })) }));
}

function poolVolumeCandidates(dataset, window, rule) {
  const poolSeriesList = poolSeries(dataset, window).filter(({ series }) => series.length > 1);
  if (poolSeriesList.length < rule.thresholds.minimumPools) return [];
  const timestampSets = poolSeriesList.map(({ series }) => new Set(series.map((point) => point.timestamp)));
  const commonTimestamps = [...timestampSets[0]].filter((timestamp) => timestampSets.every((timestamps) => timestamps.has(timestamp))).sort((a, b) => a - b);
  if (commonTimestamps.length < 3) return [];
  const aggregate = commonTimestamps.map((timestamp) => ({
    timestamp,
    volume: poolSeriesList.reduce((sum, { series }) => sum + series.find((point) => point.timestamp === timestamp).value, 0),
    pools: poolSeriesList.length,
  }));
  const poolAddresses = poolSeriesList.map(({ pool }) => pool.address);
  const candidates = [];
  for (const point of aggregate) {
    if (!isWithinWindow(point.timestamp, window)) continue;
    const prior = aggregate.filter((candidate) => candidate.timestamp < point.timestamp).slice(-14);
    const baseline = median(prior.map((candidate) => candidate.volume));
    if (!baseline || prior.length < 2) continue;
    const ratio = point.volume / baseline;
    const increase = rule.id.includes('increase') && ratio >= rule.thresholds.baselineMultiple;
    const decline = rule.id.includes('decline') && ratio <= rule.thresholds.maximumBaselineMultiple;
    if (!increase && !decline) continue;
    candidates.push(createCandidate(rule, { subjectType: 'pool', subjectId: 'selected-solana-pools', subjectName: 'Monitored Solana pools', eventStartMs: prior.at(-1).timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: increase ? 'up' : 'down', metricValue: increase ? ratio : (1 - ratio) * 100, metricUnit: increase ? 'multiple' : 'percent', metricLabel: increase ? 'aggregate candle-volume baseline multiple' : 'aggregate candle-volume decline', magnitude: increase ? ratio : (1 - ratio) * 100, threshold: increase ? rule.thresholds.baselineMultiple : 50, marketRelevance: 0.55, evidence: { aggregateVolume: point.volume, baselineVolume: baseline, poolCount: point.pools, poolAddresses, nonOverlappingCandleVolume: true, baselineLeakageSafe: true }, observedPoints: prior.length + 1, expectedPoints: prior.length + 1, coverage: 1 }));
  }
  return candidates.filter(Boolean);
}

function poolExceptionalVolumeCandidates(dataset, window, rule) {
  const candidates = [];
  for (const { pool, series } of poolSeries(dataset, window)) {
    for (const point of series.filter((candidate) => isWithinWindow(candidate.timestamp, window))) {
      const baseline = median(leakageSafeBaseline(series, point.timestamp, 14));
      if (!baseline || baseline <= 0 || point.value / baseline < rule.thresholds.baselineMultiple) continue;
      candidates.push(createCandidate(rule, { subjectType: 'pool', subjectId: pool.address, subjectName: pool.name || 'Monitored Solana pool', eventStartMs: findPreviousPoint(series, point.timestamp)?.timestamp || point.timestamp, eventEndMs: point.timestamp, observationTimestampMs: point.timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: 'up', metricValue: point.value / baseline, metricUnit: 'multiple', metricLabel: 'candle-volume baseline multiple', magnitude: point.value / baseline, threshold: rule.thresholds.baselineMultiple, marketRelevance: 0.55, evidence: { candleVolume: point.value, baselineVolume: baseline, poolAddress: pool.address, nonOverlappingCandleVolume: true, baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1 }));
    }
  }
  return candidates.filter(Boolean);
}

function solanaEcosystemCandidates(dataset, window, rule) {
  const globalSeries = selectedGlobalSeries(dataset, window, 'marketCap');
  const coins = eligibleCoins(dataset).filter((coin) => dataset.discovery?.selectedSolanaCoins?.includes(coin.id));
  if (coins.length < rule.thresholds.minimumAssets) return [];
  const timestamps = [...new Set(coins.flatMap((coin) => pointsInWindow(selectedCoinSeries(coin, window, 'prices'), window).map((point) => point.timestamp)))].sort((a, b) => a - b);
  const candidates = [];
  for (const timestamp of timestamps) {
    const spreads = coins.map((coin) => {
      const coinReturn = alignReturn(selectedCoinSeries(coin, window, 'prices'), timestamp).change;
      const marketReturn = alignReturn(globalSeries, timestamp).change;
      return coinReturn !== null && marketReturn !== null ? coinReturn - marketReturn : null;
    }).filter((value) => value !== null);
    const qualifying = spreads.filter((spread) => spread >= rule.thresholds.spreadPctPoints);
    if (qualifying.length < rule.thresholds.minimumAssets) continue;
    candidates.push(createCandidate(rule, { subjectType: 'coin', subjectId: 'solana-ecosystem', subjectName: 'Selected Solana ecosystem assets', eventStartMs: timestamp - (window.granularity === 'hourly' ? HOUR_MS : DAY_MS), eventEndMs: timestamp, observationTimestampMs: timestamp, timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: 'up', metricValue: Math.min(...qualifying), metricUnit: 'percentage-points', metricLabel: 'minimum outperformance', magnitude: Math.min(...qualifying), threshold: rule.thresholds.spreadPctPoints, marketRelevance: 0.7, breadth: qualifying.length / Math.max(coins.length, 1), evidence: { qualifyingAssets: qualifying.length, coveredAssets: spreads.length, spreadsPctPoints: spreads, selectedSolanaCoins: coins.map((coin) => coin.id), baselineLeakageSafe: true }, observedPoints: spreads.length, expectedPoints: coins.length, coverage: spreads.length / Math.max(coins.length, 1) }));
  }
  return candidates.filter(Boolean);
}

function dispatchRule(rule, dataset, window) {
  switch (rule.detector) {
    case 'globalDirection': return globalDirectionCandidates(dataset, window, rule);
    case 'recoveryOrReversal': return recoveryOrReversalCandidates(dataset, window, rule);
    case 'volumeAnomaly': return volumeAnomalyCandidates(dataset, window, rule, rule.category === 'overall-market');
    case 'breadth': return breadthCandidates(dataset, window, rule);
    case 'volatility': return volatilityCandidates(dataset, window, rule);
    case 'majorMovement': return coinDirectionCandidates(dataset, window, rule, { major: true });
    case 'relativeMajor': return relativeMajorCandidates(dataset, window, rule);
    case 'coinRecoveryOrReversal': return coinRecoveryCandidates(dataset, window, rule);
    case 'periodExtreme': return majorPeriodExtremeCandidates(dataset, window, rule);
    case 'individualMovement': return coinDirectionCandidates(dataset, window, rule);
    case 'coinRelative': return coinRelativeCandidates(dataset, window, rule);
    case 'marketCapMovement': return marketCapCandidates(dataset, window, rule);
    case 'sustainedTrend': return sustainedTrendCandidates(dataset, window, rule);
    case 'periodRecovery': return periodExtremeRecoveryCandidates(dataset, window, rule);
    case 'periodCollapse': return periodExtremeRecoveryCandidates(dataset, window, rule, true);
    case 'volumeWithPrice': return volumeWithPriceCandidates(dataset, window, rule);
    case 'lowVolumeMovement': return lowVolumeMovementCandidates(dataset, window, rule);
    case 'poolVolume': return poolVolumeCandidates(dataset, window, rule);
    case 'poolExceptionalVolume': return poolExceptionalVolumeCandidates(dataset, window, rule);
    case 'solanaEcosystemRelative': return solanaEcosystemCandidates(dataset, window, rule);
    default: return [];
  }
}

function mergeCandidates(candidates, window) {
  const sorted = [...candidates]
    .filter((candidate) => Number.isFinite(candidate.eventStartMs) && Number.isFinite(candidate.eventEndMs) && Number.isFinite(candidate.observationTimestampMs))
    .sort((a, b) => a.eventStartMs - b.eventStartMs || b.importanceScore - a.importanceScore);
  const groups = new Map();
  const maxGap = window.granularity === 'hourly' ? HOUR_MS * 2 : DAY_MS * 2;
  for (const candidate of sorted) {
    const key = `${candidate.subjectType}:${candidate.subjectId}:${candidate.deduplicationGroup}`;
    const group = groups.get(key) || [];
    const previous = [...group].reverse().find((item) => item.direction === candidate.direction && candidate.eventStartMs <= item.eventEndMs + maxGap && candidate.eventEndMs >= item.eventStartMs - maxGap);
    if (!previous) {
      const copy = { ...candidate, ruleIds: [...candidate.ruleIds] };
      group.push(copy);
      groups.set(key, group);
      continue;
    }
    const primary = candidate.importanceScore > previous.importanceScore ? candidate : previous;
    Object.assign(previous, {
      ...primary,
      ruleIds: [...new Set([...previous.ruleIds, ...candidate.ruleIds])],
      importanceScore: Math.max(previous.importanceScore, candidate.importanceScore),
      importanceInputs: Object.fromEntries(Object.keys(previous.importanceInputs).map((name) => [name, Math.max(previous.importanceInputs[name], candidate.importanceInputs[name])])),
      evidence: { ...previous.evidence, ...(primary === previous ? {} : candidate.evidence), mergedEvidence: [...(previous.evidence.mergedEvidence || []), { ruleId: candidate.ruleId, metricValue: candidate.metricValue, metricUnit: candidate.metricUnit }] },
      chartSeries: candidate.chartSeries.length > previous.chartSeries.length ? candidate.chartSeries : previous.chartSeries,
    });
  }
  return [...groups.values()].flat();
}

function groupRelatedEvents(candidates) {
  const major = candidates.filter((candidate) => candidate.subjectType === 'coin' && ASSET_RULE_IDS[candidate.ruleId]);
  const grouped = new Map();
  for (const candidate of major) {
    const key = `${candidate.observationTimestampMs}:${candidate.direction}`;
    const members = grouped.get(key) || [];
    members.push(candidate);
    grouped.set(key, members);
  }
  const groupedIds = new Set();
  const related = [];
  for (const members of grouped.values()) {
    if (members.length < 2) continue;
    members.forEach((member) => groupedIds.add(member));
    const ordered = [...members].sort((a, b) => a.subjectName.localeCompare(b.subjectName));
    const changes = ordered.map((member) => ({ id: member.subjectId, name: member.subjectName, changePct: member.metricValue, previousPrice: member.evidence.previousPrice, currentPrice: member.evidence.currentPrice }));
    const minimumMove = Math.min(...changes.map((item) => Math.abs(item.changePct)));
    const primary = members.reduce((best, candidate) => candidate.importanceScore > best.importanceScore ? candidate : best, members[0]);
    related.push({
      ...primary,
      ruleId: primary.ruleId,
      ruleIds: [...new Set(members.flatMap((member) => member.ruleIds))],
      subjectType: 'group',
      subjectId: `major-assets-${primary.observationTimestampMs}-${primary.direction}`,
      subjectName: ordered.map((member) => member.subjectName).join(' and '),
      category: 'major-assets',
      reportingTemplate: '{subject} moved at least {metric}.',
      metricValue: minimumMove,
      metricUnit: 'percent',
      metricLabel: 'minimum major-asset price move',
      evidence: { relatedAssets: changes, commonEvent: true, baselineLeakageSafe: true },
      sourceEndpoints: [...new Set(members.flatMap((member) => member.sourceEndpoints || []))],
      importanceScore: Math.min(1, Math.max(...members.map((member) => member.importanceScore)) + 0.02),
    });
  }
  return [...candidates.filter((candidate) => !groupedIds.has(candidate)), ...related];
}

function dedupeRelatedCandidates(candidates) {
  const relatedRules = new Set(['recovery-from-period-low', 'collapse-from-period-high', 'major-period-extreme', 'major-recovery', 'major-surrenders-gains', 'exceptional-price-gain', 'exceptional-price-decline', 'bitcoin-move', 'ethereum-move', 'solana-move']);
  const groups = new Map();
  for (const candidate of candidates) {
    const sameDayVolatility = candidate.ruleId === 'market-volatility';
    if (!relatedRules.has(candidate.ruleId) && !sameDayVolatility) continue;
    const key = sameDayVolatility
      ? `volatility:${utcDayStart(candidate.observationTimestampMs)}`
      : `${candidate.subjectType}:${candidate.subjectId}:${candidate.observationTimestampMs}`;
    const members = groups.get(key) || [];
    members.push(candidate);
    groups.set(key, members);
  }
  const suppressed = new Set();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const volatilityGroup = members.every((candidate) => candidate.ruleId === 'market-volatility');
    if (!volatilityGroup && members.filter((candidate) => relatedRules.has(candidate.ruleId)).length < 2) continue;
    const keeper = members.reduce((best, candidate) => candidate.importanceScore > best.importanceScore ? candidate : best, members[0]);
    members.filter((candidate) => candidate !== keeper).forEach((candidate) => suppressed.add(candidate));
  }
  return candidates.filter((candidate) => !suppressed.has(candidate));
}

function overlapping(a, b) {
  return a.eventStartMs <= b.eventEndMs && b.eventStartMs <= a.eventEndMs;
}

function suppressOverlappingEditorialStories(candidates) {
  const bySubject = new Map();
  for (const candidate of candidates) {
    if (!['winning-streak', 'rally-retention', 'losing-streak', 'period-low-story'].includes(candidate.ruleId)) continue;
    const members = bySubject.get(candidate.subjectId) || [];
    members.push(candidate);
    bySubject.set(candidate.subjectId, members);
  }
  const suppressed = new Set();
  for (const members of bySubject.values()) {
    const retention = members.filter((candidate) => candidate.ruleId === 'rally-retention');
    const low = members.filter((candidate) => candidate.ruleId === 'period-low-story');
    for (const candidate of members) {
      if (candidate.ruleId === 'winning-streak' && retention.some((preferred) => overlapping(candidate, preferred))) suppressed.add(candidate);
      if (candidate.ruleId === 'losing-streak' && low.some((preferred) => overlapping(candidate, preferred))) suppressed.add(candidate);
    }
  }
  return candidates.filter((candidate) => !suppressed.has(candidate));
}

export function selectCandidates(candidates, maxCards, { maxCardsPerDay = Infinity } = {}) {
  const selected = [];
  const perSubject = new Map();
  const perCategory = new Map();
  const perDay = new Map();
  const perStoryFamily = new Map();
  const storyFamilyLimits = Object.freeze({
    'overall-market': 3,
    'performance-leaderboard': 4,
    'trading-activity': 3,
    'comparisons': 3,
    'developing-trends': 4,
    'significant-events': 3,
    'solana-ecosystem': 2,
  });
  const ranked = [...candidates].sort((a, b) => Number(Boolean(b.storyType)) - Number(Boolean(a.storyType)) || b.importanceScore - a.importanceScore || a.observationTimestampMs - b.observationTimestampMs || String(a.subjectId).localeCompare(String(b.subjectId)));
  for (const candidate of ranked) {
    const subjectCount = perSubject.get(candidate.subjectId) || 0;
    const categoryCount = perCategory.get(candidate.category) || 0;
    const day = utcDayStart(candidate.observationTimestampMs);
    const dayCount = perDay.get(day) || 0;
    const familyLimit = candidate.storyType ? storyFamilyLimits[candidate.category] : null;
    const familyCount = candidate.storyType ? (perStoryFamily.get(candidate.category) || 0) : 0;
    if (subjectCount >= 2 || categoryCount >= Math.max(4, Math.ceil(maxCards * 0.45))) continue;
    if (familyLimit && familyCount >= familyLimit) continue;
    if (!candidate.storyType && dayCount >= maxCardsPerDay) continue;
    selected.push(candidate);
    perSubject.set(candidate.subjectId, subjectCount + 1);
    perCategory.set(candidate.category, categoryCount + 1);
    perDay.set(day, dayCount + 1);
    if (candidate.storyType) perStoryFamily.set(candidate.category, familyCount + 1);
    if (selected.length >= maxCards) break;
  }
  const solanaCandidate = ranked.find((candidate) => (candidate.subjectType === 'pool' || candidate.category === 'solana-onchain') && !selected.includes(candidate));
  if (solanaCandidate && !selected.some((candidate) => candidate.subjectType === 'pool' || candidate.category === 'solana-onchain') && selected.length >= maxCards && solanaCandidate.importanceScore >= 0.45) {
    const replaceableIndex = selected.map((candidate, index) => ({ candidate, index })).filter(({ candidate }) => candidate.subjectType !== 'pool' && candidate.category !== 'solana-onchain').sort((a, b) => a.candidate.importanceScore - b.candidate.importanceScore)[0]?.index;
    if (replaceableIndex !== undefined) selected[replaceableIndex] = solanaCandidate;
  }
  return selected.sort((a, b) => a.observationTimestampMs - b.observationTimestampMs || a.eventEndMs - b.eventEndMs || String(a.category).localeCompare(String(b.category)) || String(a.subjectId).localeCompare(String(b.subjectId)));
}

export function analyzeDataset(dataset, window) {
  const candidates = [];
  for (const rule of RULE_REGISTRY) {
    if (!rule.enabled) continue;
    candidates.push(...dispatchRule(rule, dataset, window));
  }
  candidates.push(...discoverEditorialStories(dataset, window));
  const valid = candidates.filter((candidate) => candidate
    && candidate.eventStartMs >= window.startMs
    && candidate.eventStartMs <= candidate.eventEndMs
    && candidate.eventEndMs <= window.endMs
    && candidate.observationTimestampMs >= window.startMs
    && candidate.observationTimestampMs <= window.endMs);
  const selectionPool = valid.filter((candidate) => candidate.storyType || !EDITORIAL_REPLACED_RULES.has(candidate.ruleId));
  const merged = suppressOverlappingEditorialStories(dedupeRelatedCandidates(groupRelatedEvents(mergeCandidates(selectionPool, window))));
  const selected = selectCandidates(merged, window.maxCards, { maxCardsPerDay: window.maxCardsPerDay });
  return {
    window,
    candidates: valid,
    mergedCandidates: merged,
    selectedCandidates: selected,
    disabledRules: RULE_REGISTRY.filter((rule) => !rule.enabled).map((rule) => ({ id: rule.id, reason: rule.disabledReason })),
  };
}

export function getDetectionRule(ruleId) {
  return getRule(ruleId);
}
