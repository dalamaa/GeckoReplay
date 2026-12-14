import { createWindow } from './periods.mjs';

export const CORE_COIN_IDS = Object.freeze(['bitcoin', 'ethereum', 'solana']);

export const SOLANA_ECOSYSTEM_IDS = Object.freeze([
  'solana',
  'raydium',
  'jupiter-exchange-solana',
  'jito-staked-sol',
  'bonk',
  'dogwifcoin',
  'pyth-network',
  'tensor',
]);

const STABLECOIN_IDS = new Set([
  'tether',
  'usd-coin',
  'dai',
  'first-digital-usd',
  'true-usd',
  'usdd',
  'frax',
  'frax-share',
  'paypal-usd',
  'pax-dollar',
  'binance-usd',
]);

const WRAPPED_ID_PATTERNS = [/(^|-)wrapped(-|$)/u, /(^|-)w[a-z0-9]{2,}(-|$)/u];

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function timestampMs(value) {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : null;
}

export function isStableLike(market) {
  const id = String(market?.id || '').toLowerCase();
  const symbol = String(market?.symbol || '').toLowerCase();
  const name = String(market?.name || '').toLowerCase();
  return STABLECOIN_IDS.has(id) || symbol === 'usdt' || symbol === 'usdc' || /stablecoin|usd coin|dollar/u.test(name);
}

export function isWrappedLike(market) {
  const id = String(market?.id || '').toLowerCase();
  return WRAPPED_ID_PATTERNS.some((pattern) => pattern.test(id));
}

function compactMarket(market) {
  return {
    id: market.id,
    symbol: market.symbol,
    name: market.name,
    rank: numberOrNull(market.market_cap_rank),
    currentPriceUsd: numberOrNull(market.current_price),
    marketCapUsd: numberOrNull(market.market_cap),
    totalVolumeUsd: numberOrNull(market.total_volume),
    priceChange24hPct: numberOrNull(market.price_change_percentage_24h),
    marketCapChange24hPct: numberOrNull(market.market_cap_change_percentage_24h),
    isStableLike: isStableLike(market),
    isWrappedLike: isWrappedLike(market),
  };
}

export function normalizePairSeries(series = []) {
  const byTimestamp = new Map();
  for (const point of series) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const timestamp = timestampMs(point[0]);
    const value = numberOrNull(point[1]);
    if (timestamp === null || value === null) continue;
    byTimestamp.set(timestamp, { timestamp, value });
  }
  return [...byTimestamp.values()]
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function normalizeCoinChart(chart) {
  if (!chart) return null;
  return {
    prices: normalizePairSeries(chart.prices),
    marketCaps: normalizePairSeries(chart.market_caps),
    volumes: normalizePairSeries(chart.total_volumes),
  };
}

export function normalizeOhlcv(response, { timeframe = null, endMs = null } = {}) {
  const rows = response?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(rows)) return [];
  const intervalMs = timeframe === 'hour' ? 60 * 60 * 1000 : timeframe === 'day' ? 24 * 60 * 60 * 1000 : 0;
  const byTimestamp = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const normalized = {
      timestamp: timestampMs(row[0]),
      open: numberOrNull(row[1]),
      high: numberOrNull(row[2]),
      low: numberOrNull(row[3]),
      close: numberOrNull(row[4]),
      volume: numberOrNull(row[5]),
    };
    if (normalized.timestamp === null || ![normalized.open, normalized.high, normalized.low, normalized.close, normalized.volume].every((value) => value !== null)) continue;
    if (endMs !== null && intervalMs > 0 && normalized.timestamp + intervalMs > endMs) continue;
    byTimestamp.set(normalized.timestamp, normalized);
  }
  return [...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp);
}

function normalizePool(record) {
  const attributes = record?.attributes || {};
  return {
    id: record?.id,
    address: attributes.address || String(record?.id || '').split('_').at(-1),
    name: attributes.name || null,
    poolCreatedAt: timestampMs(attributes.pool_created_at),
    reserveUsd: numberOrNull(attributes.reserve_in_usd),
    volumeUsd: attributes.volume_usd || {},
    transactions: attributes.transactions || {},
    priceChangePercentage: attributes.price_change_percentage || {},
    baseTokenPriceUsd: numberOrNull(attributes.base_token_price_usd),
    quoteTokenPriceUsd: numberOrNull(attributes.quote_token_price_usd),
    rawDataFields: Object.keys(attributes).sort(),
  };
}

