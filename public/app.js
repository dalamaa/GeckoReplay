const app = document.querySelector('#app');

const PERIODS = [
  { key: '24h', label: 'Last 24 hours' },
  { key: '3d', label: 'Last 3 days' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
];

const CATEGORY_LABELS = {
  'overall-market': 'Overall market',
  'major-cryptocurrencies': 'Major cryptocurrencies',
  'individual-cryptocurrencies': 'Individual cryptocurrencies',
  'trading-activity': 'Trading activity',
  'solana-ecosystem': 'Solana on-chain',
  'sector-developments': 'Sector development',
  'performance-leaderboard': 'Performance ranking',
  comparisons: 'Comparison',
  'developing-trends': 'Developing trend',
  'significant-events': 'Significant event',
};

const state = {
  replay: null,
  mode: 'full',
  cardOrder: [],
  index: 0,
  reviewed: new Set(),
  reviewHistory: [],
  expanded: new Set(),
  loading: false,
  requestId: 0,
  animating: false,
  animationId: 0,
  pendingTransition: null,
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatNumber(value, digits = 2) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('en-US', { maximumFractionDigits: digits }) : '—';
}

function formatPercent(value, { signed = false, absolute = false, digits = 2 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const displayed = absolute ? Math.abs(number) : number;
  const prefix = signed && displayed > 0 ? '+' : '';
  return `${prefix}${displayed.toLocaleString('en-US', { maximumFractionDigits: digits })}%`;
}

function formatUsd(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const absolute = Math.abs(number);
  const suffix = absolute >= 1e12 ? 'T' : absolute >= 1e9 ? 'B' : absolute >= 1e6 ? 'M' : absolute >= 1e3 ? 'K' : '';
  const divisor = suffix === 'T' ? 1e12 : suffix === 'B' ? 1e9 : suffix === 'M' ? 1e6 : suffix === 'K' ? 1e3 : 1;
  const maximumFractionDigits = suffix ? 2 : absolute < 0.01 ? 6 : absolute < 1 ? 4 : absolute < 100 ? 2 : 0;
  return `$${(number / divisor).toLocaleString('en-US', { maximumFractionDigits })}${suffix}`;
}

function ordinal(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  const mod100 = parsed % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[parsed % 10] || 'th';
  return `${parsed}${suffix}`;
}

function formatDate(value, includeTime = true) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  const options = includeTime
    ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' }
    : { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' };
  return new Intl.DateTimeFormat('en-US', options).format(date);
}

function periodLabel(period) {
  return PERIODS.find((item) => item.key === period)?.label || period;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function hasSeenSwipeHint() {
  try {
    return window.localStorage.getItem('geckoreplay-swipe-hint') === '1';
  } catch {
    return false;
  }
}

function markSwipeHintSeen() {
  try {
    window.localStorage.setItem('geckoreplay-swipe-hint', '1');
  } catch {
    // A private browsing context may not expose writable storage.
  }
}

function categoryLabel(category) {
  return CATEGORY_LABELS[category] || String(category || 'Market development').replaceAll('-', ' ');
}

function route() {
  const path = window.location.pathname;
  const mode = new URLSearchParams(window.location.search).get('mode') === 'quick' ? 'quick' : 'full';
  if (path === '/') return { type: 'home' };
  const replayMatch = path.match(/^\/replay\/(24h|3d|7d|30d)$/u);
  if (replayMatch) return { type: 'period', period: replayMatch[1], mode };
  const cardMatch = path.match(/^\/r\/([^/]+)\/card\/([^/]+)$/u);
  if (cardMatch) return { type: 'replay', replayId: decodeURIComponent(cardMatch[1]), cardId: decodeURIComponent(cardMatch[2]), mode };
  const idMatch = path.match(/^\/r\/([^/]+)$/u);
  if (idMatch) return { type: 'replay', replayId: decodeURIComponent(idMatch[1]), mode };
  return { type: 'missing' };
}

function replayUrl(replayId, cardId = null) {
  return cardId ? `/r/${encodeURIComponent(replayId)}/card/${encodeURIComponent(cardId)}` : `/r/${encodeURIComponent(replayId)}`;
}

function replayShareUrl(replay, card = null) {
  const url = new URL(replayUrl(replay.replayId, card?.cardId), window.location.origin);
  if (!card) url.searchParams.set('mode', state.mode || 'full');
  return url;
}

function cardShareText(replay, card) {
  const link = replayShareUrl(replay, card).href;
  return `${cardHeadline(card)} ${cardDescription(card)}\n\nCatch up with GeckoReplay.\n${link}`;
}

function replayShareText(replay) {
  const selected = cardOrderFor(replay, 'quick').map((index) => replay.cards[index]).filter(Boolean);
  const link = replayShareUrl(replay).href;
  return `${periodLabel(replay.period)}: ${selected.map((card) => `${cardHeadline(card)} ${cardDescription(card)}`).join(' ')}\n\nCatch up with GeckoReplay.\n${link}`;
}

function shareMenu(replay, card = null) {
  const isCard = Boolean(card);
  const link = replayShareUrl(replay, card).href;
  const text = isCard ? cardShareText(replay, card) : replayShareText(replay);
  const encodedText = encodeURIComponent(text);
  const encodedLink = encodeURIComponent(link);
  const imageBase = isCard ? `/api/replay/${encodeURIComponent(replay.replayId)}/card/${encodeURIComponent(card.cardId)}/image` : null;
  return `<details class="share-menu"><summary>Share ${isCard ? 'story' : 'replay'}</summary><div class="share-menu-actions"><button type="button" class="text-button" data-share-action="copy" data-share-id="${escapeHtml(card?.cardId || '')}" data-share-replay="${escapeHtml(replay.replayId)}">Copy</button><a class="text-button" href="https://twitter.com/intent/tweet?text=${encodedText}" target="_blank" rel="noreferrer">X</a><a class="text-button" href="https://wa.me/?text=${encodedText}" target="_blank" rel="noreferrer">WhatsApp</a><a class="text-button" href="https://t.me/share/url?url=${encodedLink}&text=${encodeURIComponent(isCard ? cardHeadline(card) : periodLabel(replay.period))}" target="_blank" rel="noreferrer">Telegram</a>${imageBase ? `<a class="text-button" href="${imageBase}?format=portrait" download>Portrait image</a><a class="text-button" href="${imageBase}?format=landscape" download>Landscape image</a>` : ''}${typeof navigator.share === 'function' ? `<button type="button" class="text-button" data-share-action="native" data-share-id="${escapeHtml(card?.cardId || '')}" data-share-replay="${escapeHtml(replay.replayId)}">Device share</button>` : ''}</div></details>`;
}

function go(path) {
  history.pushState({}, '', path);
  loadRoute();
}

const SUMMARY_STORIES = new Set(['period-overview', 'period-performance-gainers', 'period-performance-losers', 'volume-leaderboard', 'volume-shift', 'volume-dominance', 'volume-to-market-cap', 'market-cap-rank-shift', 'solana-token-volume', 'solana-pool-volume-leaderboard', 'solana-pool-activity-change']);

function cardIsSummary(card) {
  return SUMMARY_STORIES.has(card.storyType || card.ruleId) || ['leaderboard', 'market-overview'].includes(card.presentation);
}

function cardOrderFor(replay, mode) {
  const indexed = replay.cards.map((card, index) => ({ card, index }));
  if (mode === 'quick') {
    const ranked = [...indexed].sort((a, b) => Number(cardIsSummary(b.card)) - Number(cardIsSummary(a.card)) || Number(b.card.importanceScore || 0) - Number(a.card.importanceScore || 0) || new Date(a.card.observationTimestamp).getTime() - new Date(b.card.observationTimestamp).getTime());
    const chosen = [];
    const seenSubjects = new Set();
    let solanaPoolStoryChosen = false;
    const marketOverview = indexed.find((item) => item.card.ruleId === 'period-overview');
    const targetCount = Math.min(5, replay.cards.length);
    const isPoolStory = (card) => card.ruleId === 'solana-pool-volume-leaderboard' || card.ruleId === 'solana-pool-activity-change';
    const eligible = (item) => {
      if (!item || chosen.includes(item.index)) return false;
      const subject = item.card.subject?.id || item.card.cardId;
      if (seenSubjects.has(subject)) return false;
      if (isPoolStory(item.card) && solanaPoolStoryChosen) return false;
      return true;
    };
    const choose = (item) => {
      if (!eligible(item)) return false;
      chosen.push(item.index);
      seenSubjects.add(item.card.subject?.id || item.card.cardId);
      if (isPoolStory(item.card)) solanaPoolStoryChosen = true;
      return true;
    };
    const pick = (...predicates) => {
      for (const predicate of predicates) {
        const item = ranked.find((candidate) => eligible(candidate) && predicate(candidate.card));
        if (choose(item)) return item;
      }
      return null;
    };
    choose(marketOverview);

    // These are soft editorial preferences: together they make the short
    // replay representative without forcing a category quota.
    pick(
      (card) => card.ruleId === 'period-performance-gainers' && Math.abs(Number(card.supportingStatistics?.entries?.[0]?.changePct)) >= 1,
      (card) => ['winning-streak', 'rally-retention', 'major-recovery', 'recovery-from-low-story', 'period-high-story'].includes(card.ruleId),
      (card) => card.ruleId === 'period-performance-gainers',
    );
    pick(
      (card) => card.ruleId === 'period-performance-losers' && Math.abs(Number(card.supportingStatistics?.entries?.[0]?.changePct)) >= 1,
      (card) => ['losing-streak', 'major-surrenders-gains', 'period-low-story', 'decline-from-high-story'].includes(card.ruleId),
      (card) => card.ruleId === 'period-performance-losers',
    );
    pick(
      (card) => ['volume-leaderboard', 'volume-dominance', 'volume-to-market-cap', 'btc-relative-performance', 'market-relative-performance'].includes(card.ruleId),
      (card) => card.category === 'trading-activity' || card.category === 'comparisons',
    );
    pick(
      (card) => card.ruleId === 'solana-pool-activity-change',
      (card) => card.ruleId === 'solana-pool-volume-leaderboard',
      (card) => card.category === 'solana-ecosystem' || card.ruleId.startsWith('solana-'),
    );

    for (const item of ranked) {
      if (chosen.length >= targetCount) break;
      choose(item);
    }
    return chosen;
  }
  const summary = indexed.filter((item) => cardIsSummary(item.card)).sort((a, b) => new Date(a.card.observationTimestamp).getTime() - new Date(b.card.observationTimestamp).getTime());
  const chronological = indexed.filter((item) => !cardIsSummary(item.card)).sort((a, b) => new Date(a.card.observationTimestamp).getTime() - new Date(b.card.observationTimestamp).getTime());
  return [...summary, ...chronological].map((item) => item.index);
}

function orderedCard(position) {
  const sourceIndex = state.cardOrder[position];
  return sourceIndex === undefined ? null : state.replay?.cards?.[sourceIndex] || null;
}

async function loadRoute() {
  const currentRoute = route();
  if (currentRoute.type === 'home') return renderHome();
  if (currentRoute.type === 'missing') return renderError('That replay route is not available.', 'Choose a period to start a new catch-up.');

  const requestId = ++state.requestId;
  state.animationId += 1;
  state.loading = true;
  renderLoading(currentRoute.type === 'period' ? `Loading ${periodLabel(currentRoute.period).toLowerCase()}…` : 'Loading replay…');
  try {
    const endpoint = currentRoute.type === 'period'
      ? `/api/replay?period=${encodeURIComponent(currentRoute.period)}`
      : `/api/replay/${encodeURIComponent(currentRoute.replayId)}`;
    const response = await fetch(endpoint, { headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (requestId !== state.requestId) return;
    if (!response.ok) throw new Error(payload.error || 'Replay could not be loaded.');
    state.replay = payload;
    state.mode = currentRoute.mode || 'full';
    state.cardOrder = cardOrderFor(payload, state.mode);
    const requestedIndex = currentRoute.cardId ? state.cardOrder.findIndex((sourceIndex) => payload.cards[sourceIndex]?.cardId === currentRoute.cardId) : 0;
    if (currentRoute.cardId && requestedIndex < 0) throw new Error('That card is not available in this replay.');
    state.index = Math.max(0, requestedIndex);
    state.reviewed = new Set([...Array(state.index).keys()]);
    state.reviewHistory = [...Array(state.index).keys()].map((index) => ({ index, wasReviewed: false }));
    state.expanded = new Set();
    state.animating = false;
    state.pendingTransition = null;
    state.loading = false;
    renderReplay();
  } catch (error) {
    if (requestId !== state.requestId) return;
    state.loading = false;
    renderError(error.message || 'Replay could not be loaded.', 'The persisted snapshot may be missing or the server may be unavailable.');
  }
}

function renderLoading(message) {
  app.innerHTML = `<section class="state-panel"><div class="spinner" aria-hidden="true"></div><p>${escapeHtml(message)}</p><small>Using the existing replay snapshot where available.</small></section>`;
}

function renderError(title, detail) {
  app.innerHTML = `<section class="state-panel state-error"><p class="section-kicker">Replay unavailable</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p><a class="button button-primary" href="/">Choose a replay period</a></section>`;
}

function renderHome() {
  app.innerHTML = `
    <section class="home-panel">
      <div class="home-copy">
        <p class="section-kicker">GeckoReplay</p>
        <h1>Life gets busy. Crypto doesn't stop.</h1>
        <p class="home-lede">Catch up in 60 seconds.</p>
        <p class="home-supporting">Swipe through the biggest crypto market developments you missed — without spending hours scrolling.</p>
      </div>
      <form class="start-panel" data-home-form>
        <div>
          <p class="field-label">How long were you away?</p>
          <div class="period-options" role="group" aria-label="Replay period">
            ${PERIODS.map((period) => `<button type="button" class="period-option${period.key === '7d' ? ' selected' : ''}" data-period="${period.key}" aria-pressed="${period.key === '7d'}"><span>${escapeHtml(period.label)}</span><span class="radio-mark" aria-hidden="true"></span></button>`).join('')}
          </div>
        </div>
        <div>
          <p class="field-label">How much time do you have?</p>
          <div class="mode-options" role="group" aria-label="Reading mode">
            <button type="button" class="mode-option selected" data-mode="quick" aria-pressed="true"><span><strong>60-second catch-up</strong><small>The essential stories first.</small></span><span class="radio-mark"></span></button>
            <button type="button" class="mode-option" data-mode="full" aria-pressed="false"><span><strong>Full catch-up</strong><small>More stories and how they unfolded.</small></span><span class="radio-mark"></span></button>
          </div>
        </div>
        <button type="submit" class="button button-primary button-wide">Catch me up</button>
        <p class="start-note">Built from historical market data and trading activity from selected Solana pools.</p>
      </form>
    </section>
    <section class="how-it-works">
      <div class="section-heading"><p class="section-kicker">Three moves</p><h2>Catch up without the noise.</h2></div>
      <ol class="steps">
        <li><span class="step-number">1</span><span>Choose how long you've been away.</span></li>
        <li><span class="step-number">2</span><span>Choose a quick brief or the full catch-up.</span></li>
        <li><span class="step-number">3</span><span>Swipe through the stories in context.</span></li>
      </ol>
    </section>
    <section class="solana-note">
      <div class="solana-orb" aria-hidden="true"></div>
      <div><p class="section-kicker">Also on-chain</p><h2>See what happened on Solana, too.</h2><p>When completed OHLCV data is available, monitored Solana pool activity appears alongside market developments—with its sample scope clearly labeled.</p></div>
    </section>
    <section class="distribution-panel" aria-label="Email updates">
      <div class="distribution-intro"><p class="section-kicker">Future highlights</p><h2>Too busy to keep up?</h2><p>Get the most interesting crypto developments delivered to your inbox.</p><p class="distribution-status" data-email-status>Checking email delivery…</p></div>
      <form class="subscription-form" data-subscribe-form>
        <label class="field-label" for="subscriber-email">Email address</label>
        <input id="subscriber-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required>
        <div class="frequency-options" role="group" aria-label="Digest frequency">
          <button type="button" class="frequency-option selected" data-frequency="daily" aria-pressed="true">Get the daily digest</button>
          <button type="button" class="frequency-option" data-frequency="weekly" aria-pressed="false">Get the weekly digest</button>
          <button type="button" class="frequency-option" data-frequency="both" aria-pressed="false">Get both</button>
        </div>
        <label class="consent-line"><input type="checkbox" name="consent" required><span>I agree to receive the selected digest and can unsubscribe anytime.</span></label>
        <button type="submit" class="button button-primary button-wide">Subscribe</button>
        <p class="form-status" data-subscription-status role="status"></p>
      </form>
    </section>`;

  let selectedPeriod = '7d';
  let selectedMode = 'quick';
  app.querySelectorAll('[data-period]').forEach((button) => button.addEventListener('click', () => {
    selectedPeriod = button.dataset.period;
    app.querySelectorAll('[data-period]').forEach((item) => {
      const selected = item.dataset.period === selectedPeriod;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
  }));
  app.querySelector('[data-home-form]').addEventListener('submit', (event) => {
    event.preventDefault();
    go(`/replay/${selectedPeriod}?mode=${selectedMode}`);
  });
  app.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => {
    selectedMode = button.dataset.mode;
    app.querySelectorAll('[data-mode]').forEach((item) => {
      const selected = item.dataset.mode === selectedMode;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
  }));
  let frequencies = ['daily'];
  app.querySelectorAll('[data-frequency]').forEach((button) => button.addEventListener('click', () => {
    const value = button.dataset.frequency;
    frequencies = value === 'both' ? ['daily', 'weekly'] : [value];
    app.querySelectorAll('[data-frequency]').forEach((item) => {
      const selected = item.dataset.frequency === value;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
  }));
  fetch('/api/distribution/status', { headers: { Accept: 'application/json' } }).then((response) => response.json()).then((payload) => {
    const status = app.querySelector('[data-email-status]');
    const subscriptionForm = app.querySelector('[data-subscribe-form]');
    if (subscriptionForm && payload.emailMode !== 'live') subscriptionForm.hidden = true;
    if (status) status.textContent = [payload.message, payload.storageMessage].filter(Boolean).join(' ');
  }).catch(() => {
    const status = app.querySelector('[data-email-status]');
    if (status) status.textContent = 'Email delivery status unavailable.';
  });
  app.querySelector('[data-subscribe-form]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = form.querySelector('[data-subscription-status]');
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    status.textContent = 'Saving your preference…';
    try {
      const response = await fetch('/api/subscriptions', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email: form.elements.email.value, frequencies, consent: form.elements.consent.checked }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || payload.message || 'Subscription could not be saved.');
      status.innerHTML = `${escapeHtml(payload.message || 'Subscription saved.')} ${payload.confirmationUrl ? `<a href="${escapeHtml(payload.confirmationUrl)}">Confirm locally</a>` : ''}`;
      form.reset();
    } catch (error) {
      status.textContent = error.message || 'Subscription could not be saved.';
    } finally {
      button.disabled = false;
    }
  });
}

function dayPosition(replay, card) {
  if (cardIsSummary(card)) {
    return ({ '24h': '24-hour overview', '3d': '3-day overview', '7d': '7-day overview', '30d': '30-day overview' })[replay.period] || 'Period overview';
  }
  const start = new Date(replay.window.start).getTime();
  const observation = new Date(card.observationTimestamp).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(observation)) return '';
  const periodCount = replay.period === '24h' ? 24 : Number(replay.period.replace('d', ''));
  const days = Math.min(periodCount, Math.max(1, Math.floor((observation - start) / (24 * 60 * 60 * 1000)) + 1));
  const hours = Math.min(periodCount, Math.max(1, Math.floor((observation - start) / (60 * 60 * 1000)) + 1));
  return replay.period === '24h' ? `Hour ${hours}` : `Day ${days} of ${periodCount}`;
}

function periodPhrase(card) {
  return ({ '24h': 'the last 24 hours', '3d': 'the last 3 days', '7d': 'the last 7 days', '30d': 'the last 30 days' })[card.period] || 'this replay period';
}

function entryName(entry) {
  const name = entry?.name || entry?.id || entry?.address || 'Asset';
  if (!entry?.address || !entry?.name) return name;
  return `${name} · ${entry.address.slice(0, 6)}…${entry.address.slice(-4)}`;
}

function leaderboardDescription(evidence, formatter, label) {
  const entries = Array.isArray(evidence.entries) ? evidence.entries : [];
  return entries.length ? `${entries.slice(0, 5).map((entry) => `${entryName(entry)} ${formatter(entry)}`).join('; ')}. Ranked by ${label}.` : null;
}

function humanJoin(names) {
  if (names.length <= 1) return names[0] || 'These assets';
  if (names.length === 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
}

function streakUnit(evidence) {
  if (evidence.intervalLabel === 'daily') return 'days';
  if (evidence.intervalLabel === 'hourly') return 'hours';
  return evidence.intervalLabel ? `${evidence.intervalLabel} observations` : 'observations';
}

function recoveryHeadline(subject, evidence) {
  const recovered = Number(evidence.recoveryFractionPct);
  if (!Number.isFinite(recovered)) return `${subject} recovered after an earlier selloff.`;
  const amount = formatPercent(recovered, { digits: 0 });
  return `${subject} recovered ${recovered < 100 ? 'nearly ' : ''}${amount} of its earlier losses.`;
}

function surrenderedGainsHeadline(subject, evidence) {
  const surrendered = Number(evidence.surrenderFractionPct);
  if (!Number.isFinite(surrendered)) return `${subject} reversed after an earlier rally.`;
  if (surrendered > 100 && Number.isFinite(Number(evidence.returnFromAnchorPct)) && Number(evidence.returnFromAnchorPct) < 0) return `${subject} erased its earlier rally and fell even further.`;
  const amount = formatPercent(surrendered, { digits: 0 });
  return `${subject} gave back ${surrendered < 100 ? 'nearly ' : ''}${amount} of an earlier rally.`;
}

function periodOverviewHeadline(card, evidence, value) {
  const rising = Number(evidence.rising);
  const falling = Number(evidence.falling);
  if (Number.isFinite(value) && Math.abs(value) < 0.5 && Number.isFinite(rising) && Number.isFinite(falling) && rising !== falling) {
    const window = ({ '24h': 'the last 24 hours', '3d': 'three days', '7d': 'week', '30d': 'month' })[card.period] || periodPhrase(card);
    return `Crypto ended the ${window} nearly unchanged, but most monitored coins ${falling > rising ? 'fell' : 'gained'}.`;
  }
  return `Crypto ${card.primaryMetric?.direction === 'down' ? 'fell' : 'rose'} ${formatPercent(Math.abs(value))} over ${periodPhrase(card)}.`;
}

function poolActivityHeadline(evidence) {
  const leader = Array.isArray(evidence.entries) ? evidence.entries[0] : null;
  const change = Number(leader?.changePct);
  if (!leader || !Number.isFinite(change)) return 'Solana pool activity changed across the monitored sample.';
  return `${entryName(leader)} pool activity ${change < 0 ? 'fell' : 'rose'} ${formatPercent(change, { absolute: true, digits: 0 })} versus the preceding period.`;
}

function cardHeadline(card) {
  const evidence = card.supportingStatistics || {};
  const value = Number(card.primaryMetric?.value);
  const subject = card.subject?.name || 'The asset';
  const direction = card.primaryMetric?.direction;
  const multiple = Number.isFinite(value) ? `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}×` : 'several times';
  if (Array.isArray(evidence.relatedAssets) && evidence.relatedAssets.length > 1) {
    const names = evidence.relatedAssets.map((item) => item.name).filter(Boolean);
    const nameText = names.length > 2 ? `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}` : names.join(' and ');
    return `${nameText} ${direction === 'down' ? 'fell' : 'rallied'} together.`;
  }
  if (card.ruleId === 'period-overview') return periodOverviewHeadline(card, evidence, value);
  if (card.ruleId === 'period-performance-gainers') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} was the biggest monitored gainer over ${periodPhrase(card)} at +${formatPercent(leader.changePct, { absolute: true })}.` : `The biggest monitored gainers over ${periodPhrase(card)}.`;
  }
  if (card.ruleId === 'period-performance-losers') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} was the biggest monitored loser over ${periodPhrase(card)} at −${formatPercent(leader.changePct, { absolute: true })}.` : `The biggest monitored losers over ${periodPhrase(card)}.`;
  }
  if (card.ruleId === 'volume-leaderboard') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} led average reported volume over ${periodPhrase(card)} at ${formatUsd(leader.averageReportedVolumeUsd)}.` : `The most traded monitored cryptocurrencies over ${periodPhrase(card)}.`;
  }
  if (card.ruleId === 'volume-shift') {
    const leader = evidence.entries?.[0];
    const change = Number(leader?.changePct);
    return leader && Number.isFinite(change) ? `${entryName(leader)} reported volume ${change < 0 ? 'fell' : 'rose'} ${formatPercent(change, { absolute: true, digits: 0 })} versus the preceding period.` : 'Reported volume changed most across these monitored assets.';
  }
  if (card.ruleId === 'volume-dominance') {
    const leaders = Array.isArray(evidence.entries) ? evidence.entries : [];
    const topCount = Number(leaders[0]?.topThreeObservations);
    const observations = Number(leaders[0]?.observations);
    const names = leaders.filter((entry) => Number(entry.topThreeObservations) === topCount).slice(0, 3).map(entryName);
    if (Number.isFinite(topCount) && Number.isFinite(observations) && names.length) return topCount === observations
      ? `${humanJoin(names)} led reported volume throughout the period.`
      : `${humanJoin(names)} appeared most often among the period's top-three volume leaders.`;
    return 'These assets appeared most often among the monitored volume leaders.';
  }
  if (card.ruleId === 'volume-to-market-cap') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} had the highest average volume relative to market cap.` : 'These assets traded the most relative to their market caps.';
  }
  if (card.ruleId === 'volume-record') return `${subject} set its highest observed volume in the available lookback.`;
  if (card.ruleId === 'market-cap-rank-shift') return 'These assets moved most in monitored market-cap rank.';
  if (card.ruleId === 'btc-relative-performance') return `${subject} outperformed Bitcoin by ${formatPercent(Math.abs(value))}.`;
  if (card.ruleId === 'market-relative-performance') return `${subject} outpaced the global market by ${formatPercent(Math.abs(value))}.`;
  if (card.ruleId === 'lesser-known-outperformance') return `${subject} was a monitored standout beyond the top five.`;
  if (card.ruleId === 'rank-resilience') return `${subject} held a top monitored rank despite a price decline.`;
  if (card.ruleId === 'winning-streak' || card.ruleId === 'losing-streak') {
    const cumulative = Number.isFinite(Number(evidence.cumulativeReturnPct)) ? Number(evidence.cumulativeReturnPct) : value;
    const directionWord = direction === 'down' ? 'lost' : 'gained';
    return `${subject} ${directionWord} ${formatPercent(cumulative, { absolute: true })} over ${formatNumber(evidence.consecutiveIntervals, 0)} consecutive ${streakUnit(evidence)}.`;
  }
  if (card.ruleId === 'recovery-from-low-story') return `${subject} recovered ${formatPercent(Math.abs(value))} from its recent low.`;
  if (card.ruleId === 'decline-from-high-story') return `${subject} fell ${formatPercent(Math.abs(value))} from its recent high.`;
  if (card.ruleId === 'period-high-story') return `${subject} finished at a new period high.`;
  if (card.ruleId === 'period-low-story') return `${subject} finished at a new period low.`;
  if (card.ruleId === 'range-without-change') return `${subject} ended nearly unchanged after a wide swing.`;
  if (card.ruleId === 'rally-retention') {
    const retained = Number(evidence.gainRetainedPct);
    return Number.isFinite(retained) && retained >= 80
      ? `${subject} held on to over ${formatPercent(retained, { digits: 0 })} of its earlier gains.`
      : `${subject} kept most of an earlier rally.`;
  }
  if (card.ruleId === 'rally-reversal-story') return `${subject} gave back most of an earlier rally.`;
  if (card.ruleId === 'solana-token-volume') return `The most traded monitored Solana tokens over ${periodPhrase(card)}.`;
  if (card.ruleId === 'solana-pool-volume-leaderboard') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} led monitored Solana pool activity over ${periodPhrase(card)} with ${formatUsd(leader.completedCandleVolumeUsd)} in completed candle volume.` : `The most active monitored Solana pools over ${periodPhrase(card)}.`;
  }
  if (card.ruleId === 'solana-pool-activity-change') return poolActivityHeadline(evidence);
  if (card.ruleId === 'global-significant-rally' || card.ruleId === 'global-significant-selloff') return `Global crypto market cap ${direction === 'down' ? 'fell' : 'climbed'} ${formatPercent(Math.abs(value))}.`;
  if (card.ruleId === 'global-recovery' || card.ruleId === 'major-recovery') return recoveryHeadline(subject, evidence);
  if (card.ruleId === 'global-reversal' || card.ruleId === 'major-surrenders-gains') return surrenderedGainsHeadline(subject, evidence);
  if (card.ruleId === 'global-volume-anomaly') return `Global trading volume jumped to ${multiple} its recent level.`;
  if (card.ruleId === 'broad-rally-participation' || card.ruleId === 'broad-selloff-participation') return `${formatNumber(direction === 'up' ? evidence.rising : evidence.falling, 0)} of ${formatNumber(evidence.coveredAssets, 0)} tracked cryptocurrencies ${direction === 'up' ? 'rose' : 'fell'}.`;
  if (card.ruleId === 'market-volatility') return 'Crypto prices moved in a much wider range.';
  if (card.ruleId === 'major-period-extreme') return `${subject} hit a new period ${direction === 'low' ? 'low' : 'high'}.`;
  if (card.ruleId === 'recovery-from-period-low') return `${subject} bounced ${formatPercent(Math.abs(value))} from its period low.`;
  if (card.ruleId === 'collapse-from-period-high') return `${subject} gave back ${formatPercent(Math.abs(value))} from its period high.`;
  if (card.ruleId === 'reported-volume-2x' || card.ruleId === 'reported-volume-4x') return `${subject}'s trading volume jumped to ${multiple} its recent level.`;
  if (card.ruleId === 'rising-volume-rising-price') return `${subject} rose as trading volume jumped.`;
  if (card.ruleId === 'rising-volume-falling-price') return `${subject} fell as trading volume surged.`;
  if (card.ruleId === 'high-volume-flat-price') return `${subject} traded heavily without a big price move.`;
  if (card.ruleId === 'price-move-low-volume') return `${subject} ${Number(evidence.priceChangePct) < 0 ? 'fell' : 'rose'} as trading activity cooled.`;
  if (card.ruleId === 'solana-pool-volume-increase' || card.ruleId === 'solana-pool-volume-decline') {
    const change = Number(evidence.baselineVolume) ? ((Number(evidence.aggregateVolume) - Number(evidence.baselineVolume)) / Math.abs(Number(evidence.baselineVolume))) * 100 : null;
    return Number.isFinite(change) ? `${formatNumber(evidence.poolCount, 0)} monitored Solana pools saw volume ${change < 0 ? 'fall' : 'rise'} ${formatPercent(Math.abs(change))}.` : `Trading volume ${direction === 'down' ? 'fell' : 'rose'} across the monitored Solana pools.`;
  }
  if (card.ruleId === 'solana-pool-exceptional-activity') return 'A monitored Solana pool saw trading volume jump.';
  if (card.ruleId === 'solana-ecosystem-outperformance') return 'Selected Solana ecosystem assets outpaced the global market.';
  if (card.ruleId === 'market-cap-growth') return `${subject}'s market cap grew ${formatPercent(Math.abs(value))}.`;
  if (card.ruleId === 'sustained-price-rally') return `${subject} gained ${formatPercent(Math.abs(value))} across the observed intervals.`;
  return `${subject} ${direction === 'down' ? 'fell' : direction === 'up' ? 'rose' : 'changed'} ${formatPercent(Math.abs(value))}.`;
}

function solanaPoolActivityDescription(replay, card) {
  if (card?.ruleId !== 'solana-pool-activity-change') return null;
  const summary = replay?.summary?.solana;
  const evidence = card.supportingStatistics || {};
  const current = Number(summary?.aggregateNonOverlappingCandleVolumeUsd);
  const previous = Number(summary?.precedingAggregateNonOverlappingCandleVolumeUsd);
  const change = Number(summary?.aggregateVolumeChangePct);
  const pools = Number(summary?.coveredPoolCount ?? summary?.selectedPoolCount);
  const observed = Number(summary?.observedCandles);
  const expected = Number(summary?.expectedCandles);
  const exceptional = Array.isArray(evidence.entries) ? [...evidence.entries].sort((a, b) => Number(b.changePct) - Number(a.changePct))[0] : null;
  if (![current, previous, change, pools].every(Number.isFinite) || !exceptional) return null;
  const range = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  };
  const currentRange = summary.currentPeriod ? `${range(summary.currentPeriod.start)}–${range(summary.currentPeriod.end)}` : null;
  const previousRange = summary.precedingPeriod ? `${range(summary.precedingPeriod.start)}–${range(summary.precedingPeriod.end)}` : null;
  const coverage = Number.isFinite(observed) && Number.isFinite(expected) ? ` with ${observed} of ${expected} expected candles` : '';
  const periodContext = currentRange && previousRange ? ` (${currentRange} versus ${previousRange})` : '';
  return `Monitored Solana pool volume ${change < 0 ? 'fell' : 'rose'} ${formatPercent(Math.abs(change), { absolute: true, digits: 1 })}, from ${formatUsd(previous)} to ${formatUsd(current)}, across ${formatNumber(pools, 0)} selected pools${coverage}${periodContext}. ${entryName(exceptional)} ${Number(exceptional.changePct) < 0 ? 'fell' : 'rose'} ${formatPercent(Math.abs(Number(exceptional.changePct)), { absolute: true, digits: 0 })}, from ${formatUsd(exceptional.precedingVolumeUsd)} to ${formatUsd(exceptional.currentVolumeUsd)}. This is selected pool activity, not network-wide Solana volume.`;
}

