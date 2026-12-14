const RETRYABLE_STATUS_CODES = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_ERROR_MESSAGE_LENGTH = 240;

function sanitizedText(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function retryAfterMs(response) {
  const header = response.headers.get('retry-after');
  if (!header) return 0;

  const seconds = Number.parseInt(header, 10);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, 5_000);

  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.min(Math.max(date - Date.now(), 0), 5_000) : 0;
}

function backoffMs(attempt) {
  const jitter = Math.floor(Math.random() * 100);
  return Math.min(250 * 2 ** attempt + jitter, 5_000);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(value, label) {
  if (!isPlainObject(value)) throw new Error(`${label} must be an object`);
  return value;
}

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
}

function validateChart(value) {
  const chart = requireObject(value, 'chart response');
  for (const key of ['prices', 'market_caps', 'total_volumes']) requireArray(chart[key], key);
  return chart;
}

function validateMarketList(value) {
  return requireArray(value, 'markets response');
}

function validateOnchainResponse(value) {
  const response = requireObject(value, 'onchain response');
  if (!('data' in response)) throw new Error('onchain response is missing data');
  return response;
}

export class CoinGeckoApiError extends Error {
  constructor(message, details = {}) {
    super(sanitizedText(message));
    this.name = 'CoinGeckoApiError';
    this.status = details.status ?? null;
    this.code = sanitizedText(details.code);
    this.endpoint = sanitizedText(details.endpoint);
    this.retryable = Boolean(details.retryable);
  }

  toJSON() {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code || undefined,
      endpoint: this.endpoint,
      retryable: this.retryable,
    };
  }
}

/**
 * Small server-only CoinGecko REST client.
 * The API key is sent only as a header and is never included in errors or URLs.
 */
export class CoinGeckoClient {
  constructor(config, { fetchImpl = globalThis.fetch } = {}) {
    if (!config?.baseUrl || !config?.authHeader) {
      throw new Error('CoinGecko client requires a validated configuration.');
    }
    if (typeof fetchImpl !== 'function') throw new Error('This Node.js runtime must provide fetch.');

    this.config = config;
    this.fetchImpl = fetchImpl;
    this.cache = new Map();
    this.metrics = {
      networkRequests: 0,
      cacheHits: 0,
    };
  }