function compactCategory(category) {
  return {
    id: category?.id,
    name: category?.name,
    marketCapUsd: numberOrNull(category?.market_cap),
    marketCapChange24hPct: numberOrNull(category?.market_cap_change_24h),
    volume24hUsd: numberOrNull(category?.volume_24h),
    updatedAt: timestampMs(category?.updated_at),
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function stableSortByAge(items) {
  return [...items].sort((a, b) => {
    if (a.poolCreatedAt === null && b.poolCreatedAt === null) return 0;
    if (a.poolCreatedAt === null) return 1;
    if (b.poolCreatedAt === null) return -1;
    return a.poolCreatedAt - b.poolCreatedAt;
  });
}

/**
 * Collects a single reusable market snapshot. The snapshot intentionally keeps
 * current discovery metadata separate from historical observations.
 */
export class HistoricalDataCollector {
  constructor(client, config) {
    this.client = client;
    this.config = config;
    this.inFlight = new Map();
  }

  async deduplicated(key, fn) {
    if (this.inFlight.has(key)) return this.inFlight.get(key);
    const promise = Promise.resolve().then(fn).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);
    return promise;
  }

  async optional(label, endpoint, fn, errors) {
    try {
      return await this.deduplicated(endpoint, fn);
    } catch (error) {
      errors.push({
        label,
        endpoint,
        message: error?.message || 'request failed',
        status: error?.status ?? null,
        code: error?.code || undefined,
      });
      return null;
    }
  }

  selectShortlist(markets) {
    const byId = new Map(markets.map((market) => [market.id, market]));
    const shortlist = [];
    const add = (market) => {
      if (!market || shortlist.some((item) => item.id === market.id)) return;
      shortlist.push(market);
    };

    for (const id of CORE_COIN_IDS) add(byId.get(id));
    for (const market of markets) {
      if (shortlist.length >= this.config.detailedCoinLimit) break;
      const liquidEnough = numberOrNull(market.market_cap) >= 50_000_000 && numberOrNull(market.total_volume) >= 5_000_000;
      if (!liquidEnough || isStableLike(market) || isWrappedLike(market)) continue;
      add(market);
    }

    return shortlist.slice(0, this.config.detailedCoinLimit);
  }

  selectPools(records) {
    const normalized = records
      .map(normalizePool)
      .filter((pool) => pool.address)
      .slice(0, this.config.solanaPoolCandidateLimit);
    return stableSortByAge(normalized).slice(0, this.config.solanaPoolLimit);
  }

  async collect(endMs = Date.now()) {
    const startedAt = Date.now();
    const errors = [];
    const collectionWindow = createWindow('30d', endMs);
    const historicalFrom = endMs - this.config.historicalLookbackDays * 24 * 60 * 60 * 1000;
    const from = Math.floor(historicalFrom / 1000);
    const to = Math.floor(endMs / 1000);

    const [globalSnapshot, globalHourly, globalDaily, marketsResponse, categoriesResponse, categoryListResponse, poolsResponse, newPoolsResponse] = await Promise.all([
      this.optional('global snapshot', '/global', () => this.client.global(), errors),
      this.optional('global hourly history', '/global/market_cap_chart?days=1', () => this.client.globalMarketCapChart({ days: '1' }), errors),
      this.optional('global daily history', '/global/market_cap_chart?days=90', () => this.client.globalMarketCapChart({ days: '90' }), errors),
      this.optional('current market discovery', '/coins/markets?per_page=100&page=1', () => this.client.coinsMarkets({ order: 'market_cap_desc', per_page: String(this.config.topCoinLimit), page: '1' }), errors),
      this.optional('current category market snapshot', '/coins/categories', () => this.client.coinCategories({ order: 'market_cap_desc' }), errors),
      this.optional('category list', '/coins/categories/list', () => this.client.coinCategoriesList(), errors),
      this.optional('Solana pool discovery', '/onchain/networks/solana/pools?page=1', () => this.client.solanaPools({ page: '1' }), errors),
      this.optional('Solana new pool snapshot', '/onchain/networks/solana/new_pools?page=1', () => this.client.solanaNewPools({ page: '1' }), errors),
    ]);

    const markets = Array.isArray(marketsResponse) ? marketsResponse : [];
    const shortlist = this.selectShortlist(markets);
    const marketById = new Map(shortlist.map((market) => [market.id, compactMarket(market)]));
    const coinResults = await mapWithConcurrency(shortlist, this.config.maxConcurrency, async (market) => {
      const endpoint = `/coins/${market.id}/market_chart/range`;
      const chart = await this.optional(`historical ${market.id}`, `${endpoint}?from=${from}&to=${to}`, () => this.deduplicated(`coin:${market.id}:${from}:${to}`, () => this.client.coinMarketChartRange(market.id, { from: String(from), to: String(to) })), errors);
      return {
        ...compactMarket(market),
        history: normalizeCoinChart(chart),
      };
    });

    const selectedPools = this.selectPools(Array.isArray(poolsResponse?.data) ? poolsResponse.data : []);
    const poolResults = await mapWithConcurrency(selectedPools, this.config.maxConcurrency, async (pool, index) => {
      const dayEndpoint = `/onchain/networks/solana/pools/${pool.address}/ohlcv/day?limit=100`;
      const dayResponse = await this.optional(`daily OHLCV ${pool.address}`, dayEndpoint, () => this.deduplicated(`pool:${pool.address}:day`, () => this.client.solanaPoolOhlcv(pool.address, 'day', { limit: '100' })), errors);
      const hourEndpoint = `/onchain/networks/solana/pools/${pool.address}/ohlcv/hour?limit=100`;
      const hourlyResponse = index < 3
        ? await this.optional(`hourly OHLCV ${pool.address}`, hourEndpoint, () => this.deduplicated(`pool:${pool.address}:hour`, () => this.client.solanaPoolOhlcv(pool.address, 'hour', { limit: '100' })), errors)
        : null;
      return {
        ...pool,
        history: {
          day: normalizeOhlcv(dayResponse, { timeframe: 'day', endMs }),
          hour: normalizeOhlcv(hourlyResponse, { timeframe: 'hour', endMs }),
        },
      };
    });

    const selectedSolanaCoins = coinResults
      .filter((coin) => SOLANA_ECOSYSTEM_IDS.includes(coin.id))
      .map((coin) => coin.id);

    return {
      generatedAt: new Date().toISOString(),
      observationEndMs: endMs,
      collectionWindow,
      source: {
        provider: 'CoinGecko',
        currency: 'usd',
        historicalFrom: new Date(historicalFrom).toISOString(),
        historicalTo: new Date(endMs).toISOString(),
        currentDiscoveryIsNotHistorical: true,
        categoryMembershipIsNotHistorical: true,
        poolUniverseIsSelectedNotNetworkWide: true,
      },
      global: {
        snapshot: globalSnapshot?.data || null,
        hourly: {
          marketCap: normalizePairSeries(globalHourly?.market_cap_chart?.market_cap),
          volume: normalizePairSeries(globalHourly?.market_cap_chart?.volume),
        },
        daily: {
          marketCap: normalizePairSeries(globalDaily?.market_cap_chart?.market_cap),
          volume: normalizePairSeries(globalDaily?.market_cap_chart?.volume),
        },
      },
      discovery: {
        universeType: 'current-top-market-cap-candidate-universe',
        universeCount: markets.length,
        universe: markets.map(compactMarket),
        shortlist: [...marketById.values()],
        shortlistCount: shortlist.length,
        excludedFromOrdinaryMovementDiscovery: {
          stablecoins: markets.filter(isStableLike).map((market) => market.id),
          wrappedAssets: markets.filter(isWrappedLike).map((market) => market.id),
        },
        selectedSolanaCoins,
      },
      coins: coinResults,
      sectors: {
        historicalMembershipAvailable: false,
        currentCategories: Array.isArray(categoriesResponse) ? categoriesResponse.map(compactCategory) : [],
        categoryIds: Array.isArray(categoryListResponse) ? categoryListResponse.map((category) => ({ id: category.category_id, name: category.name })) : [],
      },
      solana: {
        discoveryCount: Array.isArray(poolsResponse?.data) ? poolsResponse.data.length : 0,
        currentNewPoolCount: Array.isArray(newPoolsResponse?.data) ? newPoolsResponse.data.length : 0,
        selectedPools: poolResults,
        historicalNetworkWideActivityAvailable: false,
      },
      coverage: {
        coinHistorySuccessCount: coinResults.filter((coin) => coin.history?.prices?.length > 0).length,
        poolHistorySuccessCount: poolResults.filter((pool) => pool.history.day.length > 0 || pool.history.hour.length > 0).length,
        errors,
      },
      usage: {
        latencyMs: Date.now() - startedAt,
        ...this.client.getMetrics(),
      },
    };
  }
}