function cardDescription(card, replay = state.replay) {
  const evidence = card.supportingStatistics || {};
  const subject = card.subject?.name || 'The asset';
  if (Array.isArray(evidence.relatedAssets) && evidence.relatedAssets.length > 1) return `${evidence.relatedAssets.map((item) => `${item.name} ${formatPercent(item.changePct, { signed: true })}`).join('; ')} over the same observation interval.`;
  if (card.ruleId === 'period-overview') return `${formatNumber(evidence.rising, 0)} of ${formatNumber(evidence.coveredAssets, 0)} monitored assets gained; Bitcoin ${formatPercent(evidence.bitcoinReturnPct, { signed: true })}, Ethereum ${formatPercent(evidence.ethereumReturnPct, { signed: true })}, and Solana ${formatPercent(evidence.solanaReturnPct, { signed: true })}.`;
  if (card.ruleId === 'period-performance-gainers') return leaderboardDescription(evidence, (entry) => `+${formatPercent(entry.changePct, { absolute: true })}`, 'matching-period return');
  if (card.ruleId === 'period-performance-losers') return leaderboardDescription(evidence, (entry) => `−${formatPercent(entry.changePct, { absolute: true })}`, 'matching-period return');
  if (card.ruleId === 'volume-leaderboard' || card.ruleId === 'solana-token-volume') return leaderboardDescription(evidence, (entry) => `${formatUsd(entry.averageReportedVolumeUsd)} average reported volume`, 'average reported volume, not cumulative turnover');
  if (card.ruleId === 'volume-shift') return leaderboardDescription(evidence, (entry) => `${formatPercent(entry.changePct, { signed: true })} versus the preceding period`, 'change in average reported volume');
  if (card.ruleId === 'volume-dominance') return leaderboardDescription(evidence, (entry) => `top-three leader in ${formatNumber(entry.topThreeObservations, 0)} of ${formatNumber(entry.observations, 0)} observations`, 'reported volume rank');
  if (card.ruleId === 'volume-to-market-cap') return leaderboardDescription(evidence, (entry) => `${Number(entry.volumeToMarketCap).toLocaleString('en-US', { maximumFractionDigits: 2 })}× volume-to-market-cap`, 'reported volume divided by market cap');
  if (card.ruleId === 'volume-record') return `Reported volume reached ${formatUsd(evidence.reportedVolume)}, ${formatPercent(Math.abs(evidence.changePct))} above the previous observed maximum.`;
  if (card.ruleId === 'market-cap-rank-shift') return leaderboardDescription(evidence, (entry) => `${ordinal(entry.startRank)} to ${ordinal(entry.endRank)} (${entry.change > 0 ? 'up' : 'down'} ${formatNumber(Math.abs(entry.change), 0)} ${Math.abs(entry.change) === 1 ? 'place' : 'places'})`, 'market-cap rank within the monitored universe');
  if (card.ruleId === 'btc-relative-performance') return `${subject} changed ${formatPercent(evidence.assetReturnPct, { signed: true })}; Bitcoin changed ${formatPercent(evidence.bitcoinReturnPct, { signed: true })}.`;
  if (card.ruleId === 'market-relative-performance' || card.ruleId === 'lesser-known-outperformance') return `${subject} changed ${formatPercent(evidence.assetReturnPct, { signed: true })}; global market capitalization changed ${formatPercent(evidence.marketReturnPct, { signed: true })}.`;
  if (card.ruleId === 'rank-resilience') return `${subject} changed ${formatPercent(evidence.priceChangePct, { signed: true })} and ended ${ordinal(evidence.endRank)} among monitored market caps.`;
  if (card.ruleId === 'winning-streak' || card.ruleId === 'losing-streak') return `Price moved from ${formatUsd(evidence.startPrice)} to ${formatUsd(evidence.endPrice)} across ${formatNumber(evidence.consecutiveIntervals, 0)} consecutive ${evidence.intervalLabel || 'observed'} intervals.`;
  if (card.ruleId === 'recovery-from-low-story') return `Price moved from ${formatUsd(evidence.lowPrice)} to ${formatUsd(evidence.endPrice)} after falling ${formatPercent(Math.abs(evidence.declineFromStartPct))} from the period start.`;
  if (card.ruleId === 'decline-from-high-story') return `Price moved from ${formatUsd(evidence.highPrice)} to ${formatUsd(evidence.endPrice)} after rallying ${formatPercent(Math.abs(evidence.rallyFromStartPct))} from the period start.`;
  if (card.ruleId === 'period-high-story') return `The latest observed price was ${formatUsd(evidence.periodHighPrice)} versus ${formatUsd(evidence.startPrice)} at the period start.`;
  if (card.ruleId === 'period-low-story') return `The latest observed price was ${formatUsd(evidence.periodLowPrice)} versus ${formatUsd(evidence.startPrice)} at the period start.`;
  if (card.ruleId === 'range-without-change') return `The period ranged from ${formatUsd(evidence.periodLow)} to ${formatUsd(evidence.periodHigh)} while the start-to-end change was ${formatPercent(value, { signed: true })}.`;
  if (card.ruleId === 'rally-retention') return `Price rose ${formatPercent(Math.abs(evidence.rallyPct))} to ${formatUsd(evidence.peakPrice)} and ended at ${formatUsd(evidence.endPrice)}; ${formatPercent(Math.abs(evidence.gainRetainedPct))} of that gain remained.`;
  if (card.ruleId === 'rally-reversal-story') return `Price rose ${formatPercent(Math.abs(evidence.rallyPct))} from ${formatUsd(evidence.startPrice)} to ${formatUsd(evidence.peakPrice)} before ending at ${formatUsd(evidence.endPrice)}.`;
  if (card.ruleId === 'solana-pool-volume-leaderboard') return leaderboardDescription(evidence, (entry) => `${formatUsd(entry.completedCandleVolumeUsd)} completed candle volume`, 'completed pool candles, each counted once');
  if (card.ruleId === 'solana-pool-activity-change') return solanaPoolActivityDescription(replay, card) || leaderboardDescription(evidence, (entry) => `${formatPercent(entry.changePct, { signed: true })} versus the preceding period`, 'completed pool candle volume, with each candle counted once');
  if (card.ruleId === 'broad-rally-participation' || card.ruleId === 'broad-selloff-participation') return `${formatNumber(evidence.rising, 0)} tracked assets moved higher and ${formatNumber(evidence.falling, 0)} moved lower.`;
  if (card.ruleId === 'market-volatility') return `The spread between tracked returns was ${formatNumber(evidence.currentSpread, 2)} percentage points, versus ${formatNumber(evidence.baselineSpread, 2)} previously.`;
  if (card.ruleId === 'global-significant-rally' || card.ruleId === 'global-significant-selloff' || card.ruleId === 'market-cap-growth') return `Market cap moved from ${formatUsd(evidence.previousMarketCap)} to ${formatUsd(evidence.currentMarketCap)} during this interval.`;
  if (card.ruleId === 'price-move-low-volume') {
    const change = Number(evidence.baselineVolume) ? ((Number(evidence.reportedVolume) - Number(evidence.baselineVolume)) / Math.abs(Number(evidence.baselineVolume))) * 100 : null;
    return `Reported volume was ${formatUsd(evidence.reportedVolume)} versus ${formatUsd(evidence.baselineVolume)} recently — ${Number.isFinite(change) ? `${formatPercent(Math.abs(change))} lower` : 'below the recent level'}.`;
  }
  if (card.ruleId === 'global-volume-anomaly' || card.ruleId === 'reported-volume-2x' || card.ruleId === 'reported-volume-4x') return `Reported volume was ${formatUsd(evidence.reportedVolume ?? evidence.currentVolume)} versus ${formatUsd(evidence.baselineVolume)} recently.`;
  if (card.ruleId === 'token-rallies-against-market' || card.ruleId === 'token-declines-against-market') return `${subject} changed ${formatPercent(evidence.coinReturnPct, { signed: true })} while global market cap changed ${formatPercent(evidence.marketReturnPct, { signed: true })}.`;
  if (card.ruleId === 'major-period-extreme') return `The new ${card.primaryMetric?.direction === 'low' ? 'low' : 'high'} followed a move of ${formatPercent(Math.abs(card.primaryMetric?.value))} from the preceding range.`;
  if (card.ruleId === 'recovery-from-period-low') return `Price rose ${formatPercent(evidence.priceIncreaseFromLowPct, { signed: true })} from the low and is ${formatPercent(evidence.returnFromAnchorPct, { signed: true })} versus the earlier anchor.`;
  if (card.ruleId === 'collapse-from-period-high') return `Price fell ${formatPercent(evidence.priceDeclineFromPeakPct, { signed: true })} from the high and is ${formatPercent(evidence.returnFromAnchorPct, { signed: true })} versus the earlier anchor.`;
  if (card.ruleId === 'solana-pool-volume-increase' || card.ruleId === 'solana-pool-volume-decline') return `The monitored sample covered ${formatNumber(evidence.poolCount, 0)} pools: ${formatUsd(evidence.aggregateVolume)} observed volume versus ${formatUsd(evidence.baselineVolume)} in the preceding comparison.`;
  if (card.ruleId === 'solana-ecosystem-outperformance') return `${formatNumber(evidence.qualifyingAssets, 0)} of ${formatNumber(evidence.coveredAssets, 0)} selected ecosystem assets outperformed the global market.`;
  if (card.ruleId === 'rising-volume-rising-price' || card.ruleId === 'rising-volume-falling-price' || card.ruleId === 'high-volume-flat-price') return `Price changed ${formatPercent(evidence.priceChangePct, { signed: true })}; reported volume was ${formatUsd(evidence.reportedVolume)} versus ${formatUsd(evidence.baselineVolume)} recently.`;
  if (card.ruleId === 'sustained-price-rally') return `${formatNumber((evidence.intervalChangesPct || []).length, 0)} consecutive observations combined into the move.`;
  if (card.ruleId === 'major-recovery' || card.ruleId === 'global-recovery') {
    const anchor = evidence.anchorPrice ?? evidence.anchorMarketCap;
    const pivot = evidence.pivotPrice ?? evidence.pivotMarketCap;
    const current = evidence.currentPrice ?? evidence.currentMarketCap;
    const noun = evidence.anchorMarketCap !== undefined ? 'Market cap' : 'Price';
    return `${noun} fell from ${formatUsd(anchor)} to ${formatUsd(pivot)} before recovering to ${formatUsd(current)}; ${formatPercent(Math.abs(evidence.recoveryFractionPct))} of the earlier loss was recovered.`;
  }
  if (card.ruleId === 'major-surrenders-gains' || card.ruleId === 'global-reversal') {
    const anchor = evidence.anchorPrice ?? evidence.anchorMarketCap;
    const pivot = evidence.pivotPrice ?? evidence.pivotMarketCap;
    const current = evidence.currentPrice ?? evidence.currentMarketCap;
    const noun = evidence.anchorMarketCap !== undefined ? 'Market cap' : 'Price';
    return `${noun} rose from ${formatUsd(anchor)} to ${formatUsd(pivot)} before falling to ${formatUsd(current)}; ${formatPercent(Math.abs(evidence.surrenderFractionPct))} of the earlier gain was surrendered.`;
  }
  if (Number.isFinite(Number(evidence.previousPrice)) && Number.isFinite(Number(evidence.currentPrice))) return `Price moved from ${formatUsd(evidence.previousPrice)} to ${formatUsd(evidence.currentPrice)} during the interval.`;
  return card.description || card.explanation || null;
}

