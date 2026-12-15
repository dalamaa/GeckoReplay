# GeckoReplay

### Beyond the headlines. One swipe at a time.

**Discover what other crypto recaps overlook — through engaging, bite-sized, Tinder-style market intelligence in just 60 seconds.**

The biggest opportunities in crypto aren't always in the headlines. Sometimes, they're hiding in the data.

While everyone else is reading the same market updates, GeckoReplay helps you uncover unusual trading activity, emerging patterns and overlooked market developments that could give you an edge.

And we make discovering them as engaging as swiping through Tinder.

**Not another crypto news recap. A new way to discover market intelligence.**

[Try GeckoReplay](https://geckoreplay.vercel.app/) · [Watch the 67-second demo](https://youtu.be/InEaFn7wLPE)

Built for the **CoinGecko × Solana Long Tail Hackathon — Analytics, Data & Media Track.**

## What could you be missing?

In one historical replay, GeckoReplay uncovered a striking divergence:

- **+1,159.75%** trading volume in an individual SOL/USDC liquidity pool.
- **−57.1%** combined trading activity across five monitored Solana pools.
- Individual pool volume surged from **$205.75K to $2.59M**.

While the broader monitored sample was experiencing declining activity, one pool was moving dramatically in the opposite direction.

That's the kind of discovery you could easily miss in an ordinary market recap — and a reason to take a closer look.

This is a genuine historical observation generated from CoinGecko on-chain data, not a prediction or a claim about network-wide Solana activity.

**Discover more. Scroll less. Stay ahead of the noise.**

## Why GeckoReplay is different

GeckoReplay is for busy crypto enthusiasts who do not continuously monitor cryptocurrency markets. It reconstructs what changed during a completed historical window instead of presenting only current prices or a fragmented news feed.

Its differentiation is the combination of matching-period historical comparisons, deterministic development detection, evidence panels, a short catch-up mode and a fuller replay in one consumer-facing flow. GeckoReplay does not claim to be the first, only or most accurate product of its kind.

## How GeckoReplay Works

1. Choose one of four replay periods: 24 hours, 3 days, 7 days or 30 days. The homepage defaults to 7 days.
2. Choose a reading mode. The homepage defaults to the 60-second catch-up.
3. Swipe, use Previous/Next, or use keyboard arrow keys to move through the cards.

The 60-second catch-up ranks the validated story set, prioritizes high-signal summaries and distinct subjects, and selects up to five stories. It is an editorial selection, not a simple truncation of the full replay and it is not strictly chronological.

The full replay includes summary cards followed by dated developments in chronological order. Both modes preserve the selected period, story evidence, replay progress, undo behavior and reviewed-card collection.

Each story can expose supporting statistics, source links and scope labels. Replay and card links can be copied or shared through the existing share menu. Card sharing also provides portrait and landscape downloadable story images. Historical replays show their actual start and end dates in the replay metadata.

## Application Screenshots

The final production screenshots are captured from the deployed application and show the homepage, an active 60-second replay and a Solana story with evidence open.

![GeckoReplay homepage with the requested headline, 7-day period selected, 60-second catch-up selected and Catch me up button visible](docs/screenshots/homepage.png)

*Homepage showing the requested headline with 7 days and the 60-second catch-up selected.*

![Active 60-second catch-up replay showing the historical 7-day market overview story](docs/screenshots/quick-replay.png)

*Active 60-second catch-up showing a genuine historical market overview story.*

![Active Solana replay story showing SOL / USDC pool activity and its supporting evidence](docs/screenshots/solana-insight.png)

*Solana story showing selected-pool activity and its supporting evidence.*

## Example Market Insights

The following examples come from the immutable 7-day replay `replay-7d-4c6e347c2982`, covering **December 7, 2026 09:54 UTC through December 14, 2026 09:54 UTC**.

- **Market context:** The global market-cap observation changed by approximately **−0.03%**. Six of 20 monitored assets gained; Bitcoin changed **−1.40%**, Ethereum **+1.24%** and Solana **−3.13%**. This is a historical comparison from CoinGecko global and monitored-asset observations, not a causal explanation.
- **Distinct asset movement:** Litecoin was the largest monitored gainer at **+11.68%**. The replay ranks it against the other 20 monitored assets using matching-period historical price observations from `/coins/litecoin/market_chart/range` and the other monitored-asset range requests.
- **Solana pool divergence:** One uniquely addressed **SOL / USDC** pool rose from **$205.75K** in the preceding equivalent period to **$2.59M**, a **+1,159.75%** change. At the same time, aggregate activity across the five selected pools fell from **$120.17M** to **$51.60M**, or **−57.1%**. This is selected-pool activity based on completed, non-overlapping OHLCV candles; it is not network-wide Solana volume and the data does not establish a cause.

[Open the historical Solana pool divergence story](https://geckoreplay.vercel.app/r/replay-7d-4c6e347c2982/card/card-215b685f1325604b)

## How CoinGecko API Is Used

Replay generation uses the server-side CoinGecko client. API credentials are never sent to the browser.

| Exact endpoint | Data retrieved | Transformation or calculation | Resulting functionality |
| --- | --- | --- | --- |
| `/global/market_cap_chart?days=1` | Recent global market-cap and volume series | Normalized into hourly global observations for 24-hour comparisons | Global market context in 24-hour replays and related detection rules |
| `/global/market_cap_chart?days=90` | Historical global market-cap and volume series | Normalized into daily observations for 3-day, 7-day and 30-day windows | Historical market context, market returns and global comparison stories |
| `/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1` | Current candidate universe, market caps, ranks and reported volume | Selects a current top-market-cap candidate universe and a detailed shortlist; current discovery is not backdated | Determines which assets receive detailed historical requests and supplies current scope metadata |
| `/coins/{id}/market_chart/range?vs_currency=usd&from={from}&to={to}` | Historical price, market-cap and reported-volume series for the detailed shortlist | Aligns observations to the replay window, calculates returns, rankings, ratios, trends and volume comparisons | Asset stories, gainers/losers, market-cap comparisons, volume stories and evidence panels |
| `/onchain/networks/solana/pools?page=1` | Current Solana pool discovery records | Normalizes pool addresses and selects up to five pools using the configured selection rules | Defines the selected Solana pool sample |
| `/onchain/networks/solana/pools/{address}/ohlcv/day?limit=100` | Historical daily OHLCV candles for selected pools | Uses completed, non-overlapping candles and compares equivalent periods | Solana pool activity stories for 3-day, 7-day and 30-day replays |
| `/onchain/networks/solana/pools/{address}/ohlcv/hour?limit=100` | Historical hourly OHLCV candles for up to three selected pools | Uses completed hourly candles for the 24-hour window | Solana pool activity stories when hourly coverage is available |

The collector also requests `/global`, `/coins/categories`, `/coins/categories/list` and `/onchain/networks/solana/new_pools?page=1`. These are retained for current-state coverage and capability metadata; they do not establish historical category membership, historical new-pool activity or network-wide Solana activity. The connectivity verification script also checks `/ping`, `/coins/{id}/market_chart`, exact range variants, category routes and new-pool discovery. Those checks are not additional replay-generation stories.

Removing CoinGecko would prevent GeckoReplay from collecting the historical market, asset and selected-pool observations needed to generate new replays. Previously generated validated snapshots can still be displayed from local JSON files, bundled seed snapshots or production Postgres storage.

GeckoReplay adds value through matching-period historical comparisons, development detection, validation, ranking, source metadata and interactive presentation rather than presenting raw API responses as a feed.

## How Solana Is Used

The application uses CoinGecko’s onchain integrations for a selected set of Solana liquidity pools. The collector discovers candidate pools from `/onchain/networks/solana/pools`, keeps their pool addresses and names, selects up to five configured records, and requests historical daily OHLCV for the selected set plus hourly OHLCV for up to three of them.

For each replay window, only completed candles inside the current period and its matching preceding period are compared. Candle volumes are summed once per non-overlapping interval. The detection engine turns pool-level volume rankings and period-over-period changes into market stories with supporting statistics, timestamps and the label **selected Solana pool sample**.

This is not wallet integration, a smart-contract interface, direct blockchain transaction processing or network-wide Solana coverage. Repeated trading-pair names remain separate when their pool addresses differ. The documented SOL / USDC divergence above is therefore explicitly a selected-pool observation.

## Analytical Methodology

The historical collector normalizes CoinGecko responses into global series, a current discovery universe, detailed coin histories and selected-pool OHLCV. The detection engine compares observations against matching historical baselines, validates timestamp boundaries and coverage, merges overlapping candidates, applies story-family limits and ranks the remaining candidates.

Cards retain their evidence, source endpoints, source links, scope and coverage metadata. The replay service rejects invalid or incomplete cards and writes validated snapshots atomically. Consumer copy avoids unsupported causal claims and does not convert current discovery or selected-pool data into historical network-wide claims.

## Architecture

```text
CoinGecko market history + selected Solana pool OHLCV
                         ↓
              Historical collection and cache
                         ↓
          Detection, validation and editorial ranking
                         ↓
              Validated replay JSON snapshots
                         ↓
              Swipeable browser application
                         ↓
          Share links, story images and previews
```

Local development uses JSON files. Vercel production can use the Neon serverless Postgres adapter when `POSTGRES_URL` is configured. The four validated seed snapshots remain bundled as a read-only fallback. Production storage also holds subscription and delivery records when configured.

## Installation and Configuration

The supported runtime is **Node.js 24.x**, as pinned in `package.json` and used by the Vercel configuration.

```sh
git clone https://github.com/dalamaa/GeckoReplay.git
cd GeckoReplay
npm ci
cp .env.example .env
```

For fresh replay generation, supply a valid server-side CoinGecko credential in `.env`:

```text
COINGECKO_API_KEY=your-server-side-key
COINGECKO_API_PLAN=pro
COINGECKO_BASE_URL=https://pro-api.coingecko.com/api/v3
```

`COINGECKO_API_KEY` is mandatory for fresh collection. Use `COINGECKO_API_PLAN=demo` with the Demo base URL only when the account and requested endpoints support it. `POSTGRES_URL` is required for durable Vercel production storage but is optional for local JSON storage. Resend and X values are optional distribution credentials; they are not required to browse existing snapshots locally.

The remaining supported settings and their defaults are documented in `.env.example`. Keep `.env` local; it is ignored by Git.

## Running the Application

Start the local server with:

```sh
npm start
```

Open [http://localhost:4185](http://localhost:4185). `npm run dev` starts the same server with Node’s watch mode. The existing fresh-generation command is:

```sh
npm run generate:samples
```

It uses one shared collected dataset and writes generated replay documents through the existing replay store. Use it only when fresh CoinGecko generation is intentionally required; the immutable files in `data/seed-replays/` are not regenerated by this command.

## Testing and Verification

The repository’s applicable checks are:

```sh
npm run build
npm run check
npm run test:engine
npm run test:historical
npm run test:content
npm run test:distribution
```

For live API capability checks, configure the server-side key and run:

```sh
npm run verify:api
```

The verification script summarizes endpoint outcomes without printing the API key. Preview commands for digest and X content do not send external email or publish an external post.

## Sharing and Distribution

Replay and card links can be copied or shared through the application’s share menu. Card sharing provides portrait and landscape downloadable story images, and supports native device sharing where the browser provides it. Preview endpoints generate digest and X content without sending email or publishing externally.

## Deployment and Optional Distribution Features

The existing Vercel deployment uses the repository root, `npm ci`, `npm run build`, the `public` output directory and Node.js 24.x. `vercel.json` routes API, replay and confirmation paths to the serverless entry point while static files are served from `public`.

When `POSTGRES_URL` is configured, production can store new validated replay documents, subscriptions and delivery records in Postgres. Without it, the deployment can still serve the bundled seed snapshots, but subscription and delivery records are not durable across serverless instances.

Email delivery is live only when both `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are configured. Otherwise the application stays in preview-only mode, does not send confirmation or digest email, and hides the public subscription form. X publishing is disabled unless `X_PUBLISH_ENABLED=true` and `X_API_ACCESS_TOKEN` are both configured. Copy-ready X previews are available without external publishing. No production cron schedule is activated by default.

## Hackathon Development

The complete local Git history is non-shallow. The initial development commit is dated **2026-12-14**. Subsequent commits document Vercel runtime bundling, serverless startup hardening, include-file configuration, static framework detection, final submission preparation, production screenshot capture and replay presentation corrections. This README records only the dates and milestones present in the repository history.

## Known Limitations

- The four bundled seed snapshots are historical replays, not a live market feed.
- Production freshness depends on recent generated snapshots, configured Postgres storage and valid CoinGecko access; otherwise the bundled historical snapshots remain available through their immutable IDs.
- The market universe is a current discovery shortlist, not a historically reconstructed top-100 membership set.
- Solana coverage is limited to a selected pool sample and can have incomplete candle coverage.
- Email delivery, durable production subscriptions, X publishing and scheduling require optional external configuration.
- The application does not claim historical network-wide Solana DEX volume, wallet activity or causal explanations for price movements.

## Attribution

Market and selected Solana pool data are provided through CoinGecko APIs. GeckoReplay preserves CoinGecko attribution in the application and labels selected Solana pool activity as sample data rather than network-wide volume.
