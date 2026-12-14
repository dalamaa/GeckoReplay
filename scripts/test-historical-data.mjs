import assert from 'node:assert/strict';
import { HistoricalDataCollector } from '../src/historical-data.mjs';

const END = Date.UTC(2026, 11, 14, 12);
const DAY = 24 * 60 * 60 * 1000;
const poolAddresses = ['pool-a', 'pool-b', 'pool-c', 'pool-d', 'pool-e'];
const calls = [];

const client = {
  global: async () => ({ data: {} }),
  globalMarketCapChart: async () => ({ market_cap_chart: { market_cap: [], volume: [] } }),
  coinsMarkets: async () => [],
  coinCategories: async () => [],
  coinCategoriesList: async () => [],
  solanaPools: async () => ({ data: poolAddresses.map((address, index) => ({
    id: `solana_${address}`,
    attributes: { address, name: `Pair ${index}`, pool_created_at: new Date(END - (poolAddresses.length - index) * DAY).toISOString() },
  })) }),
  solanaNewPools: async () => ({ data: [] }),
  solanaPoolOhlcv: async (address, timeframe) => {
    calls.push({ address, timeframe });
    const multiplier = poolAddresses.indexOf(address) + 1;
    const interval = timeframe === 'day' ? DAY : 60 * 60 * 1000;
    return { data: { attributes: { ohlcv_list: [[(END - 2 * interval) / 1000, 1, 1, 1, 1, multiplier]] } } };
  },
  getMetrics: () => ({ networkRequests: calls.length, cacheHits: 0 }),
};

const collector = new HistoricalDataCollector(client, {
  detailedCoinLimit: 20,
  topCoinLimit: 100,
  solanaPoolCandidateLimit: 20,
  solanaPoolLimit: 5,
  maxConcurrency: 3,
  historicalLookbackDays: 90,
});

const dataset = await collector.collect(END);
const pools = dataset.solana.selectedPools;
const dailyCalls = calls.filter((call) => call.timeframe === 'day');
const hourlyCalls = calls.filter((call) => call.timeframe === 'hour');

assert.equal(pools.length, 5);
assert.equal(new Set(pools.map((pool) => pool.address)).size, 5, 'pool addresses must remain unique');
assert.equal(new Set(dailyCalls.map((call) => call.address)).size, 5, 'each pool needs its own daily request');
assert.equal(new Set(hourlyCalls.map((call) => call.address)).size, 3, 'the first three pools need their own hourly request');
assert.deepEqual(pools.map((pool) => pool.history.day[0].volume), [1, 2, 3, 4, 5], 'daily observations must stay mapped to their pool');
assert.notStrictEqual(pools[0].history.day, pools[1].history.day, 'pool histories must not share array references');
assert.equal(new Set(pools.map((pool) => pool.history.day[0].volume)).size, 5, 'pool observations must not be duplicated');

console.log(`Historical data tests passed: ${dailyCalls.length} unique daily pool requests and ${hourlyCalls.length} unique hourly pool requests.`);
