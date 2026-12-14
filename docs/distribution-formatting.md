# Distribution formatting

GeckoReplay distribution is a deterministic presentation layer over validated replay snapshots. It does not generate new market claims and does not call CoinGecko while formatting an existing snapshot.

## Shared evidence

`src/content-formatting.mjs` produces the consumer-facing card, daily-highlight, email-digest, replay-share and social-post formats. Every format retains the immutable replay/card URL and uses the same supporting statistics. Solana pool entries include a shortened contract-address suffix when multiple pools share a display pair. Aggregate Solana digest wording includes the selected-pool scope and candle coverage.

`src/share-image.mjs` renders the same formatted headline, metric, evidence rows, period, source attribution and replay link into downloadable SVG images. It supports `portrait` and `landscape` layouts without adding a raster or chart dependency.

## Email

The subscription API is server-only and rate-limited. It requires `consent: true`, normalizes email/frequency values, handles duplicate preferences, confirms subscriptions through a one-time token, and supports tokenized unsubscribe links. Subscription data and delivery logs are private ignored files.

Resend is an adapter, not a hard dependency. Configure `RESEND_API_KEY` and `RESEND_FROM_EMAIL` to enable live confirmation and digest delivery. Otherwise `npm run preview:digest` writes local HTML/plain-text previews and the API reports preview mode. Digest delivery is idempotent per period, immutable replay ID and subscriber ID.

## X

`src/x-distribution.mjs` creates copy-ready individual story and replay previews with immutable links and image URLs. Publishing is disabled unless `X_PUBLISH_ENABLED=true` and `X_API_ACCESS_TOKEN` are both configured. The command defaults to preview mode and the delivery log prevents repeat sends.

## Vercel persistence

Local development continues to use JSON files. When `POSTGRES_URL` (or `DATABASE_URL`) is present, `src/production-storage.mjs` uses Neon’s serverless Postgres driver for replay snapshots, subscription records/tokens and delivery records. Unique database keys protect replay IDs, email hashes and delivery keys across concurrent function instances. The four validated seed snapshots remain available from the read-only deployment bundle when the production database has not been seeded yet.

The prepared `/api/cron/digest` endpoint requires `Authorization: Bearer $CRON_SECRET`. It does not write local preview files in a serverless environment and reports preview-only status until Resend is configured. No schedule is enabled in `vercel.json` by default.

## Scheduler boundary

`npm run run:digest -- --period=daily` and `npm run run:digest -- --period=weekly` are scheduler-compatible entry points. They use the latest validated 24-hour or 7-day snapshot and the configured `DIGEST_TIMEZONE`; this project does not install or activate a production scheduler.