  buildUrl(pathname, query = {}) {
    const base = new URL(this.config.baseUrl);
    const basePath = base.pathname.replace(/\/+$/u, '');
    const requestPath = pathname.replace(/^\/+|\/+$/gu, '');
    const url = new URL(`${base.origin}${basePath}/${requestPath}`);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      const serialized = Array.isArray(value) ? value.join(',') : String(value);
      url.searchParams.set(key, serialized);
    }
    return url;
  }

  cacheKey(url) {
    return url.toString();
  }

  readCache(key) {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value;
  }

  writeCache(key, value) {
    if (this.cache.size >= this.config.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, { value, expiresAt: Date.now() + this.config.cacheTtlMs });
  }

  async request(pathname, { query, validate, cache = true } = {}) {
    const url = this.buildUrl(pathname, query);
    const key = this.cacheKey(url);
    if (cache) {
      const cached = this.readCache(key);
      if (cached !== undefined) {
        this.metrics.cacheHits += 1;
        return cached;
      }
    }

    if (!this.config.apiKeyConfigured) {
      throw new CoinGeckoApiError('CoinGecko API key is not configured.', {
        endpoint: pathname,
        retryable: false,
      });
    }

    let lastError;
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);

      try {
        this.metrics.networkRequests += 1;
        const response = await this.fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            [this.config.authHeader]: this.config.apiKey,
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          let body = {};
          try {
            body = await response.json();
          } catch {
            // Keep the HTTP error useful even when the server does not return JSON.
          }

          const error = new CoinGeckoApiError(body.error_message || `CoinGecko request failed with HTTP ${response.status}.`, {
            status: response.status,
            code: body.error_code,
            endpoint: pathname,
            retryable: RETRYABLE_STATUS_CODES.has(response.status),
          });

          if (!error.retryable || attempt >= this.config.maxRetries) throw error;
          lastError = error;
          await sleep(Math.max(retryAfterMs(response), backoffMs(attempt)));
          continue;
        }

        let data;
        try {
          data = await response.json();
        } catch {
          throw new CoinGeckoApiError('CoinGecko returned an invalid JSON response.', {
            status: response.status,
            endpoint: pathname,
            retryable: false,
          });
        }

        if (validate) {
          try {
            data = validate(data);
          } catch (error) {
            throw new CoinGeckoApiError(`CoinGecko response validation failed: ${error.message}`, {
              status: response.status,
              endpoint: pathname,
              retryable: false,
            });
          }
        }

        if (cache) this.writeCache(key, data);
        return data;
      } catch (error) {
        if (error instanceof CoinGeckoApiError) {
          if (error.retryable && attempt < this.config.maxRetries) {
            lastError = error;
            await sleep(backoffMs(attempt));
            continue;
          }
          throw error;
        }

        const timedOut = error?.name === 'AbortError';
        const networkError = new CoinGeckoApiError(
          timedOut ? 'CoinGecko request timed out.' : 'CoinGecko request could not be completed.',
          { endpoint: pathname, retryable: true },
        );
        if (attempt >= this.config.maxRetries) throw networkError;
        lastError = networkError;
        await sleep(backoffMs(attempt));
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError || new CoinGeckoApiError('CoinGecko request failed.', { endpoint: pathname });
  }

  getMetrics() {
    return { ...this.metrics };
  }

  ping() {
    return this.request('/ping', { cache: false, validate: (value) => requireObject(value, 'ping response') });
  }

  global() {
    return this.request('/global', { validate: (value) => requireObject(value, 'global response') });
  }

  globalMarketCapChart({ days, vs_currency = 'usd' } = {}) {
    return this.request('/global/market_cap_chart', {
      query: { days, vs_currency },
      validate: (value) => {
        const response = requireObject(value, 'global chart response');
        const chart = requireObject(response.market_cap_chart, 'market_cap_chart');
        requireArray(chart.market_cap, 'market_cap_chart.market_cap');
        requireArray(chart.volume, 'market_cap_chart.volume');
        return response;
      },
    });
  }

  coinsMarkets(query = {}) {
    return this.request('/coins/markets', {
      query: { vs_currency: 'usd', ...query },
      validate: validateMarketList,
    });
  }

  coinMarketChart(id, query = {}) {
    return this.request(`/coins/${encodeURIComponent(id)}/market_chart`, {
      query: { vs_currency: 'usd', ...query },
      validate: validateChart,
    });
  }

  coinMarketChartRange(id, query = {}) {
    return this.request(`/coins/${encodeURIComponent(id)}/market_chart/range`, {
      query: { vs_currency: 'usd', ...query },
      validate: validateChart,
    });
  }

  coinCategoriesList() {
    return this.request('/coins/categories/list', { validate: validateMarketList });
  }

  coinCategories(query = {}) {
    return this.request('/coins/categories', {
      query,
      validate: validateMarketList,
    });
  }

  solanaPools(query = {}) {
    return this.request('/onchain/networks/solana/pools', {
      query,
      validate: validateOnchainResponse,
    });
  }

  solanaNewPools(query = {}) {
    return this.request('/onchain/networks/solana/new_pools', {
      query,
      validate: validateOnchainResponse,
    });
  }

  solanaPoolOhlcv(address, timeframe = 'day', query = {}) {
    return this.request(`/onchain/networks/solana/pools/${encodeURIComponent(address)}/ohlcv/${encodeURIComponent(timeframe)}`, {
      query,
      validate: validateOnchainResponse,
    });
  }
}