function metricText(card) {
  const value = Number(card.primaryMetric?.value);
  const unit = card.primaryMetric?.unit;
  if (!Number.isFinite(value)) return '—';
  if (unit === 'multiple') return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}×`;
  if (unit === 'percentage-points') return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} percentage points`;
  if (unit === 'usd') return formatUsd(value);
  if (unit === 'percent') {
    const signed = card.primaryMetric.direction === 'up' ? '+' : card.primaryMetric.direction === 'down' ? '−' : '';
    return `${signed}${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  }
  return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit || ''}`.trim();
}

function metricLabelFor(card) {
  if (card.ruleId === 'market-volatility') return 'return spread';
  if (card.ruleId === 'price-move-low-volume') return 'price change';
  if (card.primaryMetric?.unit === 'percentage-points') return 'market gap';
  if (card.primaryMetric?.unit === 'multiple') return 'recent volume level';
  return String(card.primaryMetric?.label || 'observed change').replaceAll('-', ' ');
}

function subjectMark(card) {
  const id = String(card.subject?.id || '').toLowerCase();
  if (id === 'bitcoin') return '₿';
  if (id === 'ethereum') return 'Ξ';
  if (id === 'solana') return '◎';
  if (card.subject?.type === 'global') return '◒';
  if (card.subject?.type === 'group') return '↗';
  return String(card.subject?.name || 'CR').slice(0, 2).toUpperCase();
}

