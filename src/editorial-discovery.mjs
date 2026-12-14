import { getRule } from './detection-rules.mjs';
import { SOLANA_ECOSYSTEM_IDS } from './historical-data.mjs';
import { utcDayStart } from './periods.mjs';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CORE_IDS = new Set(['bitcoin', 'ethereum', 'solana']);

function finite(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function percentChange(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function average(values) {
  const usable = values.filter(Number.isFinite);
  return usable.length ? usable.reduce((sum, value) => sum + value, 0) / usable.length : null;
}

function median(values) {
  const usable = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!usable.length) return null;
  const middle = Math.floor(usable.length / 2);
  return usable.length % 2 ? usable[middle] : (usable[middle - 1] + usable[middle]) / 2;
}

function valueAtOrBefore(series, timestamp) {
  let result = null;
  for (const point of series || []) {
    if (point.timestamp > timestamp) break;
    result = point;
  }
  return result;
}

function aggregateToDays(series = []) {
  const byDay = new Map();
  for (const point of series) {
    if (!Number.isFinite(point.timestamp) || !Number.isFinite(point.value)) continue;
    byDay.set(utcDayStart(point.timestamp), { timestamp: utcDayStart(point.timestamp), value: point.value });
  }
  return [...byDay.values()].sort((a, b) => a.timestamp - b.timestamp);
}

function seriesFor(coin, key, window) {
  const source = coin?.history?.[key] || [];
  const normalized = window.granularity === 'daily' ? aggregateToDays(source) : [...source];
  return normalized.filter((point) => point.timestamp <= window.endMs).sort((a, b) => a.timestamp - b.timestamp);
}

function globalSeries(dataset, key, window) {
  const source = window.granularity === 'hourly' ? dataset.global?.hourly?.[key] : dataset.global?.daily?.[key];
  return (source || []).filter((point) => point.timestamp <= window.endMs).sort((a, b) => a.timestamp - b.timestamp);
}

function inWindow(series, window) {
  return (series || []).filter((point) => point.timestamp >= window.startMs && point.timestamp <= window.endMs);
}

function periodPair(series, window) {
  const start = valueAtOrBefore(series, window.startMs);
  const end = valueAtOrBefore(series, window.endMs);
  if (!start || !end || start.timestamp >= end.timestamp) return null;
  const coverage = Math.min(1, (end.timestamp - start.timestamp) / Math.max(window.endMs - window.startMs, 1));
  return { start, end, changePct: percentChange(start.value, end.value), coverage };
}

function periodReturn(coin, window, key = 'prices') {
  const pair = periodPair(seriesFor(coin, key, window), window);
  return pair?.changePct === null ? null : pair;
}

function subjectName(coin) {
  return coin?.name || coin?.symbol?.toUpperCase() || coin?.id || 'Asset';
}

function sourceEndpoints(subjectType = 'coin', subjectId = null) {
  if (subjectType === 'global') return ['/global/market_cap_chart'];
  if (subjectType === 'pool') return ['/onchain/networks/solana/pools/{address}/ohlcv/{timeframe}'];
  if (subjectId && !String(subjectId).includes('group')) return [`/coins/${subjectId}/market_chart/range`];
  return ['/coins/markets', '/coins/{id}/market_chart/range'];
}

function makeCandidate(ruleId, data) {
  const rule = getRule(ruleId);
  if (!rule) return null;
  const metricValue = finite(data.metricValue);
  const magnitude = finite(data.magnitude) ?? Math.abs(metricValue || 0);
  const threshold = Math.max(finite(data.threshold) || 1, 0.0001);
  const coverage = clamp(data.coverage ?? 1);
  const evidenceQuality = clamp(data.evidenceQuality ?? coverage);
  if (coverage < 0.8 || evidenceQuality <= 0) return null;
  if (![data.eventStartMs, data.eventEndMs, data.observationTimestampMs].every(Number.isFinite)) return null;
  const importanceInputs = {
    magnitude: clamp(magnitude / threshold),
    marketRelevance: clamp(data.marketRelevance ?? (data.subjectType === 'global' ? 1 : CORE_IDS.has(data.subjectId) ? 0.9 : data.subjectType === 'pool' ? 0.65 : 0.6)),
    unusualness: clamp(data.unusualness ?? magnitude / threshold),
    breadth: clamp(data.breadth ?? coverage),
    evidenceQuality,
  };
  const weights = { magnitude: 0.25, marketRelevance: 0.25, unusualness: 0.2, breadth: 0.15, evidenceQuality: 0.15 };
  const importanceScore = Object.entries(weights).reduce((sum, [key, weight]) => sum + importanceInputs[key] * weight, 0) + (data.storyType === 'period-overview' ? 0.18 : 0);
  return {
    ruleId,
    ruleIds: [ruleId],
    category: data.category || rule.category,
    subjectType: data.subjectType || 'coin',
    subjectId: data.subjectId || null,
    subjectName: data.subjectName || data.subjectId || 'Market',
    deduplicationGroup: data.deduplicationGroup || rule.deduplicationGroup,
    eventStartMs: data.eventStartMs,
    eventEndMs: data.eventEndMs,
    observationTimestampMs: data.observationTimestampMs,
    timestampPrecision: data.timestampPrecision || 'day',
    direction: data.direction || null,
    metricValue,
    metricUnit: data.metricUnit || 'percent',
    metricLabel: data.metricLabel || 'change',
    threshold,
    explanation: data.explanation || rule.condition,
    reportingTemplate: null,
    evidence: data.evidence || {},
    chartSeries: data.chartSeries || [],
    coverage: {
      ratio: coverage,
      observedPoints: data.observedPoints ?? null,
      expectedPoints: data.expectedPoints ?? null,
      incomplete: coverage < 0.8,
      eventRatio: coverage,
      baselineRatio: coverage,
      baselineIncomplete: coverage < 0.8,
    },
    importanceInputs,
    importanceScore,
    sourceEndpoints: data.sourceEndpoints || sourceEndpoints(data.subjectType, data.subjectId),
    storyType: data.storyType || ruleId,
    presentation: data.presentation || rule.presentation || 'comparison',
    scope: data.scope || 'monitored universe',
  };
}

function eligibleCoins(dataset) {
  return (dataset.coins || []).filter((coin) => !coin.isStableLike && !coin.isWrappedLike && coin.history?.prices?.length > 1);
}

function coinReturns(dataset, window) {
  return eligibleCoins(dataset).map((coin) => {
    const pair = periodReturn(coin, window);
    return pair?.changePct === null || !pair ? null : { coin, pair, changePct: pair.changePct };
  }).filter((item) => item && item.pair.coverage >= 0.8);
}

function globalReturn(dataset, window) {
  return periodPair(globalSeries(dataset, 'marketCap', window), window);
}

function periodVolume(coin, window) {
  const points = inWindow(seriesFor(coin, 'volumes', window), window).map((point) => point.value).filter(Number.isFinite);
  return { points, average: average(points), maximum: points.length ? Math.max(...points) : null };
}

function precedingVolume(coin, window) {
  const duration = window.endMs - window.startMs;
  const start = window.startMs - duration;
  const series = seriesFor(coin, 'volumes', window);
  const points = series.filter((point) => point.timestamp >= start && point.timestamp < window.startMs).map((point) => point.value).filter(Number.isFinite);
  return { points, average: average(points), maximum: points.length ? Math.max(...points) : null };
}

function volumeRows(dataset, window, coins = eligibleCoins(dataset)) {
  return coins.map((coin) => {
    const current = periodVolume(coin, window);
    const prior = precedingVolume(coin, window);
    return { coin, current, prior, changePct: current.average !== null && prior.average ? percentChange(prior.average, current.average) : null };
  }).filter((row) => row.current.average !== null);
}

function rankRows(dataset, window) {
  const rows = eligibleCoins(dataset).map((coin) => {
    const series = seriesFor(coin, 'marketCaps', window);
    const start = valueAtOrBefore(series, window.startMs);
    const end = valueAtOrBefore(series, window.endMs);
    return start && end ? { coin, start, end, return: percentChange(start.value, end.value) } : null;
  }).filter((row) => row && row.return !== null);
  if (rows.length < 5) return [];
  const startRanked = [...rows].sort((a, b) => b.start.value - a.start.value);
  const endRanked = [...rows].sort((a, b) => b.end.value - a.end.value);
  const startRanks = new Map(startRanked.map((row, index) => [row.coin.id, index + 1]));
  const endRanks = new Map(endRanked.map((row, index) => [row.coin.id, index + 1]));
  return rows.map((row) => ({ ...row, startRank: startRanks.get(row.coin.id), endRank: endRanks.get(row.coin.id), change: startRanks.get(row.coin.id) - endRanks.get(row.coin.id) }));
}

function makePeriodStory(dataset, window) {
  const market = globalReturn(dataset, window);
  const returns = coinReturns(dataset, window);
  if (!market && !returns.length) return null;
  const rising = returns.filter((row) => row.changePct > 0).length;
  const falling = returns.filter((row) => row.changePct < 0).length;
  const flat = returns.length - rising - falling;
  const majors = Object.fromEntries(['bitcoin', 'ethereum', 'solana'].map((id) => {
    const row = returns.find((item) => item.coin.id === id);
    return [id, row?.changePct ?? null];
  }));
  return makeCandidate('period-overview', {
    subjectType: 'global', subjectId: 'global-market', subjectName: 'Global crypto market', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs,
    timestampPrecision: window.granularity === 'hourly' ? 'hour' : 'day', direction: market?.changePct >= 0 ? 'up' : 'down', metricValue: market?.changePct ?? null, metricUnit: 'percent', metricLabel: 'period market-cap change', magnitude: Math.abs(market?.changePct || 0), threshold: 1,
    evidence: { marketReturnPct: market?.changePct ?? null, bitcoinReturnPct: majors.bitcoin, ethereumReturnPct: majors.ethereum, solanaReturnPct: majors.solana, rising, falling, flat, coveredAssets: returns.length, periodStart: window.startMs, periodEnd: window.endMs, baselineLeakageSafe: true },
    observedPoints: returns.length + (market ? 2 : 0), expectedPoints: returns.length + 2, coverage: market?.coverage || (returns.length ? 1 : 0), storyType: 'period-overview', presentation: 'market-overview', scope: 'global market plus monitored assets', marketRelevance: 1, breadth: returns.length ? Math.min(1, returns.length / 10) : 0.5,
  });
}

function makePerformanceStory(dataset, window, direction) {
  const rows = coinReturns(dataset, window).sort((a, b) => direction === 'up' ? b.changePct - a.changePct : a.changePct - b.changePct);
  const entries = rows.slice(0, 5).filter((row) => direction === 'up' ? row.changePct > 0 : row.changePct < 0).map((row, index) => ({ rank: index + 1, id: row.coin.id, name: subjectName(row.coin), changePct: row.changePct, marketCapRank: row.coin.rank ?? null }));
  if (entries.length < 2) return null;
  return makeCandidate(direction === 'up' ? 'period-performance-gainers' : 'period-performance-losers', {
    subjectType: 'group', subjectId: direction === 'up' ? 'period-gainers' : 'period-losers', subjectName: direction === 'up' ? 'Monitored-period gainers' : 'Monitored-period losers', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs,
    direction, metricValue: entries[0].changePct, metricUnit: 'percent', metricLabel: direction === 'up' ? 'largest monitored gain' : 'largest monitored decline', magnitude: Math.abs(entries[0].changePct), threshold: 5,
    evidence: { entries, coveredAssets: rows.length, rankingScope: 'monitored universe', periodStart: window.startMs, periodEnd: window.endMs, baselineLeakageSafe: true }, observedPoints: rows.length, expectedPoints: rows.length, coverage: Math.min(1, rows.length / 5), storyType: direction === 'up' ? 'period-performance-gainers' : 'period-performance-losers', presentation: 'leaderboard', scope: 'monitored universe', marketRelevance: 0.72, breadth: Math.min(1, rows.length / 10),
  });
}

function makeVolumeStories(dataset, window) {
  const rows = volumeRows(dataset, window).sort((a, b) => (b.current.average || 0) - (a.current.average || 0));
  const entries = rows.slice(0, 5).map((row, index) => ({ rank: index + 1, id: row.coin.id, name: subjectName(row.coin), averageReportedVolumeUsd: row.current.average, observations: row.current.points.length, priceChangePct: periodReturn(row.coin, window)?.changePct ?? null }));
  const stories = [];
  if (entries.length >= 2) {
    stories.push(makeCandidate('volume-leaderboard', { subjectType: 'group', subjectId: 'volume-leaders', subjectName: 'Monitored volume leaders', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'up', metricValue: entries[0].averageReportedVolumeUsd, metricUnit: 'usd', metricLabel: 'average reported volume', magnitude: 1, threshold: 1, evidence: { entries, rankingScope: 'monitored universe', volumeMethod: window.granularity === 'daily' ? 'average reported daily volume' : 'average reported volume observations', nonOverlappingCumulativeVolume: false, baselineLeakageSafe: true }, observedPoints: rows.reduce((sum, row) => sum + row.current.points.length, 0), expectedPoints: rows.reduce((sum, row) => sum + row.current.points.length, 0), coverage: Math.min(1, rows.length / 5), storyType: 'volume-leaderboard', presentation: 'leaderboard', scope: 'monitored universe' }));
  }
  const shifts = rows.filter((row) => row.changePct !== null).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const shiftEntries = shifts.slice(0, 5).map((row, index) => ({ rank: index + 1, id: row.coin.id, name: subjectName(row.coin), changePct: row.changePct, averageReportedVolumeUsd: row.current.average, precedingAverageReportedVolumeUsd: row.prior.average }));
  if (shiftEntries.length >= 2) stories.push(makeCandidate('volume-shift', { subjectType: 'group', subjectId: 'volume-shifts', subjectName: 'Monitored volume changes', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: shiftEntries[0].changePct >= 0 ? 'up' : 'down', metricValue: shiftEntries[0].changePct, metricUnit: 'percent', metricLabel: 'change in average reported volume', magnitude: Math.abs(shiftEntries[0].changePct), threshold: 10, evidence: { entries: shiftEntries, comparison: 'matching preceding period', volumeMethod: 'average reported volume observations', baselineLeakageSafe: true }, observedPoints: shiftEntries.length, expectedPoints: shiftEntries.length, coverage: Math.min(1, shifts.length / 5), storyType: 'volume-shift', presentation: 'leaderboard', scope: 'monitored universe' }));
  const dominance = volumeDominance(dataset, window);
  if (dominance) stories.push(dominance);
  return stories.filter(Boolean);
}

function volumeDominance(dataset, window) {
  const rows = volumeRows(dataset, window);
  const points = rows.flatMap((row) => row.current.points.map((value, index) => ({ timestamp: index, id: row.coin.id, name: subjectName(row.coin), value })));
  const observations = Math.max(...rows.map((row) => row.current.points.length), 0);
  if (rows.length < 3 || observations < 3) return null;
  const counts = new Map();
  for (let index = 0; index < observations; index += 1) {
    const ranked = rows.map((row) => ({ id: row.coin.id, name: subjectName(row.coin), value: row.current.points[index] })).filter((row) => Number.isFinite(row.value)).sort((a, b) => b.value - a.value).slice(0, 3);
    ranked.forEach((row) => counts.set(row.id, { ...row, count: (counts.get(row.id)?.count || 0) + 1 }));
  }
  const entries = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5).map((row, index) => ({ rank: index + 1, id: row.id, name: row.name, topThreeObservations: row.count, observations }));
  if (entries.length < 2) return null;
  return makeCandidate('volume-dominance', { subjectType: 'group', subjectId: 'consistent-volume-leaders', subjectName: 'Consistent volume leaders', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'up', metricValue: entries[0].topThreeObservations, metricUnit: 'observations', metricLabel: 'top-three appearances', magnitude: entries[0].topThreeObservations, threshold: observations, evidence: { entries, rankingScope: 'monitored universe', volumeMethod: 'reported volume rank per observation', baselineLeakageSafe: true }, observedPoints: observations, expectedPoints: observations, coverage: Math.min(1, rows.length / 5), storyType: 'volume-dominance', presentation: 'leaderboard', scope: 'monitored universe' });
}

