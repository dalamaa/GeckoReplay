import { getConfig, loadEnvFile } from '../src/config.mjs';
import { CoinGeckoApiError, CoinGeckoClient } from '../src/coingecko-client.mjs';

loadEnvFile();
const config = getConfig();

const results = [];

function record(name, endpoint, outcome, details = {}) {
  results.push({ name, endpoint, outcome, ...details });
}

function asCount(value) {
  if (Array.isArray(value)) return value.length;
  if (value && Array.isArray(value.data)) return value.data.length;
  return undefined;
}

function pairSeriesSummary(series) {
  if (!Array.isArray(series)) return undefined;
  const timestamps = series
    .map((point) => Array.isArray(point) ? point[0] : undefined)
    .filter((timestamp) => Number.isFinite(timestamp));
  return {
    points: series.length,
    firstTimestamp: timestamps.at(0),
    lastTimestamp: timestamps.at(-1),
  };
}

function summarize(value) {
  if (Array.isArray(value)) {
    const first = value.find((item) => item && typeof item === 'object');
    return {
      type: 'array',
      count: value.length,
      itemFields: first && !Array.isArray(first) ? Object.keys(first).slice(0, 20) : undefined,
    };
  }
  if (!value || typeof value !== 'object') return { type: typeof value };

  const summary = { type: 'object', fields: Object.keys(value).slice(0, 20) };
  if (value.prices || value.market_caps || value.total_volumes) {
    summary.series = {
      prices: pairSeriesSummary(value.prices),
      market_caps: pairSeriesSummary(value.market_caps),
      total_volumes: pairSeriesSummary(value.total_volumes),
    };
  }
  if (value.market_cap_chart) {
    summary.series = {
      market_cap: pairSeriesSummary(value.market_cap_chart.market_cap),
      volume: pairSeriesSummary(value.market_cap_chart.volume),
    };
  }
  if (Array.isArray(value.data)) {
    summary.dataCount = value.data.length;
    const first = value.data.find((item) => item && typeof item === 'object');
    if (first) summary.dataFields = Object.keys(first).slice(0, 20);
  }
  return summary;
}

function firstPoolAddress(payload) {
  const pools = Array.isArray(payload?.data) ? payload.data : [];
  const first = pools.find((pool) => pool?.attributes?.address || pool?.id);
  if (!first) return undefined;
  return first.attributes?.address || String(first.id).split('_').at(-1);
}

function errorDetails(error) {
  if (error instanceof CoinGeckoApiError) {
    return { status: error.status, code: error.code || undefined, message: error.message };
  }
  return { message: error instanceof Error ? error.message : 'Unknown error' };
}

async function test(name, endpoint, fn) {
  try {
    const value = await fn();
    record(name, endpoint, 'success', { count: asCount(value), summary: summarize(value) });
    return value;
  } catch (error) {
    const details = errorDetails(error);
    const outcome = error instanceof CoinGeckoApiError && error.status === 401
      ? 'unauthorized'
      : error instanceof CoinGeckoApiError && error.status === 403
        ? 'forbidden'
        : error instanceof CoinGeckoApiError && error.status === 429
          ? 'rate_limited'
          : 'failed';
    record(name, endpoint, outcome, details);
    return undefined;
  }
}

console.log('GeckoReplay CoinGecko API verification');
console.log(`Plan: ${config.plan}`);
console.log(`Base URL: ${config.baseUrl}`);

if (!config.apiKeyConfigured) {
  console.log('\nNo COINGECKO_API_KEY is configured. No live requests were made.');
  console.log('Add a key to .env, then run: npm run verify:api');
  process.exit(0);
}

const client = new CoinGeckoClient(config);

await test('API ping', '/ping', () => client.ping());
await test('Global market snapshot', '/global', () => client.global());
await test('Historical global market cap and volume · 1 day', '/global/market_cap_chart', () => client.globalMarketCapChart({ days: '1' }));
await test('Historical global market cap and volume · 7 days', '/global/market_cap_chart', () => client.globalMarketCapChart({ days: '7' }));
await test('Historical global market cap and volume · 30 days', '/global/market_cap_chart', () => client.globalMarketCapChart({ days: '30' }));
await test('Bulk cryptocurrency market data', '/coins/markets', () => client.coinsMarkets({ ids: 'bitcoin,ethereum,solana', order: 'market_cap_desc', per_page: '3', page: '1' }));
await test('Historical cryptocurrency prices, market cap and volume · 24 hours', '/coins/solana/market_chart/range', () => {
  const to = Math.floor(Date.now() / 1000);
  return client.coinMarketChartRange('solana', { from: to - 24 * 60 * 60, to });
});
await test('Historical cryptocurrency prices, market cap and volume · 7 days', '/coins/solana/market_chart', () => client.coinMarketChart('solana', { days: '7' }));
for (const days of [3, 30]) {
  await test(`Historical cryptocurrency prices, market cap and volume · exact ${days}-day range`, '/coins/solana/market_chart/range', () => {
    const to = Math.floor(Date.now() / 1000);
    return client.coinMarketChartRange('solana', { from: to - days * 24 * 60 * 60, to });
  });
}
await test('Coin categories list', '/coins/categories/list', () => client.coinCategoriesList());
await test('Coin categories with market data', '/coins/categories', () => client.coinCategories());

const pools = await test('Solana top pool discovery', '/onchain/networks/solana/pools', () => client.solanaPools({ page: '1' }));
const newPools = await test('Recently created Solana pools', '/onchain/networks/solana/new_pools', () => client.solanaNewPools({ page: '1' }));
const poolAddress = firstPoolAddress(pools) || firstPoolAddress(newPools);

if (poolAddress) {
  await test('Historical Solana pool OHLCV · day', '/onchain/networks/solana/pools/{address}/ohlcv/day', () => client.solanaPoolOhlcv(poolAddress, 'day', { limit: '30' }));
} else {
  record('Historical Solana pool OHLCV · day', '/onchain/networks/solana/pools/{address}/ohlcv/day', 'skipped', {
    message: 'No pool address was returned by the discovery requests.',
  });
}

record('Historical network-wide Solana DEX activity', 'not available as a single documented route', 'unsupported', {
  message: 'The listed pool and trade routes are scoped to selected pools or tokens; no network-wide aggregate is assumed.',
});

console.log('\nResults');
for (const result of results) {
  const summary = result.summary ? ` — ${JSON.stringify(result.summary)}` : '';
  const suffix = result.message ? ` — ${result.message}` : summary;
  console.log(`${result.outcome.padEnd(12)} ${result.name}${suffix}`);
}

const failed = results.filter((result) => ['failed', 'unauthorized', 'forbidden', 'rate_limited'].includes(result.outcome));
process.exitCode = failed.length > 0 ? 1 : 0;