function metricTone(card) {
  return card.primaryMetric?.direction === 'down' ? 'negative' : card.primaryMetric?.direction === 'up' ? 'positive' : '';
}

function chartForCard(card) {
  const evidence = card.supportingStatistics || {};
  if (card.ruleId === 'period-overview') return periodOverviewChart(evidence, card);
  if (Array.isArray(evidence.entries) && evidence.entries.length) return storyLeaderboard(evidence.entries, card);
  if (Array.isArray(evidence.relatedAssets) && evidence.relatedAssets.length > 1) return comparativeBars(evidence.relatedAssets);
  if (Number.isFinite(Number(evidence.participationPct))) return participationChart(evidence);
  if (Number.isFinite(Number(evidence.reportedVolume)) && Number.isFinite(Number(evidence.baselineVolume))) return volumeComparisonChart(evidence);
  if (Number.isFinite(Number(evidence.aggregateVolume)) && Number.isFinite(Number(evidence.baselineVolume))) return volumeComparisonChart(evidence);
  const points = (card.chartSeries || []).filter((point) => Number.isFinite(Number(point.value)));
  if (points.length === 2) return beforeAfterChart(points, card);
  if (points.length >= 3) return lineChart(points, card.primaryMetric?.direction);
  if (Number.isFinite(Number(evidence.previousMarketCap)) && Number.isFinite(Number(evidence.currentMarketCap))) return beforeAfterEvidence(evidence.previousMarketCap, evidence.currentMarketCap, card, 'Market cap');
  if (Number.isFinite(Number(evidence.previousPrice)) && Number.isFinite(Number(evidence.currentPrice))) return beforeAfterEvidence(evidence.previousPrice, evidence.currentPrice, card, 'Price');
  return '';
}