function makeVolumeToMarketCapStory(dataset, window) {
  const rows = eligibleCoins(dataset).map((coin) => {
    const volumes = seriesFor(coin, 'volumes', window); const caps = seriesFor(coin, 'marketCaps', window);
    const ratios = inWindow(volumes, window).map((point) => { const cap = valueAtOrBefore(caps, point.timestamp)?.value; return cap > 0 ? { ratio: point.value / cap, volume: point.value, marketCap: cap } : null; }).filter(Boolean);
    if (!ratios.length) return null;
    const averageVolumeUsd = average(ratios.map((row) => row.volume));
    const averageMarketCapUsd = average(ratios.map((row) => row.marketCap));
    const ratio = averageMarketCapUsd > 0 ? averageVolumeUsd / averageMarketCapUsd : average(ratios.map((row) => row.ratio));
    return { coin, ratio, averageVolumeUsd, averageMarketCapUsd, observations: ratios.length };
  }).filter(Boolean).sort((a, b) => b.ratio - a.ratio);
  const entries = rows.slice(0, 5).map((row, index) => ({ rank: index + 1, id: row.coin.id, name: subjectName(row.coin), volumeToMarketCap: row.ratio, averageReportedVolumeUsd: row.averageVolumeUsd, averageMarketCapUsd: row.averageMarketCapUsd, observations: row.observations }));
  if (entries.length < 2) return null;
  return makeCandidate('volume-to-market-cap', { subjectType: 'group', subjectId: 'volume-market-cap-leaders', subjectName: 'High-volume monitored assets', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'up', metricValue: entries[0].volumeToMarketCap, metricUnit: 'multiple', metricLabel: 'volume-to-market-cap ratio', magnitude: entries[0].volumeToMarketCap, threshold: 0.1, evidence: { entries, ratioMethod: 'average reported volume divided by average market cap across aligned observations', rankingScope: 'monitored universe', baselineLeakageSafe: true }, observedPoints: rows.reduce((sum, row) => sum + row.observations, 0), expectedPoints: rows.reduce((sum, row) => sum + row.observations, 0), coverage: Math.min(1, rows.length / 5), storyType: 'volume-to-market-cap', presentation: 'comparison', scope: 'monitored universe' });
}

