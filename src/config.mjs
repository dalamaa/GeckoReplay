import fs from 'node:fs';
import path from 'node:path';

export const DEFAULTS = Object.freeze({
  port: 4185,
  plan: 'pro',
  proBaseUrl: 'https://pro-api.coingecko.com/api/v3',
  demoBaseUrl: 'https://api.coingecko.com/api/v3',
  requestTimeoutMs: 10_000,
  maxRetries: 2,
  cacheTtlMs: 30_000,
  maxCacheEntries: 100,
  topCoinLimit: 100,
  detailedCoinLimit: 20,
  solanaPoolCandidateLimit: 20,
  solanaPoolLimit: 5,
  maxConcurrency: 3,
  historicalLookbackDays: 90,
  replaySnapshotTtlMs: 900_000,
});

function stripMatchingQuotes(value) {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function parseDotEnv(contents) {
  const values = {};

  for (const rawLine of contents.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    if (!/^[A-Z_][A-Z0-9_]*$/u.test(key)) continue;

    let value = line.slice(separator + 1).trim();
    if (value.startsWith('#')) value = '';
    values[key] = stripMatchingQuotes(value);
  }

  return values;
}

/** Load .env without overwriting values supplied by the shell or process manager. */
export function loadEnvFile(filePath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(filePath)) return false;

  const fileValues = parseDotEnv(fs.readFileSync(filePath, 'utf8'));
  for (const [key, value] of Object.entries(fileValues)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

function resolveBaseUrl(plan, configuredBaseUrl) {
  const configured = String(configuredBaseUrl || '').trim().replace(/\/+$/u, '');
  if (!configured || configured === DEFAULTS.proBaseUrl || configured === DEFAULTS.demoBaseUrl) {
    return plan === 'demo' ? DEFAULTS.demoBaseUrl : DEFAULTS.proBaseUrl;
  }
  return configured;
}

function parsePort(value) {
  const port = Number.parseInt(String(value || DEFAULTS.port), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  return port;
}

function parsePositiveInt(value, fallback, { min = 1, max = 1_000 } = {}) {
  const parsed = Number.parseInt(String(value || fallback), 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Configuration value must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

/** Build validated runtime configuration from environment values. */
export function getConfig(env = process.env) {
  const plan = String(env.COINGECKO_API_PLAN || DEFAULTS.plan).trim().toLowerCase();
  if (plan !== 'demo' && plan !== 'pro') {
    throw new Error('COINGECKO_API_PLAN must be either "demo" or "pro".');
  }

  const apiKey = String(env.COINGECKO_API_KEY || '').trim();
  const baseUrl = resolveBaseUrl(plan, env.COINGECKO_BASE_URL);

  try {
    new URL(baseUrl);
  } catch {
    throw new Error('COINGECKO_BASE_URL must be a valid URL.');
  }

  return Object.freeze({
    apiKey,
    apiKeyConfigured: apiKey.length > 0,
    plan,
    baseUrl,
    authHeader: plan === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key',
    port: parsePort(env.PORT),
    publicBaseUrl: String(env.PUBLIC_BASE_URL || '').trim(),
    postgresUrl: String(env.POSTGRES_URL || env.DATABASE_URL || '').trim(),
    cronSecret: String(env.CRON_SECRET || '').trim(),
    resendApiKey: String(env.RESEND_API_KEY || '').trim(),
    resendFromEmail: String(env.RESEND_FROM_EMAIL || '').trim(),
    emailTestRecipient: String(env.EMAIL_TEST_RECIPIENT || '').trim(),
    digestTimezone: String(env.DIGEST_TIMEZONE || 'UTC').trim() || 'UTC',
    xApiAccessToken: String(env.X_API_ACCESS_TOKEN || '').trim(),
    xPublishEnabled: String(env.X_PUBLISH_ENABLED || 'false').trim().toLowerCase() === 'true',
    requestTimeoutMs: DEFAULTS.requestTimeoutMs,
    maxRetries: DEFAULTS.maxRetries,
    cacheTtlMs: DEFAULTS.cacheTtlMs,
    maxCacheEntries: DEFAULTS.maxCacheEntries,
    topCoinLimit: parsePositiveInt(env.REPLAY_TOP_COIN_LIMIT, DEFAULTS.topCoinLimit, { min: 10, max: 100 }),
    detailedCoinLimit: parsePositiveInt(env.REPLAY_DETAILED_COIN_LIMIT, DEFAULTS.detailedCoinLimit, { min: 3, max: 25 }),
    solanaPoolCandidateLimit: parsePositiveInt(env.REPLAY_SOLANA_POOL_CANDIDATE_LIMIT, DEFAULTS.solanaPoolCandidateLimit, { min: 5, max: 20 }),
    solanaPoolLimit: parsePositiveInt(env.REPLAY_SOLANA_POOL_LIMIT, DEFAULTS.solanaPoolLimit, { min: 3, max: 5 }),
    maxConcurrency: parsePositiveInt(env.REPLAY_MAX_CONCURRENCY, DEFAULTS.maxConcurrency, { min: 1, max: 6 }),
    historicalLookbackDays: parsePositiveInt(env.REPLAY_HISTORICAL_LOOKBACK_DAYS, DEFAULTS.historicalLookbackDays, { min: 30, max: 90 }),
    replaySnapshotTtlMs: parsePositiveInt(env.REPLAY_SNAPSHOT_TTL_MINUTES, DEFAULTS.replaySnapshotTtlMs / 60_000, { min: 1, max: 1440 }) * 60_000,
  });
}