function formatObservationValue(value, card) {
  return card.subject?.type === 'global' || Number(value) >= 1e6 ? formatUsd(value) : `$${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function beforeAfterEvidence(start, end, card, label) {
  return `<div class="before-after-chart" aria-label="${escapeHtml(label)} before and after comparison"><div><span>Before</span><strong>${escapeHtml(formatObservationValue(start, card))}</strong></div><div><span>After</span><strong>${escapeHtml(formatObservationValue(end, card))}</strong></div><div><span>Change</span><strong class="${metricTone(card)}">${escapeHtml(metricText(card))}</strong></div></div>`;
}

function beforeAfterChart(points, card) {
  return beforeAfterEvidence(points[0].value, points.at(-1).value, card, 'Observed price');
}

function lineChart(points, direction) {
  const values = points.map((point) => Number(point.value));
  const min = Math.min(...values); const max = Math.max(...values); const spread = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const coords = points.map((point, index) => `${(index / Math.max(points.length - 1, 1)) * 100},${92 - ((Number(point.value) - min) / spread) * 72}`).join(' ');
  const color = direction === 'down' ? '#c75b54' : '#47896b';
  return `<div class="chart-wrap" role="img" aria-label="Actual observed price movement from ${escapeHtml(formatDate(points[0].timestamp, false))} to ${escapeHtml(formatDate(points.at(-1).timestamp, false))}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="chart-grid" d="M0 20H100 M0 56H100 M0 92H100"></path><polyline points="${coords}" fill="none" stroke="${color}" stroke-width="2.4" vector-effect="non-scaling-stroke"></polyline><circle cx="0" cy="${92 - ((Number(points[0].value) - min) / spread) * 72}" r="2.2" fill="${color}"></circle><circle cx="100" cy="${92 - ((Number(points.at(-1).value) - min) / spread) * 72}" r="2.2" fill="${color}"></circle></svg><div class="chart-labels"><span>${escapeHtml(formatDate(points[0].timestamp, false))}</span><span>${escapeHtml(formatDate(points.at(-1).timestamp, false))}</span></div></div>`;
}

