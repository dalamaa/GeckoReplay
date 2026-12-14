import { consumerDescription, consumerHeadline, editorialContextForCard, solanaPoolActivityDigestDescription } from './editorial-copy.mjs';

const DEFAULT_BASE_URL = 'http://localhost:4185';
const DEFAULT_HIGHLIGHT_LIMIT = 3;

function defaultBaseUrl() {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/u, '');
  if (configured) return configured;
  const vercelUrl = String(process.env.VERCEL_URL || '').trim().replace(/\/+$/u, '');
  return vercelUrl ? `https://${vercelUrl}` : DEFAULT_BASE_URL;
}

function assertValidatedReplay(replay) {
  if (!replay || replay.validation?.status !== 'validated') {
    throw new Error('Distribution formatting requires a validated replay snapshot.');
  }
  if (!Array.isArray(replay.cards)) throw new Error('Validated replay is missing its cards.');
  return replay;
}

function cardFor(replay, cardOrId) {
  const card = typeof cardOrId === 'string'
    ? replay.cards.find((item) => item.cardId === cardOrId)
    : replay.cards.find((item) => item === cardOrId || item.cardId === cardOrId?.cardId);
  if (!card) throw new Error('Card is not part of the validated replay.');
  return card;
}

function cleanBaseUrl(baseUrl) {
  return String(baseUrl || defaultBaseUrl()).replace(/\/+$/u, '');
}

function publicReplayUrl(replay, baseUrl, cardId = null) {
  assertValidatedReplay(replay);
  const suffix = cardId
    ? `/r/${encodeURIComponent(replay.replayId)}/card/${encodeURIComponent(cardId)}`
    : `/r/${encodeURIComponent(replay.replayId)}`;
  return `${cleanBaseUrl(baseUrl)}${suffix}`;
}

function formatTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'time unavailable';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
  }).format(date);
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function formatPercent(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${number >= 0 ? '+' : ''}${number.toFixed(2)}%` : 'an unquantified move';
}

function formatCardContent(replay, cardOrId, { baseUrl = defaultBaseUrl() } = {}) {
  assertValidatedReplay(replay);
  const card = cardFor(replay, cardOrId);
  const cardLink = publicReplayUrl(replay, baseUrl, card.cardId);
  const context = editorialContextForCard(card);
  const whatHappened = solanaPoolActivityDigestDescription(replay, card) || consumerDescription(card) || card.description || card.explanation || consumerHeadline(card);
  return Object.freeze({
    replayId: replay.replayId,
    cardId: card.cardId,
    observedAt: card.observationTimestamp,
    observedAtLabel: formatTimestamp(card.observationTimestamp),
    category: card.category,
    storyType: card.storyType || null,
    presentation: card.presentation || card.visualization?.type || null,
    scope: card.scope || null,
    headline: consumerHeadline(card),
    whatHappened,
    context: context || null,
    primaryMetric: card.primaryMetric || null,
    evidence: card.supportingStatistics || {},
    source: card.source || null,
    link: cardLink,
  });
}

function truncateWithLink(text, link, maxLength = 280) {
  const full = `${text} ${link}`.trim();
  if (full.length <= maxLength) return full;
  const available = Math.max(24, maxLength - link.length - 4);
  return `${text.slice(0, available).trimEnd()}… ${link}`;
}

function formatSocialPost(replay, cardOrId, { baseUrl = defaultBaseUrl(), maxLength = 280 } = {}) {
  const card = formatCardContent(replay, cardOrId, { baseUrl });
  return truncateWithLink(`${card.headline} ${card.whatHappened}`, card.link, maxLength);
}

function chronologicalCards(replay) {
  return [...replay.cards].sort((a, b) => new Date(a.observationTimestamp).getTime() - new Date(b.observationTimestamp).getTime());
}

function formatDailyMarketHighlights(replay, { baseUrl = defaultBaseUrl(), limit = DEFAULT_HIGHLIGHT_LIMIT } = {}) {
  assertValidatedReplay(replay);
  const groups = new Map();
  for (const card of chronologicalCards(replay)) {
    const day = formatDate(card.observationTimestamp);
    if (!groups.has(day)) groups.set(day, []);
    if (groups.get(day).length < limit) groups.get(day).push(formatCardContent(replay, card, { baseUrl }));
  }
  return [...groups.entries()].map(([date, highlights]) => Object.freeze({ date, highlights: Object.freeze(highlights) }));
}

function selectDigestCards(replay, limit) {
  const cards = replay.cards || [];
  const chosen = [];
  const subjects = new Set();
  let solanaPoolStoryChosen = false;
  const isPoolStory = (card) => ['solana-pool-volume-leaderboard', 'solana-pool-activity-change'].includes(card.ruleId);
  const add = (card) => {
    if (!card || chosen.includes(card)) return false;
    const subject = card.subject?.id || card.cardId;
    if (subjects.has(subject) || (isPoolStory(card) && solanaPoolStoryChosen)) return false;
    chosen.push(card);
    subjects.add(subject);
    if (isPoolStory(card)) solanaPoolStoryChosen = true;
    return true;
  };
  const find = (...predicates) => {
    for (const predicate of predicates) {
      const card = cards.find((item) => !chosen.includes(item) && predicate(item));
      if (add(card)) return card;
    }
    return null;
  };
  add(cards.find((card) => card.ruleId === 'period-overview'));
  find(
    (card) => card.ruleId === 'period-performance-gainers',
    (card) => ['winning-streak', 'rally-retention', 'major-recovery', 'period-high-story'].includes(card.ruleId),
  );
  find(
    (card) => card.ruleId === 'period-performance-losers',
    (card) => ['losing-streak', 'major-surrenders-gains', 'period-low-story', 'decline-from-high-story'].includes(card.ruleId),
  );
  find(
    (card) => ['volume-leaderboard', 'volume-dominance', 'volume-to-market-cap', 'btc-relative-performance', 'market-relative-performance'].includes(card.ruleId),
    (card) => card.category === 'trading-activity' || card.category === 'comparisons',
  );
  find(
    (card) => card.ruleId === 'solana-pool-activity-change',
    (card) => card.ruleId === 'solana-pool-volume-leaderboard',
    (card) => card.category === 'solana-ecosystem',
  );
  for (const card of [...cards].sort((a, b) => new Date(a.observationTimestamp).getTime() - new Date(b.observationTimestamp).getTime())) {
    if (chosen.length >= limit) break;
    add(card);
  }
  return chosen.slice(0, limit);
}

function formatEmailDigest(replay, { baseUrl = defaultBaseUrl(), limit = DEFAULT_HIGHLIGHT_LIMIT } = {}) {
  assertValidatedReplay(replay);
  const label = replay.periodLabel || replay.period || 'Replay';
  const overview = replay.cards.find((card) => card.storyType === 'period-overview');
  const marketReturn = Number(replay.summary?.marketReturn?.value);
  const marketLine = overview
    ? formatCardContent(replay, overview, { baseUrl }).whatHappened
    : Number.isFinite(marketReturn)
      ? `Global market capitalization changed ${formatPercent(marketReturn)} over this period.`
      : 'The replay contains validated market developments from this period.';
  const highlights = selectDigestCards(replay, limit).map((card) => formatCardContent(replay, card, { baseUrl }));
  return Object.freeze({
    headline: `${label}: ${replay.cards.length} stories worth knowing`,
    summary: `${marketLine} The digest keeps the period overview separate from the dated developments that follow.`,
    period: replay.period,
    periodLabel: label,
    replayLink: publicReplayUrl(replay, baseUrl),
    highlights: Object.freeze(highlights),
  });
}

function formatReplayShareText(replay, { baseUrl = defaultBaseUrl(), limit = 4 } = {}) {
  const digest = formatEmailDigest(replay, { baseUrl, limit });
  const lines = digest.highlights.slice(0, limit).map((item) => `${item.headline} ${item.whatHappened}`);
  return `${digest.periodLabel}: ${lines.join(' ')} Catch up with GeckoReplay: ${digest.replayLink}`;
}

function formatReplayLinks(replay, { baseUrl = defaultBaseUrl() } = {}) {
  assertValidatedReplay(replay);
  return Object.freeze({
    replay: publicReplayUrl(replay, baseUrl),
    cards: Object.freeze(replay.cards.map((card) => Object.freeze({
      cardId: card.cardId,
      url: publicReplayUrl(replay, baseUrl, card.cardId),
    }))),
  });
}

export {
  assertValidatedReplay,
  formatCardContent,
  formatSocialPost,
  formatDailyMarketHighlights,
  formatEmailDigest,
  formatReplayShareText,
  formatReplayLinks,
  publicReplayUrl,
};