function makeVolumeRecordStory(dataset, window) {
  const rows = eligibleCoins(dataset).map((coin) => {
    const current = periodVolume(coin, window); const full = seriesFor(coin, 'volumes', window); const prior = full.filter((point) => point.timestamp < window.startMs).map((point) => point.value).filter(Number.isFinite);
    if (!current.maximum || prior.length < 4) return null;
    const previousMaximum = Math.max(...prior); const changePct = percentChange(previousMaximum, current.maximum);
    return changePct > 0 ? { coin, currentMaximum: current.maximum, previousMaximum, changePct, currentPoint: inWindow(full, window).find((point) => point.value === current.maximum) } : null;
  }).filter(Boolean).sort((a, b) => b.changePct - a.changePct);
  const row = rows[0];
  if (!row || row.changePct < 10) return null;
  return makeCandidate('volume-record', { subjectType: 'coin', subjectId: row.coin.id, subjectName: subjectName(row.coin), eventStartMs: Math.max(window.startMs, row.currentPoint?.timestamp || window.startMs), eventEndMs: row.currentPoint?.timestamp || window.endMs, observationTimestampMs: row.currentPoint?.timestamp || window.endMs, direction: 'up', metricValue: row.changePct, metricUnit: 'percent', metricLabel: 'increase over prior observed maximum', magnitude: row.changePct, threshold: 10, evidence: { reportedVolume: row.currentMaximum, precedingMaximumVolume: row.previousMaximum, changePct: row.changePct, volumeMethod: 'highest observed reported volume', lookbackObservations: row.coin.history?.volumes?.length || 0, baselineLeakageSafe: true }, observedPoints: row.coin.history?.volumes?.length || 0, expectedPoints: row.coin.history?.volumes?.length || 0, coverage: 1, storyType: 'volume-record', presentation: 'before-after', scope: 'monitored asset history' });
}