function comparativeBars(items) {
  const max = Math.max(...items.map((item) => Math.abs(Number(item.changePct)) || 0), 1);
  return `<div class="bar-chart" aria-label="Comparative asset returns">${items.map((item) => { const value = Number(item.changePct); const width = Math.max(4, Math.abs(value) / max * 100); const tone = value < 0 ? 'bar-negative' : 'bar-positive'; return `<div class="bar-row"><span>${escapeHtml(item.name)}</span><div class="bar-track"><span class="bar ${tone}" style="width:${width}%"></span></div><strong>${escapeHtml(formatPercent(value, { signed: true }))}</strong></div>`; }).join('')}</div>`;
}

function periodOverviewChart(evidence, card) {
  const values = [
    ['Global market', evidence.marketReturnPct],
    ['Bitcoin', evidence.bitcoinReturnPct],
    ['Ethereum', evidence.ethereumReturnPct],
    ['Solana', evidence.solanaReturnPct],
  ];
  return `<div class="market-overview-grid" aria-label="Period market overview">${values.map(([label, value]) => `<div><span>${label}</span><strong class="${Number(value) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(formatPercent(value, { signed: true }))}</strong></div>`).join('')}<div><span>Monitored breadth</span><strong>${escapeHtml(formatNumber(evidence.rising, 0))} / ${escapeHtml(formatNumber(evidence.coveredAssets, 0))} up</strong></div></div>`;
}

function leaderboardValue(entry, card) {
  const id = card.ruleId;
  if (id === 'volume-leaderboard' || id === 'solana-token-volume') return formatUsd(entry.averageReportedVolumeUsd);
  if (id === 'solana-pool-volume-leaderboard') return formatUsd(entry.completedCandleVolumeUsd);
  if (id === 'volume-shift' || id === 'solana-pool-activity-change') return formatPercent(entry.changePct, { signed: true });
  if (id === 'volume-dominance') return `${formatNumber(entry.topThreeObservations, 0)}/${formatNumber(entry.observations, 0)}`;
  if (id === 'volume-to-market-cap') return `${Number(entry.volumeToMarketCap).toLocaleString('en-US', { maximumFractionDigits: 2 })}×`;
  if (id === 'market-cap-rank-shift') return `${entry.change > 0 ? '↑' : '↓'}${formatNumber(Math.abs(entry.change), 0)} places`;
  return formatPercent(entry.changePct, { signed: true });
}

function storyLeaderboard(entries, card) {
  const values = entries.map((entry) => Number(entry.changePct ?? entry.averageReportedVolumeUsd ?? entry.completedCandleVolumeUsd ?? entry.volumeToMarketCap ?? entry.change ?? 0));
  const max = Math.max(...values.map((value) => Math.abs(value)), 1);
  return `<div class="story-leaderboard" aria-label="${escapeHtml(cardHeadline(card))}">${entries.slice(0, 5).map((entry, index) => { const raw = Number(entry.changePct ?? entry.averageReportedVolumeUsd ?? entry.completedCandleVolumeUsd ?? entry.volumeToMarketCap ?? entry.change ?? 0); const width = Math.max(8, Math.abs(raw) / max * 100); const tone = Number(entry.changePct ?? entry.change ?? 0) < 0 ? 'bar-negative' : 'bar-positive'; return `<div class="story-leaderboard-row"><span class="story-rank">${index + 1}</span><span class="story-name">${escapeHtml(entryName(entry))}</span><div class="bar-track"><span class="bar ${tone}" style="width:${width}%"></span></div><strong>${escapeHtml(leaderboardValue(entry, card))}</strong></div>`; }).join('')}</div>`;
}

function participationChart(evidence) {
  const percentage = Math.max(0, Math.min(100, Number(evidence.participationPct)));
  return `<div class="participation-chart"><div class="participation-track"><span style="width:${percentage}%"></span></div><div class="chart-labels"><span>${escapeHtml(formatNumber(evidence.rising || evidence.falling, 0))} of ${escapeHtml(formatNumber(evidence.coveredAssets, 0))} assets</span><strong>${escapeHtml(formatPercent(percentage))}</strong></div></div>`;
}

function volumeComparisonChart(evidence) {
  const current = Number(evidence.reportedVolume ?? evidence.aggregateVolume); const baseline = Number(evidence.baselineVolume); const change = baseline ? ((current - baseline) / Math.abs(baseline)) * 100 : null;
  return `<div class="volume-comparison" aria-label="Observed volume compared with recent volume"><div><span>Observed</span><strong>${escapeHtml(formatUsd(current))}</strong></div><div><span>Recent level</span><strong>${escapeHtml(formatUsd(baseline))}</strong></div><div><span>Difference</span><strong class="${Number(change) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(Number.isFinite(change) ? `${formatPercent(Math.abs(change))} ${change < 0 ? 'lower' : 'higher'}` : '—')}</strong></div></div>`;
}

function renderCard(card, replay, index, { active = false, stackPosition = 0 } = {}) {
  const metricLabel = metricLabelFor(card);
  const sourceLink = card.source?.links?.[0] || 'https://www.coingecko.com/';
  const transitionClass = active && state.pendingTransition === 'rewind' ? ' rewind-enter' : '';
  return `<article class="replay-card${active ? ` active-card${transitionClass}` : ''}" data-category="${escapeHtml(card.category || '')}" data-card-index="${index}" data-stack-position="${stackPosition}" style="--stack-index:${stackPosition}; z-index:${Math.max(1, 4 - stackPosition)}" tabindex="${active ? '0' : '-1'}" aria-label="${escapeHtml(cardHeadline(card))}">
    <div class="card-topline"><span class="category-label"><span class="subject-mark" aria-hidden="true">${escapeHtml(subjectMark(card))}</span>${escapeHtml(categoryLabel(card.category))}</span><span>${escapeHtml(dayPosition(replay, card))}</span></div>
    <p class="card-date">${escapeHtml(formatDate(card.observationTimestamp))}</p>
    <h2>${escapeHtml(cardHeadline(card))}</h2>
    <div class="metric-block"><strong class="metric-value ${metricTone(card)}">${escapeHtml(metricText(card))}</strong><span>${escapeHtml(metricLabel)}</span></div>
    <p class="card-description">${escapeHtml(cardDescription(card))}</p>
    ${chartForCard(card)}
    <div class="card-footer"><a href="${escapeHtml(sourceLink)}" target="_blank" rel="noreferrer">View source</a><span class="card-actions"><button type="button" class="text-button" data-copy-card="${escapeHtml(card.cardId)}">Copy link</button>${shareMenu(replay, card)}</span></div>
  </article>`;
}

