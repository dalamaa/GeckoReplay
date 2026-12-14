# GeckoReplay

> Life gets busy. Crypto doesn't stop.

GeckoReplay helps busy crypto enthusiasts catch up on important market developments in about 60 seconds or five minutes. It turns validated historical CoinGecko observations and a clearly scoped Solana pool sample into a chronological, swipeable replay instead of another noisy price-alert feed.

## Product overview

Choose how long you were away—24 hours, 3 days, 7 days or 30 days—and choose either:

- **60-second catch-up:** the highest-signal combination of market context, gainers, losers, trading activity and one meaningful Solana development where the data supports it.
- **Full catch-up:** the complete selected story set in chronological order, with swipe, undo, reviewed-card collection and replay progress.

The current immutable seed snapshots contain 5 stories for 24 hours, 8 for 3 days, 12 for 7 days and 18 for 30 days. The site also supports immutable card links, replay links, social metadata, copy/share actions and downloadable branded story images.

## The problem and solution

Crypto markets keep moving while people are working, sleeping or away from their feeds. A raw chart or a stream of alerts does not explain what was interesting about the period. GeckoReplay compares observations over matching historical windows, selects distinct developments, and presents the evidence in plain language while preserving the original time context.

## Representative stories

The persisted seven-day seed replay includes examples such as:

- **“Crypto ended the week nearly unchanged, but most monitored coins fell.”** Six of 20 monitored assets gained; Bitcoin changed −1.40%, Ethereum +1.24% and Solana −3.13%.
- **“Litecoin was the biggest monitored gainer over the last 7 days at +11.68%.”** The leaderboard also shows Monero, Hyperliquid, TRON and Ethereum.
- **“NEAR Protocol was the biggest monitored loser over the last 7 days at −14.28%.”**
- **“SOL / USDC pool activity rose 1,160% versus the preceding period.”** The supporting evidence explains that aggregate monitored pool volume fell 57.1%, from $120.17M to $51.60M across five selected pools, while one uniquely addressed SOL / USDC pool rose from $205.75K to $2.59M. This is selected pool activity, not network-wide Solana volume.

These are historical observations, not causal explanations, trading advice or claims about future performance.

## Why CoinGecko matters

CoinGecko supplies the historical global market, cryptocurrency price, market-cap and reported-volume observations used by the detection engine. The API key is server-side only. The engine uses the capabilities verified during Phase 1, preserves source metadata, and does not assume that authentication grants access to every Pro endpoint.

## Solana on-chain integration

GeckoReplay monitors a small configured set of Solana DEX pools using pool-specific contract addresses and historical OHLCV observations. Pool volume is calculated from completed, non-overlapping candles. Repeated trading-pair names remain separate when their addresses differ, and every Solana story labels the selected-sample scope instead of implying network-wide volume.

## Architecture and data flow

```text
CoinGecko API + selected Solana pool OHLCV
        ↓
Shared historical collection and cache
        ↓
Chronological detection rules and validation
        ↓
Immutable replay snapshots (four non-sensitive seed snapshots)
        ↓
Swipeable homepage/replay UI + deterministic distribution formatters
        ↓
Copy/share links, SVG story images, email previews and X previews
```

Local development uses JSON files. Vercel production uses the Neon serverless Postgres adapter when `POSTGRES_URL` is configured, with the four validated seed snapshots available as a non-sensitive fallback. The adapter stores replay documents, subscriptions/tokens and delivery records in one database with unique keys for replay IDs, email hashes and delivery keys.

## Local development

Requirements: Node.js 20 or newer.

```sh
npm ci
npm run check
npm run test:engine
npm run test:historical
npm run test:content
npm run test:distribution
npm start
```

The local server runs at [http://localhost:4185](http://localhost:4185). `PORT=4185` is the primary local setting. `npm run dev`, `npm start` and `npm run preview` use the same configuration and fail instead of silently switching ports.

Useful local commands:

```sh
npm run verify:api
npm run generate:samples
npm run preview:digest
npm run preview:x -- --period=weekly
```

Digest previews are written to the ignored `data/digest-previews/` directory. No external email or X post is sent by preview commands.

## Vercel deployment

Import the GitHub repository into Vercel with the following settings:

- **Framework preset:** Other
- **Root directory:** repository root (`.`)
- **Install command:** `npm ci`
- **Build command:** `npm run build`
- **Output directory:** `public`
- **Node.js runtime:** Node.js 24.x, pinned in `package.json`

`vercel.json` rewrites API, replay and confirmation paths to the serverless entry point while allowing static files in `public/` to be served directly. Direct immutable replay and card links remain valid on refresh. No custom domain, DNS, VPS or Nginx configuration is required.

Before importing, install a Postgres integration from the [Vercel Marketplace](https://vercel.com/marketplace/category/database), preferably Neon, and add the production environment variables below. Vercel’s current guidance uses Marketplace providers for new Postgres projects; Vercel Postgres itself is no longer available for new projects.

## Environment variables

### Required for core functionality

```text
COINGECKO_API_KEY=          # server-side CoinGecko key
COINGECKO_API_PLAN=pro     # or demo when using a Demo key
COINGECKO_BASE_URL=https://pro-api.coingecko.com/api/v3
```

### Required for durable Vercel production storage

```text
POSTGRES_URL=              # injected by the installed Vercel Marketplace Postgres provider
```

Without `POSTGRES_URL`, local JSON storage remains available for development and the homepage/status endpoint clearly reports that subscriptions and delivery records are not durable in a serverless deployment.

### Optional deployment and scheduling configuration

```text
PUBLIC_BASE_URL=           # optional canonical https://... URL; otherwise the request/Vercel URL is used
CRON_SECRET=               # required before calling the prepared digest cron endpoint
DIGEST_TIMEZONE=UTC
```

The prepared endpoint is `/api/cron/digest?period=daily` or `?period=weekly` and requires `Authorization: Bearer $CRON_SECRET`. No Vercel cron schedule is activated in this repository.

### Optional email delivery

```text
RESEND_API_KEY=
RESEND_FROM_EMAIL="GeckoReplay <digest@example.com>"
EMAIL_TEST_RECIPIENT=
```

Email remains preview-only until both Resend values are configured. Subscriptions require explicit consent, confirmation and support tokenized unsubscribe links.

### Optional X publishing

```text
X_PUBLISH_ENABLED=false
X_API_ACCESS_TOKEN=
```

X publishing remains disabled unless both values explicitly enable it. Copy-ready X previews are available without credentials.

Local-only configuration also includes `PORT=4185` and the replay collection limits in `.env.example`.

## Known limitations

- The included stories are historical seed snapshots, not a live market feed.
- Solana coverage is a selected pool sample and can have incomplete candle coverage.
- Email and X distribution require external credentials and provider setup.
- No production schedule is enabled by default.
- A browser-based visual review should be performed after the Vercel import; this repository was verified with local route, static, serverless-entry, data-integrity and formatter checks.

## Verification

```sh
npm run build
npm run check
npm run test:engine
npm run test:historical
npm run test:content
npm run test:distribution
```

The tests validate the serverless entry syntax, immutable seed snapshots, detection engine, historical pool request isolation, editorial formatters, subscription lifecycle, share-image generation and X preview links. Invalid legacy snapshots are excluded from the repository and remain rejected by replay validation.