function makeRankStories(dataset, window) {
  const rows = rankRows(dataset, window);
  if (rows.length < 5) return [];
  // A one-place movement in a small monitored universe is usually noise. Keep
  // rank stories for changes that clear two places, where the comparison is
  // more useful than the underlying price leaderboard.
  const improved = [...rows].filter((row) => row.change >= 2).sort((a, b) => b.change - a.change).slice(0, 5);
  const declined = [...rows].filter((row) => row.change <= -2).sort((a, b) => a.change - b.change).slice(0, 5);
  const build = (entries, direction) => entries.length < 2 ? null : makeCandidate('market-cap-rank-shift', { subjectType: 'group', subjectId: direction === 'up' ? 'market-cap-rank-improvers' : 'market-cap-rank-decliners', subjectName: direction === 'up' ? 'Monitored rank improvers' : 'Monitored rank decliners', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction, metricValue: Math.abs(entries[0].change), metricUnit: 'places', metricLabel: direction === 'up' ? 'rank improvement' : 'rank decline', magnitude: Math.abs(entries[0].change), threshold: 1, evidence: { entries: entries.map((row, index) => ({ rank: index + 1, id: row.coin.id, name: subjectName(row.coin), startRank: row.startRank, endRank: row.endRank, change: row.change, priceChangePct: row.return })), rankingScope: 'monitored universe market-cap rank', baselineLeakageSafe: true }, observedPoints: rows.length * 2, expectedPoints: rows.length * 2, coverage: Math.min(1, rows.length / 10), storyType: 'market-cap-rank-shift', presentation: 'leaderboard', scope: 'monitored universe' });
  return [build(improved, 'up'), build(declined, 'down')].filter(Boolean);
}

