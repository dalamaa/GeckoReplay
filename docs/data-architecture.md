# GeckoReplay Phase 3 data architecture

## Collection flow

One replay snapshot is collected at a single `observationEndMs` and reused for all four periods:

1. Query global current state, global hourly history, and global daily history.
2. Discover the current top-100 market-cap candidate universe.
3. Select a detailed shortlist of up to 20 liquid, non-stable, non-wrapped assets while forcing BTC, ETH, and SOL when present.
4. Query range history for the shortlist with bounded concurrency and in-flight request deduplication.
5. Query current categories and category lists for capability/coverage metadata only.
6. Discover Solana pools, select up to five candidates, and query daily OHLCV for all selected pools plus hourly OHLCV for up to three.
7. Run deterministic rules on the normalized snapshot, merge same-direction overlapping candidates, group related simultaneous major-asset moves, and select a small chronological card set.
8. Persist the replay JSON atomically under `data/replays/`.

The current discovery universe is stored separately from historical observations. A current top-100 ranking is never described as the historical top-100 for an earlier date. Current category membership is likewise not used to backdate sectors.

## Dataset shape

- `global.hourly` supports the 24-hour replay; `global.daily` supports 3-day, 7-day, and 30-day replay analysis.
- `coins[].history` contains price, market-cap, and reported-volume series for the detailed shortlist.
- `discovery.universe` is current candidate metadata; `discovery.shortlist` is the current collection decision.
- `sectors.currentCategories` is a current snapshot and `historicalMembershipAvailable` remains false.
- `solana.selectedPools[].history` contains normalized OHLCV. `historicalNetworkWideActivityAvailable` remains false.
- Coverage and collection errors are retained in the replay metadata so a partial snapshot is visible.

## Leakage and calculation controls

- Event candidates must begin and end inside the selected replay window; observations outside it can support a past-only baseline but cannot become an event anchor or period peak/low.
- Baselines use observations strictly earlier than the event timestamp.
- Daily analysis aggregates to UTC days before calculating daily changes.
- Solana hourly and daily OHLCV excludes the in-progress candle at collection time, deduplicates timestamps, and aggregates only a fixed common pool set for cross-pool comparisons.
- Recovery fractions use absolute prices: `(current - low) / (anchor - low)` for losses and `(peak - current) / (peak - anchor)` for surrendered gains. Cards also show price change from the extreme and return versus the anchor.
- Asset-specific major rules evaluate only their canonical CoinGecko ID; historical card statistics come from the historical series rather than current discovery metadata.
- Volume anomaly baselines use reported volume or non-overlapping OHLCV candle volume; the engine does not construct a rolling 24-hour sum.
- A 7-day replay evaluates significant daily intervals, rather than pretending that seven days of data are one event.
- Equivalent daily intervals use the same UTC-day aggregation regardless of whether they are viewed inside a 7-day or 30-day replay. The replay window changes eligibility, not the calculation for an interval that exists in both windows.
- When overlapping detections are merged, the card keeps the primary evidence interval instead of widening its event boundary across adjacent observations. This keeps the displayed interval and reported return aligned.
- Cards contain the threshold, observed values, baseline values where applicable, timestamp precision, source endpoints, and coverage.
- Final summaries compare Solana pool volume only across the same monitored pools and equivalent preceding duration when both periods have completed candles. The summary reports sample coverage and never describes it as network-wide activity.
- Rules are grouped for overlap deduplication; selection also limits repeated cards for one subject and category.
- Opposite-direction events are never merged. Related period-extreme cards at the same timestamp are reduced to one evidence-backed event, and replay selection is capped at two cards per UTC day for `30d`, three per day for `3d`/`7d`, and two per day for `24h`.

## Caching, persistence, and failure behavior

The server client has a short response cache, the collector deduplicates identical in-flight requests, and historical coin/pool requests run with bounded concurrency. A replay dataset is reused for the configured snapshot TTL (15 minutes by default). Each JSON file is written to a temporary sibling and renamed into place so readers do not see a partially written snapshot.

Individual optional requests can fail without discarding the rest of the snapshot. The failure is recorded in `coverage.collectionErrors`; rules requiring the missing data produce no card. API errors returned by the server contain only status/code/endpoint metadata and never the API key.

## Request budget

With the default limits, a complete collection is approximately:

`8 fixed discovery/global requests + detailed shortlist requests (up to 20) + selected pool daily requests (up to 5) + selected pool hourly requests (up to 3) = up to 36 network requests`, before retries. The same dataset serves all four periods, so generating `24h`, `3d`, `7d`, and `30d` does not multiply that collection cost. Cache hits and actual request counts are recorded in every replay’s `usage` object.

The practical budget can be lower when core assets overlap the shortlist, when optional endpoints are unavailable, or when a request is served from the client cache. Retries can increase network requests after transient failures.

## Phase 2.1 validation

Each new replay is written with `schemaVersion: "2.1"` and `validation.status: "validated"`. Candidate-to-card conversion rejects non-chronological timestamps, mismatched canonical asset IDs, inconsistent percentage calculations, and materially incomplete event or baseline coverage. Legacy snapshots remain immutable but are not selected as the current replay by the store until a validated snapshot exists.