function renderCompletedRow(card, index, expanded) {
  return `<div class="completed-row${expanded ? ' expanded' : ''}"><button type="button" class="completed-toggle" data-review-index="${index}" aria-expanded="${expanded}"><span class="review-check" aria-hidden="true">✓</span><span class="completed-date">${escapeHtml(formatDate(card.observationTimestamp, false))}</span><span class="completed-headline">${escapeHtml(cardHeadline(card))}</span><strong class="completed-metric ${metricTone(card)}">${escapeHtml(metricText(card))}</strong><span class="expand-mark" aria-hidden="true">${expanded ? '−' : '+'}</span></button>${expanded ? `<div class="completed-preview">${renderCard(card, state.replay, index)}<button type="button" class="button button-secondary revisit-button" data-revisit-index="${index}">Revisit this card</button></div>` : ''}</div>`;
}

function renderProgress(replay, currentIndex) {
  const total = state.cardOrder.length || replay.cards.length;
  const shown = Math.min(currentIndex + 1, total);
  const progress = total ? Math.min(100, (state.reviewed.size / total) * 100) : 100;
  return `<div class="progress-copy"><span>${shown} of ${total || 0} stories</span><span>${escapeHtml(state.mode === 'quick' ? '60-second catch-up' : periodLabel(replay.period))}</span></div><div class="progress-track"><span style="width:${progress}%"></span></div>`;
}

function renderSummary(replay) {
  const summary = replay.summary || {};
  const solana = summary.solana || {};
  const market = summary.marketReturn || {};
  const majors = summary.majorReturns || {};
  const coverage = replay.coverage || {};
  const solanaComparison = Number.isFinite(Number(solana.aggregateVolumeChangePct))
    ? `<span class="summary-change ${Number(solana.aggregateVolumeChangePct) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(formatPercent(solana.aggregateVolumeChangePct, { signed: true }))} vs preceding period</span>`
    : '<span class="muted">Preceding-period comparison was not captured in this snapshot.</span>';
  const solanaSection = solana.sufficientData || solana.coveredPoolCount
    ? `<div class="summary-section solana-summary"><div><p class="section-kicker">Solana on-chain activity</p><h3>Monitored pool sample</h3></div><div class="summary-facts"><span>${escapeHtml(formatNumber(solana.coveredPoolCount || solana.selectedPoolCount, 0))} pools</span><span>${escapeHtml(formatUsd(solana.aggregateNonOverlappingCandleVolumeUsd))} observed volume</span>${solana.mostActivePool ? `<span>Most active: ${escapeHtml(solana.mostActivePool.name)}</span>` : ''}</div><div class="summary-comparison">${solanaComparison}</div><p class="summary-footnote">${escapeHtml(solana.dataCoverage !== undefined ? `Completed candle coverage: ${formatPercent(Number(solana.dataCoverage) * 100)}.` : 'Pool coverage is based on the selected monitored sample.')} This is not network-wide Solana volume.</p></div>`
    : `<div class="summary-section solana-summary"><p class="section-kicker">Solana on-chain activity</p><h3>Not enough completed pool data for this period.</h3><p class="summary-footnote">GeckoReplay does not fill gaps with estimates.</p></div>`;
  return `<section class="completion-panel"><div class="completion-heading"><span class="completion-mark" aria-hidden="true">✓</span><div><p class="section-kicker">Replay complete</p><h1>You're caught up!</h1><p>${escapeHtml(formatDate(replay.window.start, false))} — ${escapeHtml(formatDate(replay.window.end, false))}</p></div></div><div class="return-grid"><div><span>Global market</span><strong class="${Number(market.value) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(formatPercent(market.value, { signed: true }))}</strong></div><div><span>Bitcoin</span><strong class="${Number(majors.bitcoin?.value) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(formatPercent(majors.bitcoin?.value, { signed: true }))}</strong></div><div><span>Ethereum</span><strong class="${Number(majors.ethereum?.value) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(formatPercent(majors.ethereum?.value, { signed: true }))}</strong></div><div><span>Solana</span><strong class="${Number(majors.solana?.value) < 0 ? 'negative-text' : 'positive-text'}">${escapeHtml(formatPercent(majors.solana?.value, { signed: true }))}</strong></div></div><p class="reviewed-line">${escapeHtml(formatNumber(state.cardOrder.length || replay.cards.length, 0))} stories reviewed · ${escapeHtml(replay.window.granularity)} observations</p>${solanaSection}<div class="coverage-line"><span>Data coverage</span><span>${escapeHtml(formatNumber(coverage.coinHistorySuccessCount, 0))} detailed asset histories · ${escapeHtml(formatNumber(coverage.poolHistorySuccessCount, 0))} pool histories</span></div><div class="summary-actions"><a class="button button-secondary" href="/replay/${escapeHtml(replay.period)}?mode=${state.mode}">Replay this period</a><a class="button button-secondary" href="/">Choose another period</a><button type="button" class="button button-secondary" data-copy-replay="${escapeHtml(replay.replayId)}">Copy replay link</button>${shareMenu(replay)}<button type="button" class="button button-secondary" data-action="undo" ${state.reviewHistory.length ? '' : 'disabled'}>Undo last swipe</button></div></section>`;
}

function renderReplay() {
  const replay = state.replay;
  const cards = replay.cards || [];
  const total = state.cardOrder.length || cards.length;
  const complete = state.index >= total;
  const completed = [...state.reviewed].filter((index) => index < total).sort((a, b) => a - b);
  const collection = `<section class="collection-section"><div class="collection-heading"><div><p class="section-kicker">Completed</p><h2>Your catch-up trail</h2></div><span>${completed.length} reviewed</span></div><div class="collection-destination" aria-hidden="true"><span>${completed.length ? 'Next reviewed card settles here' : 'Reviewed cards settle here'}</span></div>${completed.length ? `<div class="completed-list">${completed.map((index) => renderCompletedRow(orderedCard(index), index, state.expanded.has(index))).join('')}</div>` : ''}</section>`;
  const hadPendingTransition = state.pendingTransition === 'rewind';
  state.pendingTransition = null;
  const deckCards = state.cardOrder.slice(state.index, state.index + 3).map((sourceIndex, offset) => renderCard(cards[sourceIndex], replay, sourceIndex, { active: offset === 0, stackPosition: offset })).reverse().join('');
  const historicalLabel = `Historical replay: ${formatDate(replay.window.start, false)} – ${formatDate(replay.window.end, false)}`;
  app.innerHTML = `<section class="replay-page"><div class="replay-nav"><a href="/" class="back-link">← Home</a><div class="period-switcher">${PERIODS.map((period) => `<a class="period-link${period.key === replay.period ? ' current' : ''}" href="/replay/${period.key}?mode=${state.mode}">${escapeHtml(period.key === '24h' ? '24h' : period.key)}</a>`).join('')}</div><span class="snapshot-note">${escapeHtml(state.mode === 'quick' ? '60-second catch-up' : 'Full catch-up')} · ${escapeHtml(historicalLabel)}</span></div><div class="replay-heading"><div><p class="section-kicker">${escapeHtml(periodLabel(replay.period))}</p><h1>What happened while you were away.</h1></div><div class="heading-actions"><button type="button" class="icon-button" data-copy-replay="${escapeHtml(replay.replayId)}" aria-label="Copy replay link">↗</button>${shareMenu(replay)}</div></div><div class="mode-switcher" role="group" aria-label="Reading mode"><a class="mode-link${state.mode === 'quick' ? ' current' : ''}" href="/replay/${replay.period}?mode=quick">60-second catch-up</a><a class="mode-link${state.mode === 'full' ? ' current' : ''}" href="/replay/${replay.period}?mode=full">Full catch-up</a></div><div class="progress-block">${renderProgress(replay, state.index)}</div>${complete ? renderSummary(replay) : `<section class="deck-section"><div class="deck-instruction"><span>${escapeHtml(state.mode === 'quick' ? 'High-signal stories' : 'Summary first, then chronological developments')}</span><span>Swipe a card to move on</span></div>${!hasSeenSwipeHint() ? '<div class="swipe-hint" data-swipe-hint><span aria-hidden="true">↔</span> Drag either way to move through the replay</div>' : ''}<div class="deck" data-deck>${deckCards}</div><div class="deck-controls"><button type="button" class="button button-secondary" data-action="previous" ${state.index === 0 ? 'disabled' : ''}>← Previous</button><button type="button" class="button button-secondary" data-action="undo" ${state.reviewHistory.length ? '' : 'disabled'}>Undo</button><button type="button" class="button button-secondary" data-action="next">${state.index === total - 1 ? 'Finish replay' : 'Next'} →</button></div></section>`}${collection}</section>`;
  bindReplayInteractions();
  if (hadPendingTransition) {
    const incoming = app.querySelector('.active-card.rewind-enter');
    if (incoming) {
      if (window.requestAnimationFrame) window.requestAnimationFrame(() => window.requestAnimationFrame(() => incoming.classList.remove('rewind-enter')));
      else incoming.classList.remove('rewind-enter');
    }
  }
}

async function copyText(value, message = 'Link copied') {
  try {
    await navigator.clipboard.writeText(value);
    showToast(message);
  } catch {
    showToast('Copy is unavailable in this browser');
  }
}

async function shareUrl(title, url, text = '') {
  if (typeof navigator.share !== 'function') return;
  try {
    await navigator.share({ title, text, url });
  } catch (error) {
    if (error?.name !== 'AbortError') showToast('Sharing is unavailable in this browser');
  }
}

