import { createHash } from 'node:crypto';
import { getRule } from './detection-rules.mjs';
import { consumerDescription, consumerHeadline, editorialContextForCard } from './editorial-copy.mjs';

function finite(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function formatNumber(value, digits = 2) {
  const number = finite(value);
  return number === null ? 'n/a' : number.toLocaleString('en-US', { maximumFractionDigits: digits });
}

export function formatMetric(candidate) {
  const value = finite(candidate.metricValue);
  if (value === null) return 'n/a';
  if (candidate.metricUnit === 'multiple') return `${formatNumber(value, 2)}x`;
  if (candidate.metricUnit === 'percentage-points') return `${formatNumber(value, 2)} percentage points`;
  if (candidate.metricUnit === 'percent') return `${formatNumber(Math.abs(value), 2)}%`;
  return `${formatNumber(value, 2)} ${candidate.metricUnit || ''}`.trim();
}

function subjectLink(candidate) {
  if (candidate.subjectType === 'global') return 'https://www.coingecko.com/en/global';
  if (candidate.subjectType === 'pool' && candidate.evidence?.poolAddress) return `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(candidate.evidence.poolAddress)}`;
  if (candidate.subjectType === 'coin' && candidate.subjectId && !candidate.subjectId.includes('ecosystem')) return `https://www.coingecko.com/en/coins/${encodeURIComponent(candidate.subjectId)}`;
  return null;
}

function sourceLinks(candidate) {
  const link = subjectLink(candidate);
  return link ? [link] : [];
}

function safeEvidence(value) {
  if (Array.isArray(value)) return value.map(safeEvidence).slice(0, 50);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => [key, safeEvidence(item)]));
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return value;
}

function stableId(period, candidate) {
  const input = JSON.stringify({
    period,
    ruleIds: [...(candidate.ruleIds || [candidate.ruleId])].sort(),
    subjectType: candidate.subjectType,
    subjectId: candidate.subjectId,
    eventStartMs: candidate.eventStartMs,
    eventEndMs: candidate.eventEndMs,
    // Pool evidence is part of the story identity. A corrected or refreshed
    // pool response must produce a new immutable card ID rather than silently
    // changing the evidence behind an existing replay link.
    poolEvidence: candidate.subjectType === 'pool' ? candidate.evidence : undefined,
  });
  return `card-${createHash('sha256').update(input).digest('hex').slice(0, 16)}`;
}

function localPercent(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function validateCandidate(candidate) {
  if (!candidate || !Number.isFinite(candidate.eventStartMs) || !Number.isFinite(candidate.eventEndMs) || !Number.isFinite(candidate.observationTimestampMs)) throw new Error('Candidate is missing finite event timestamps.');
  if (candidate.eventStartMs > candidate.eventEndMs || candidate.eventEndMs > candidate.observationTimestampMs) throw new Error('Candidate timestamps are not chronological.');
  if (candidate.subjectType === 'coin') {
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(String(candidate.subjectId || ''))) throw new Error('Coin candidate has no canonical CoinGecko ID.');
    if (candidate.evidence?.assetId && candidate.evidence.assetId !== candidate.subjectId) throw new Error('Coin evidence asset ID does not match the card subject.');
  }
  const evidence = candidate.evidence || {};
  if (Number.isFinite(evidence.changePct) && Number.isFinite(candidate.metricValue) && Math.abs(evidence.changePct - candidate.metricValue) > 0.05) throw new Error('Primary metric does not match the evidence change.');
  if (Number.isFinite(evidence.previousPrice) && Number.isFinite(evidence.currentPrice) && Number.isFinite(evidence.changePct)) {
    const calculated = localPercent(evidence.previousPrice, evidence.currentPrice);
    if (calculated === null || Math.abs(calculated - evidence.changePct) > 0.05) throw new Error('Price evidence is internally inconsistent.');
  }
  if (Number.isFinite(evidence.recoveryFractionPct) && Number.isFinite(candidate.metricValue) && Math.abs(evidence.recoveryFractionPct - candidate.metricValue) > 0.05) throw new Error('Recovery metric does not match the evidence.');
  if (Number.isFinite(evidence.surrenderFractionPct) && Number.isFinite(candidate.metricValue) && Math.abs(evidence.surrenderFractionPct - candidate.metricValue) > 0.05) throw new Error('Reversal metric does not match the evidence.');
  for (const key of ['anchorTimestamp', 'pivotTimestamp', 'extremeTimestamp', 'precedingHighTimestamp', 'precedingLowTimestamp', 'currentTimestamp']) {
    if (!Number.isFinite(evidence[key])) continue;
    if (evidence[key] < candidate.eventStartMs || evidence[key] > candidate.eventEndMs) throw new Error(`${key} falls outside the card event window.`);
  }
  return true;
}

function visualizationFor(candidate) {
  const pointCount = (candidate.chartSeries || []).length;
  const type = candidate.presentation === 'leaderboard'
    ? 'leaderboard'
    : candidate.presentation === 'market-overview'
      ? 'market-overview'
      : candidate.subjectType === 'pool'
        ? 'bars'
        : pointCount >= 3 ? 'line' : 'before-after';
  return { type, pointCount, timestamped: true, storyType: candidate.storyType || null };
}

export function generateCard(candidate, { period, sourceProvider = 'CoinGecko' } = {}) {
  const rule = getRule(candidate.ruleId);
  if (!rule) throw new Error(`Cannot generate a card for unknown rule ${candidate.ruleId}.`);
  validateCandidate(candidate);
  const metricValue = finite(candidate.metricValue);
  const cardId = stableId(period, candidate);
  const eventStart = new Date(candidate.eventStartMs).toISOString();
  const eventEnd = new Date(candidate.eventEndMs).toISOString();
  const card = {
    cardId, period, ruleId: candidate.ruleId, ruleIds: [...(candidate.ruleIds || [candidate.ruleId])].sort(), category: candidate.category, storyType: candidate.storyType || candidate.ruleId || null, presentation: candidate.presentation || null, scope: candidate.scope || null,
    subject: { type: candidate.subjectType, id: candidate.subjectId, name: candidate.subjectName }, observationTimestamp: new Date(candidate.observationTimestampMs).toISOString(), eventStart, eventEnd, timestampPrecision: candidate.timestampPrecision,
    headline: '', primaryMetric: { value: metricValue, unit: candidate.metricUnit, label: candidate.metricLabel, direction: candidate.direction, formatted: formatMetric(candidate) },
    description: '', explanation: '', supportingStatistics: safeEvidence(candidate.evidence), chartSeries: (candidate.chartSeries || []).map((point) => ({ timestamp: new Date(point.timestamp).toISOString(), value: finite(point.value) })).filter((point) => point.value !== null), visualization: visualizationFor(candidate),
    evidenceAndCalculation: { condition: rule.condition, threshold: candidate.threshold, thresholdUnit: candidate.metricUnit, calculation: safeEvidence(candidate.evidence), baselineLeakageSafe: candidate.evidence?.baselineLeakageSafe !== false, coverage: candidate.coverage },
    source: { provider: sourceProvider, endpoints: [...new Set(candidate.sourceEndpoints || [])], links: sourceLinks(candidate) }, coverage: candidate.coverage, importanceScore: candidate.importanceScore,
  };
  card.headline = consumerHeadline(card);
  card.description = consumerDescription(card);
  card.explanation = card.description;
  card.editorial = editorialContextForCard(card);
  card.shareTitle = card.headline;
  card.shareDescription = card.description;
  return card;
}