function makeRelativeStories(dataset, window) {
  const market = globalReturn(dataset, window)?.changePct;
  const returns = coinReturns(dataset, window);
  if (market === null || market === undefined) return [];
  const bitcoin = returns.find((row) => row.coin.id === 'bitcoin')?.changePct;
  const outBitcoin = returns.filter((row) => row.coin.id !== 'bitcoin' && bitcoin !== undefined).map((row) => ({ ...row, spread: row.changePct - bitcoin })).sort((a, b) => b.spread - a.spread);
  const outMarket = returns.map((row) => ({ ...row, spread: row.changePct - market })).sort((a, b) => b.spread - a.spread);
  const stories = [];
  const lead = outBitcoin[0];
  if (lead && lead.spread >= 8) stories.push(makeCandidate('btc-relative-performance', { subjectType: 'coin', subjectId: lead.coin.id, subjectName: subjectName(lead.coin), eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: lead.changePct >= 0 ? 'up' : 'down', metricValue: lead.spread, metricUnit: 'percentage-points', metricLabel: 'outperformance versus Bitcoin', magnitude: lead.spread, threshold: 8, evidence: { assetReturnPct: lead.changePct, bitcoinReturnPct: bitcoin, spreadPctPoints: lead.spread, baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1, storyType: 'btc-relative-performance', presentation: 'comparison', scope: 'monitored universe' }));
  const marketLead = outMarket[0];
  if (marketLead && marketLead.spread >= 8) stories.push(makeCandidate('market-relative-performance', { subjectType: 'coin', subjectId: marketLead.coin.id, subjectName: subjectName(marketLead.coin), eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: marketLead.changePct >= 0 ? 'up' : 'down', metricValue: marketLead.spread, metricUnit: 'percentage-points', metricLabel: 'outperformance versus global market', magnitude: marketLead.spread, threshold: 8, evidence: { assetReturnPct: marketLead.changePct, marketReturnPct: market, spreadPctPoints: marketLead.spread, baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1, storyType: 'market-relative-performance', presentation: 'comparison', scope: 'monitored universe' }));
  const lesser = outMarket.find((row) => Number(row.coin.rank) > 5 && row.changePct > 0 && row.spread >= 8);
  if (lesser) stories.push(makeCandidate('lesser-known-outperformance', { subjectType: 'coin', subjectId: lesser.coin.id, subjectName: subjectName(lesser.coin), eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'up', metricValue: lesser.spread, metricUnit: 'percentage-points', metricLabel: 'outperformance versus global market', magnitude: lesser.spread, threshold: 8, evidence: { assetReturnPct: lesser.changePct, marketReturnPct: market, bitcoinReturnPct: bitcoin, monitoredMarketCapRank: lesser.coin.rank ?? null, spreadPctPoints: lesser.spread, baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1, storyType: 'lesser-known-outperformance', presentation: 'comparison', scope: 'monitored universe' }));
  return stories;
}

function streakFor(coin, window, direction) {
  const points = inWindow(seriesFor(coin, 'prices', window), window);
  let best = null; let run = [];
  for (let index = 1; index < points.length; index += 1) {
    const change = percentChange(points[index - 1].value, points[index].value);
    const qualifies = direction === 'up' ? change > 0 : change < 0;
    if (qualifies) run.push({ point: points[index], change });
    else {
      if (!best || run.length > best.length) best = run;
      run = [];
    }
  }
  if (!best || run.length > best.length) best = run;
  if (!best || best.length < 3) return null;
  const firstRunIndex = points.findIndex((point) => point.timestamp === best[0].point.timestamp);
  const first = firstRunIndex > 0 ? points[firstRunIndex - 1] : best[0].point;
  const last = best.at(-1).point;
  return { coin, first, last, changes: best.map((item) => item.change), cumulativePct: percentChange(first.value, last.value), intervals: best.length };
}

function makeStreakStories(dataset, window) {
  if (window.granularity !== 'daily' && window.endMs - window.startMs < 3 * DAY_MS) return [];
  const stories = [];
  for (const direction of ['up', 'down']) {
    const rows = eligibleCoins(dataset).map((coin) => streakFor(coin, window, direction)).filter(Boolean).sort((a, b) => b.intervals - a.intervals || Math.abs(b.cumulativePct) - Math.abs(a.cumulativePct));
    const row = rows[0];
    if (!row) continue;
    stories.push(makeCandidate(direction === 'up' ? 'winning-streak' : 'losing-streak', { subjectType: 'coin', subjectId: row.coin.id, subjectName: subjectName(row.coin), eventStartMs: row.first.timestamp, eventEndMs: row.last.timestamp, observationTimestampMs: row.last.timestamp, direction, metricValue: row.cumulativePct, metricUnit: 'percent', metricLabel: `${row.intervals} consecutive ${window.granularity === 'daily' ? 'daily' : 'hourly'} moves`, magnitude: Math.abs(row.cumulativePct || 0), threshold: 3, evidence: { consecutiveIntervals: row.intervals, intervalLabel: window.granularity === 'daily' ? 'daily' : 'hourly', intervalChangesPct: row.changes, cumulativeReturnPct: row.cumulativePct, startPrice: row.first.value, endPrice: row.last.value, baselineLeakageSafe: true }, chartSeries: [row.first, row.last], observedPoints: row.intervals + 1, expectedPoints: row.intervals + 1, coverage: 1, storyType: direction === 'up' ? 'winning-streak' : 'losing-streak', presentation: 'streak', scope: 'monitored universe' }));
  }
  return stories;
}

function extremesFor(coin, window) {
  const points = inWindow(seriesFor(coin, 'prices', window), window);
  if (points.length < 3) return null;
  const low = points.reduce((best, point) => point.value < best.value ? point : best, points[0]);
  const high = points.reduce((best, point) => point.value > best.value ? point : best, points[0]);
  const last = points.at(-1);
  const start = points[0];
  return { coin, points, start, last, low, high, recoveryPct: percentChange(low.value, last.value), declinePct: percentChange(high.value, last.value), startToHighPct: percentChange(start.value, high.value), highToLastPct: percentChange(high.value, last.value), startToLowPct: percentChange(start.value, low.value), lowToLastPct: percentChange(low.value, last.value) };
}

function makeBehaviourStories(dataset, window) {
  const rows = eligibleCoins(dataset).map((coin) => extremesFor(coin, window)).filter(Boolean);
  const stories = [];
  const recovery = rows.filter((row) => row.low.timestamp < row.last.timestamp && row.startToLowPct <= -10 && row.recoveryPct > 0).sort((a, b) => b.recoveryPct - a.recoveryPct)[0];
  if (recovery) stories.push(makeCandidate('recovery-from-low-story', { subjectType: 'coin', subjectId: recovery.coin.id, subjectName: subjectName(recovery.coin), eventStartMs: recovery.low.timestamp, eventEndMs: recovery.last.timestamp, observationTimestampMs: recovery.last.timestamp, direction: 'up', metricValue: recovery.recoveryPct, metricUnit: 'percent', metricLabel: 'rise from period low', magnitude: Math.abs(recovery.recoveryPct), threshold: 10, evidence: { lowPrice: recovery.low.value, lowTimestamp: recovery.low.timestamp, endPrice: recovery.last.value, endTimestamp: recovery.last.timestamp, declineFromStartPct: recovery.startToLowPct, recoveryFromLowPct: recovery.recoveryPct, baselineLeakageSafe: true }, chartSeries: [recovery.low, recovery.last], observedPoints: recovery.points.length, expectedPoints: recovery.points.length, coverage: 1, storyType: 'recovery-from-low-story', presentation: 'before-after', scope: 'monitored asset history' }));
  const decline = rows.filter((row) => row.high.timestamp < row.last.timestamp && row.startToHighPct >= 10 && row.declinePct < 0).sort((a, b) => rowScore(b, 'decline') - rowScore(a, 'decline'))[0];
  if (decline) stories.push(makeCandidate('decline-from-high-story', { subjectType: 'coin', subjectId: decline.coin.id, subjectName: subjectName(decline.coin), eventStartMs: decline.high.timestamp, eventEndMs: decline.last.timestamp, observationTimestampMs: decline.last.timestamp, direction: 'down', metricValue: Math.abs(decline.declinePct), metricUnit: 'percent', metricLabel: 'decline from period high', magnitude: Math.abs(decline.declinePct), threshold: 10, evidence: { highPrice: decline.high.value, highTimestamp: decline.high.timestamp, endPrice: decline.last.value, endTimestamp: decline.last.timestamp, rallyFromStartPct: decline.startToHighPct, declineFromHighPct: decline.declinePct, baselineLeakageSafe: true }, chartSeries: [decline.high, decline.last], observedPoints: decline.points.length, expectedPoints: decline.points.length, coverage: 1, storyType: 'decline-from-high-story', presentation: 'before-after', scope: 'monitored asset history' }));
  const high = rows.filter((row) => row.high.timestamp > row.points[0].timestamp && row.high === row.points.at(-1)).sort((a, b) => b.high.value - a.high.value)[0];
  const newHigh = rows.filter((row) => row.high.timestamp === row.last.timestamp && row.points.length >= 4).sort((a, b) => b.high.value - a.high.value)[0];
  if (newHigh) stories.push(makeCandidate('period-high-story', { subjectType: 'coin', subjectId: newHigh.coin.id, subjectName: subjectName(newHigh.coin), eventStartMs: newHigh.points[0].timestamp, eventEndMs: newHigh.last.timestamp, observationTimestampMs: newHigh.last.timestamp, direction: 'high', metricValue: percentChange(newHigh.points[0].value, newHigh.last.value), metricUnit: 'percent', metricLabel: 'move from period start', magnitude: Math.abs(percentChange(newHigh.points[0].value, newHigh.last.value) || 0), threshold: 1, evidence: { periodHighPrice: newHigh.last.value, periodHighTimestamp: newHigh.last.timestamp, startPrice: newHigh.points[0].value, baselineLeakageSafe: true }, chartSeries: [newHigh.points[0], newHigh.last], observedPoints: newHigh.points.length, expectedPoints: newHigh.points.length, coverage: 1, storyType: 'period-high-story', presentation: 'before-after', scope: 'monitored asset history' }));
  const newLow = rows.filter((row) => row.low.timestamp === row.last.timestamp && row.points.length >= 4).sort((a, b) => a.low.value - b.low.value)[0];
  if (newLow) stories.push(makeCandidate('period-low-story', { subjectType: 'coin', subjectId: newLow.coin.id, subjectName: subjectName(newLow.coin), eventStartMs: newLow.points[0].timestamp, eventEndMs: newLow.last.timestamp, observationTimestampMs: newLow.last.timestamp, direction: 'low', metricValue: percentChange(newLow.points[0].value, newLow.last.value), metricUnit: 'percent', metricLabel: 'move from period start', magnitude: Math.abs(percentChange(newLow.points[0].value, newLow.last.value) || 0), threshold: 1, evidence: { periodLowPrice: newLow.last.value, periodLowTimestamp: newLow.last.timestamp, startPrice: newLow.points[0].value, baselineLeakageSafe: true }, chartSeries: [newLow.points[0], newLow.last], observedPoints: newLow.points.length, expectedPoints: newLow.points.length, coverage: 1, storyType: 'period-low-story', presentation: 'before-after', scope: 'monitored asset history' }));
  const range = rows.filter((row) => row.points.length >= 4 && Math.abs(percentChange(row.start.value, row.last.value) || 0) <= 3 && percentChange(row.low.value, row.high.value) >= 10).sort((a, b) => (percentChange(b.low.value, b.high.value) || 0) - (percentChange(a.low.value, a.high.value) || 0))[0];
  if (range) stories.push(makeCandidate('range-without-change', { subjectType: 'coin', subjectId: range.coin.id, subjectName: subjectName(range.coin), eventStartMs: range.start.timestamp, eventEndMs: range.last.timestamp, observationTimestampMs: range.last.timestamp, direction: 'flat', metricValue: percentChange(range.start.value, range.last.value), metricUnit: 'percent', metricLabel: 'period change', magnitude: percentChange(range.low.value, range.high.value) || 0, threshold: 10, evidence: { startPrice: range.start.value, endPrice: range.last.value, periodLow: range.low.value, periodHigh: range.high.value, rangePct: percentChange(range.low.value, range.high.value), baselineLeakageSafe: true }, chartSeries: [range.start, range.last], observedPoints: range.points.length, expectedPoints: range.points.length, coverage: 1, storyType: 'range-without-change', presentation: 'before-after', scope: 'monitored asset history' }));
  const retained = rows.filter((row) => (row.startToHighPct || 0) >= 10 && (row.last.value - row.start.value) / Math.max(row.high.value - row.start.value, 1) >= 0.6 && row.high.timestamp < row.last.timestamp).sort((a, b) => b.startToHighPct - a.startToHighPct)[0];
  if (retained) stories.push(makeCandidate('rally-retention', { subjectType: 'coin', subjectId: retained.coin.id, subjectName: subjectName(retained.coin), eventStartMs: retained.start.timestamp, eventEndMs: retained.last.timestamp, observationTimestampMs: retained.last.timestamp, direction: retained.last.value >= retained.start.value ? 'up' : 'down', metricValue: retained.last.value >= retained.start.value ? percentChange(retained.start.value, retained.last.value) : retained.declinePct, metricUnit: 'percent', metricLabel: 'change after period high', magnitude: Math.abs(retained.startToHighPct), threshold: 10, evidence: { startPrice: retained.start.value, peakPrice: retained.high.value, endPrice: retained.last.value, rallyPct: retained.startToHighPct, gainRetainedPct: ((retained.last.value - retained.start.value) / Math.max(retained.high.value - retained.start.value, 1)) * 100, baselineLeakageSafe: true }, chartSeries: [retained.start, retained.high, retained.last], observedPoints: retained.points.length, expectedPoints: retained.points.length, coverage: 1, storyType: 'rally-retention', presentation: 'before-after', scope: 'monitored asset history' }));
  const reversal = rows.filter((row) => (row.startToHighPct || 0) >= 10 && row.high.timestamp < row.last.timestamp && Math.abs(row.declinePct || 0) >= Math.abs(row.startToHighPct || 0) * 0.6).sort((a, b) => Math.abs(b.declinePct) - Math.abs(a.declinePct))[0];
  if (reversal) stories.push(makeCandidate('rally-reversal-story', { subjectType: 'coin', subjectId: reversal.coin.id, subjectName: subjectName(reversal.coin), eventStartMs: reversal.start.timestamp, eventEndMs: reversal.last.timestamp, observationTimestampMs: reversal.last.timestamp, direction: 'down', metricValue: Math.abs(reversal.declinePct), metricUnit: 'percent', metricLabel: 'decline from period high', magnitude: Math.abs(reversal.declinePct), threshold: 10, evidence: { startPrice: reversal.start.value, peakPrice: reversal.high.value, endPrice: reversal.last.value, rallyPct: reversal.startToHighPct, declineFromPeakPct: reversal.declinePct, gainsSurrenderedPct: Math.abs(reversal.declinePct) / Math.max(reversal.startToHighPct, 0.01) * 100, baselineLeakageSafe: true }, chartSeries: [reversal.start, reversal.high, reversal.last], observedPoints: reversal.points.length, expectedPoints: reversal.points.length, coverage: 1, storyType: 'rally-reversal-story', presentation: 'before-after', scope: 'monitored asset history' }));
  return stories;
}

function rowScore(row, mode) {
  return mode === 'decline' ? Math.abs(row.declinePct || 0) : Math.abs(row.recoveryPct || 0);
}

function makeRankResilienceStory(dataset, window) {
  const rows = rankRows(dataset, window).filter((row) => row.endRank <= 5 && row.return <= -5).sort((a, b) => a.return - b.return);
  const row = rows[0];
  if (!row) return null;
  const volume = periodVolume(row.coin, window);
  return makeCandidate('rank-resilience', { subjectType: 'coin', subjectId: row.coin.id, subjectName: subjectName(row.coin), eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'down', metricValue: row.return, metricUnit: 'percent', metricLabel: 'period price change', magnitude: Math.abs(row.return), threshold: 5, evidence: { priceChangePct: row.return, startRank: row.startRank, endRank: row.endRank, averageReportedVolumeUsd: volume.average, rankingScope: 'monitored universe market-cap rank', baselineLeakageSafe: true }, observedPoints: 2, expectedPoints: 2, coverage: 1, storyType: 'rank-resilience', presentation: 'comparison', scope: 'monitored universe' });
}

function poolRows(dataset, window) {
  const key = window.granularity === 'hourly' ? 'hour' : 'day';
  const duration = window.endMs - window.startMs;
  return (dataset.solana?.selectedPools || []).map((pool) => {
    const series = (pool.history?.[key] || []).filter((point) => point.timestamp <= window.endMs).sort((a, b) => a.timestamp - b.timestamp);
    const current = series.filter((point) => point.timestamp >= window.startMs && point.timestamp <= window.endMs);
    const preceding = series.filter((point) => point.timestamp >= window.startMs - duration && point.timestamp < window.startMs);
    const currentVolume = current.reduce((sum, point) => sum + point.volume, 0);
    const precedingVolume = preceding.reduce((sum, point) => sum + point.volume, 0);
    return { pool, current, preceding, currentVolume, precedingVolume, changePct: precedingVolume > 0 ? percentChange(precedingVolume, currentVolume) : null };
  }).filter((row) => row.current.length > 0);
}

function makeSolanaStories(dataset, window) {
  const stories = [];
  const selected = new Set(dataset.discovery?.selectedSolanaCoins || []);
  const tokens = volumeRows(dataset, window, eligibleCoins(dataset).filter((coin) => selected.has(coin.id))).sort((a, b) => (b.current.average || 0) - (a.current.average || 0));
  if (tokens.length >= 2) {
    const entries = tokens.slice(0, 5).map((row, index) => ({ rank: index + 1, id: row.coin.id, name: subjectName(row.coin), averageReportedVolumeUsd: row.current.average, priceChangePct: periodReturn(row.coin, window)?.changePct ?? null }));
    stories.push(makeCandidate('solana-token-volume', { subjectType: 'group', subjectId: 'solana-token-volume-leaders', subjectName: 'Monitored Solana tokens', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'up', metricValue: entries[0].averageReportedVolumeUsd, metricUnit: 'usd', metricLabel: 'average reported volume', magnitude: 1, threshold: 1, evidence: { entries, rankingScope: 'selected Solana ecosystem tokens', volumeMethod: 'average reported volume observations', selectedSolanaCoins: [...selected], baselineLeakageSafe: true }, observedPoints: tokens.length, expectedPoints: tokens.length, coverage: Math.min(1, tokens.length / 2), storyType: 'solana-token-volume', presentation: 'leaderboard', scope: 'selected Solana ecosystem tokens' }));
  }
  const pools = poolRows(dataset, window).filter((row) => row.current.length > 0).sort((a, b) => b.currentVolume - a.currentVolume);
  if (pools.length >= 2) {
    const entries = pools.slice(0, 5).map((row, index) => ({ rank: index + 1, address: row.pool.address, name: row.pool.name || row.pool.address, completedCandleVolumeUsd: row.currentVolume, candleCount: row.current.length }));
    stories.push(makeCandidate('solana-pool-volume-leaderboard', { subjectType: 'pool', subjectId: 'selected-solana-pools', subjectName: 'Monitored Solana pools', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: 'up', metricValue: entries[0].completedCandleVolumeUsd, metricUnit: 'usd', metricLabel: 'completed candle volume', magnitude: 1, threshold: 1, evidence: { entries, rankingScope: 'selected Solana pool sample', volumeMethod: 'sum of completed non-overlapping OHLCV candle volume', nonOverlappingCandleVolume: true, baselineLeakageSafe: true }, observedPoints: pools.reduce((sum, row) => sum + row.current.length, 0), expectedPoints: pools.reduce((sum, row) => sum + row.current.length, 0), coverage: Math.min(1, pools.length / 2), storyType: 'solana-pool-volume-leaderboard', presentation: 'leaderboard', scope: 'selected Solana pool sample' }));
    const changes = pools.filter((row) => row.preceding.length > 0 && row.precedingVolume > 0).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    if (changes.length >= 2) {
      const entriesChange = changes.slice(0, 5).map((row, index) => ({ rank: index + 1, address: row.pool.address, name: row.pool.name || row.pool.address, currentVolumeUsd: row.currentVolume, precedingVolumeUsd: row.precedingVolume, changePct: row.changePct }));
      stories.push(makeCandidate('solana-pool-activity-change', { subjectType: 'pool', subjectId: 'selected-solana-pools-change', subjectName: 'Monitored Solana pools', eventStartMs: window.startMs, eventEndMs: window.endMs, observationTimestampMs: window.endMs, direction: entriesChange[0].changePct >= 0 ? 'up' : 'down', metricValue: entriesChange[0].changePct, metricUnit: 'percent', metricLabel: 'change in completed candle volume', magnitude: Math.abs(entriesChange[0].changePct), threshold: 10, evidence: { entries: entriesChange, comparison: 'matching preceding period', rankingScope: 'selected Solana pool sample', volumeMethod: 'sum of completed non-overlapping OHLCV candle volume', nonOverlappingCandleVolume: true, baselineLeakageSafe: true }, observedPoints: changes.length * 2, expectedPoints: changes.length * 2, coverage: Math.min(1, changes.length / 2), storyType: 'solana-pool-activity-change', presentation: 'leaderboard', scope: 'selected Solana pool sample' }));
    }
  }
  return stories;
}

export function discoverEditorialStories(dataset, window) {
  const stories = [
    makePeriodStory(dataset, window),
    makePerformanceStory(dataset, window, 'up'),
    makePerformanceStory(dataset, window, 'down'),
    ...makeVolumeStories(dataset, window),
    makeVolumeToMarketCapStory(dataset, window),
    makeVolumeRecordStory(dataset, window),
    ...makeRankStories(dataset, window),
    ...makeRelativeStories(dataset, window),
    makeRankResilienceStory(dataset, window),
    ...makeStreakStories(dataset, window),
    ...makeBehaviourStories(dataset, window),
    ...makeSolanaStories(dataset, window),
  ].filter(Boolean);
  return stories.filter((candidate, index, all) => all.findIndex((item) => item.ruleId === candidate.ruleId && item.subjectId === candidate.subjectId) === index);
}
