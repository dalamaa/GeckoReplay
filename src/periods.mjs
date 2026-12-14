export const PERIODS = Object.freeze({
  '24h': Object.freeze({ key: '24h', label: 'Last 24 hours', milliseconds: 24 * 60 * 60 * 1000, maxCards: 6, maxCardsPerDay: 2, granularity: 'hourly' }),
  '3d': Object.freeze({ key: '3d', label: 'Last 3 days', milliseconds: 3 * 24 * 60 * 60 * 1000, maxCards: 9, maxCardsPerDay: 3, granularity: 'daily' }),
  '7d': Object.freeze({ key: '7d', label: 'Last 7 days', milliseconds: 7 * 24 * 60 * 60 * 1000, maxCards: 14, maxCardsPerDay: 3, granularity: 'daily' }),
  '30d': Object.freeze({ key: '30d', label: 'Last 30 days', milliseconds: 30 * 24 * 60 * 60 * 1000, maxCards: 20, maxCardsPerDay: 2, granularity: 'daily' }),
});

export function getPeriod(key) {
  const period = PERIODS[String(key || '').toLowerCase()];
  if (!period) throw new Error('period must be one of: 24h, 3d, 7d, 30d');
  return period;
}

export function createWindow(periodKey, endMs = Date.now()) {
  const period = getPeriod(periodKey);
  const end = Number(endMs);
  if (!Number.isFinite(end)) throw new Error('Period end must be a finite timestamp.');
  return Object.freeze({
    period: period.key,
    label: period.label,
    granularity: period.granularity,
    maxCards: period.maxCards,
    maxCardsPerDay: period.maxCardsPerDay,
    startMs: end - period.milliseconds,
    endMs: end,
  });
}

export function periodKeys() {
  return Object.keys(PERIODS);
}

export function isWithinWindow(timestamp, window) {
  return timestamp >= window.startMs && timestamp <= window.endMs;
}

export function utcDayStart(timestamp) {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