function showToast(message) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast'; toast.textContent = message; document.body.append(toast);
  window.setTimeout(() => toast.remove(), 2200);
}

function updateCardRoute(index, replace = false) {
  const card = orderedCard(index);
  if (!card) return;
  const path = replayUrl(state.replay.replayId, card.cardId);
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
}

function finishReplayRoute() {
  history.replaceState({}, '', replayUrl(state.replay.replayId));
}

function completeSwipe(currentIndex) {
  const total = state.cardOrder.length || state.replay?.cards?.length || 0;
  if (currentIndex >= total) return;
  state.reviewHistory.push({ index: currentIndex, wasReviewed: state.reviewed.has(currentIndex) });
  state.reviewed.add(currentIndex);
  state.index = Math.min(total, currentIndex + 1);
  if (state.index < total) updateCardRoute(state.index);
  else finishReplayRoute();
  state.animating = false;
  renderReplay();
}

function commitSwipe(direction, velocity = 0) {
  const total = state.cardOrder.length || state.replay?.cards?.length || 0;
  const active = app.querySelector('.active-card');
  const deck = app.querySelector('[data-deck]');
  const destination = app.querySelector('.collection-destination');
  const currentIndex = state.index;
  if (!total || currentIndex >= total || !active || !deck || state.animating) return;

  state.animating = true;
  const animationId = ++state.animationId;
  markSwipeHintSeen();
  deck.classList.remove('is-dragging');
  deck.classList.add('is-animating');
  deck.style.setProperty('--stack-progress', '1');

  const activeRect = active.getBoundingClientRect();
  const destinationRect = destination?.getBoundingClientRect();
  const targetCenterX = destinationRect ? destinationRect.left + destinationRect.width / 2 : activeRect.left + activeRect.width / 2;
  const targetCenterY = destinationRect ? destinationRect.top + destinationRect.height / 2 : activeRect.top + activeRect.height * .82;
  const targetX = targetCenterX - (activeRect.left + activeRect.width / 2) + direction * 18;
  const targetY = targetCenterY - (activeRect.top + activeRect.height / 2);
  const targetScale = Math.max(.28, Math.min(.42, (destinationRect?.width || activeRect.width) / activeRect.width * .32));
  const targetRotate = Math.max(-16, Math.min(16, direction * 9 + velocity * 7));

  active.style.setProperty('--commit-x', `${targetX}px`);
  active.style.setProperty('--commit-y', `${targetY}px`);
  active.style.setProperty('--commit-scale', String(targetScale));
  active.style.setProperty('--commit-rotate', `${targetRotate}deg`);
  const start = () => active.classList.add('swipe-committing');
  if (prefersReducedMotion()) start();
  else window.requestAnimationFrame?.(() => window.requestAnimationFrame?.(start));
  if (!window.requestAnimationFrame) start();

  window.setTimeout(() => {
    if (animationId !== state.animationId) return;
    completeSwipe(currentIndex);
  }, prefersReducedMotion() ? 20 : 360);
}

function snapBack(active, deck) {
  if (!active || !deck || state.animating) return;
  state.animating = true;
  const animationId = ++state.animationId;
  deck.classList.remove('is-dragging');
  deck.classList.add('is-animating');
  active.classList.add('snap-back');
  active.style.setProperty('--drag-x', '0px');
  active.style.setProperty('--drag-rotate', '0deg');
  deck.style.setProperty('--stack-progress', '0');
  window.setTimeout(() => {
    if (animationId !== state.animationId) return;
    active.classList.remove('snap-back');
    active.style.removeProperty('--drag-x');
    active.style.removeProperty('--drag-rotate');
    deck.classList.remove('is-animating');
    state.animating = false;
  }, prefersReducedMotion() ? 20 : 300);
}

function reverseNavigate(targetIndex, { undoAction = null } = {}) {
  if (state.animating) return;
  const active = app.querySelector('.active-card');
  const deck = app.querySelector('[data-deck]');
  const applyNavigation = () => {
    if (undoAction) {
      if (undoAction.wasReviewed) state.reviewed.add(undoAction.index);
      else state.reviewed.delete(undoAction.index);
    }
    state.index = targetIndex;
    state.expanded.clear();
    state.pendingTransition = 'rewind';
    updateCardRoute(state.index);
    state.animating = false;
    renderReplay();
  };
  if (!active || !deck) {
    applyNavigation();
    return;
  }
  state.animating = true;
  const animationId = ++state.animationId;
  deck.classList.add('is-animating');
  active.classList.add('rewind-exiting');
  window.setTimeout(() => {
    if (animationId !== state.animationId) return;
    applyNavigation();
  }, prefersReducedMotion() ? 20 : 280);
}

function goPrevious() {
  if (state.animating || state.index <= 0) return;
  reverseNavigate(state.index - 1);
}

function undoLastSwipe() {
  if (state.animating) return;
  const action = state.reviewHistory.pop();
  if (!action) return;
  reverseNavigate(action.index, { undoAction: action });
}

function bindReplayInteractions() {
  app.querySelectorAll('[data-action="next"]').forEach((button) => button.addEventListener('click', () => commitSwipe(-1)));
  app.querySelectorAll('[data-action="previous"]').forEach((button) => button.addEventListener('click', goPrevious));
  app.querySelectorAll('[data-action="undo"]').forEach((button) => button.addEventListener('click', undoLastSwipe));
  app.querySelectorAll('[data-review-index]').forEach((button) => button.addEventListener('click', () => {
    const index = Number(button.dataset.reviewIndex);
    state.expanded.has(index) ? state.expanded.delete(index) : state.expanded.add(index);
    renderReplay();
  }));
  app.querySelectorAll('[data-revisit-index]').forEach((button) => button.addEventListener('click', () => {
    state.index = Number(button.dataset.revisitIndex); state.expanded.clear(); updateCardRoute(state.index); renderReplay();
  }));
  app.querySelectorAll('[data-copy-card]').forEach((button) => button.addEventListener('click', () => copyText(new URL(replayUrl(state.replay.replayId, button.dataset.copyCard), window.location.origin).href, 'Card link copied')));
  app.querySelectorAll('[data-copy-replay]').forEach((button) => button.addEventListener('click', () => copyText(new URL(replayUrl(state.replay.replayId), window.location.origin).href, 'Replay link copied')));
  app.querySelectorAll('[data-share-action]').forEach((button) => button.addEventListener('click', async () => {
    const card = button.dataset.shareId ? state.replay.cards.find((item) => item.cardId === button.dataset.shareId) : null;
    const text = card ? cardShareText(state.replay, card) : replayShareText(state.replay);
    const url = new URL(replayUrl(state.replay.replayId, card?.cardId), window.location.origin).href;
    if (button.dataset.shareAction === 'copy') await copyText(text, 'Share text copied');
    if (button.dataset.shareAction === 'native') await shareUrl(card ? cardHeadline(card) : `${periodLabel(state.replay.period)} · GeckoReplay`, url, text);
    button.closest('details')?.removeAttribute('open');
  }));

  const active = app.querySelector('.active-card');
  if (!active) return;
  const deck = app.querySelector('[data-deck]');
  if (!deck) return;
  let gesture = null;

  const endGesture = (event, canceled = false) => {
    if (!gesture) return;
    const current = gesture;
    gesture = null;
    try { active.releasePointerCapture?.(current.pointerId); } catch { /* already released */ }
    const dx = event ? event.clientX - current.startX : current.dx;
    const velocity = current.velocity;
    deck.classList.remove('is-dragging');
    if (canceled || current.axis === 'vertical') {
      snapBack(active, deck);
      return;
    }
    const successful = Math.abs(dx) >= 80 || (Math.abs(velocity) >= .65 && Math.abs(dx) >= 28);
    if (successful) {
      commitSwipe(dx < 0 ? -1 : 1, velocity);
    } else {
      snapBack(active, deck);
    }
  };

  active.addEventListener('pointerdown', (event) => {
    if (state.animating || (event.pointerType === 'mouse' && event.button !== 0) || event.target.closest('button, a, details, summary')) return;
    gesture = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastTime: event.timeStamp || performance.now(), dx: 0, velocity: 0, axis: null };
    active.setPointerCapture?.(event.pointerId);
  });
  active.addEventListener('pointermove', (event) => {
    if (!gesture || state.animating) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) gesture.axis = Math.abs(dy) > Math.abs(dx) ? 'vertical' : 'horizontal';
    if (gesture.axis !== 'horizontal') return;
    event.preventDefault();
    const now = event.timeStamp || performance.now();
    const elapsed = Math.max(1, now - gesture.lastTime);
    gesture.velocity = (event.clientX - gesture.lastX) / elapsed;
    gesture.lastX = event.clientX;
    gesture.lastTime = now;
    gesture.dx = dx;
    const rotation = Math.max(-16, Math.min(16, dx / 18));
    const progress = Math.min(1, Math.abs(dx) / 220);
    active.style.setProperty('--drag-x', `${dx}px`);
    active.style.setProperty('--drag-rotate', `${rotation}deg`);
    deck.style.setProperty('--stack-progress', String(progress));
    deck.classList.add('is-dragging');
  }, { passive: false });
  active.addEventListener('pointerup', (event) => endGesture(event));
  active.addEventListener('pointercancel', (event) => endGesture(event, true));
  active.addEventListener('lostpointercapture', () => {
    if (gesture) endGesture(null, true);
  });
}

document.addEventListener('keydown', (event) => {
  if (!state.replay || event.target.closest('input, textarea, select, button, summary')) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); commitSwipe(-1); }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); goPrevious(); }
});

window.addEventListener('popstate', loadRoute);
loadRoute();
