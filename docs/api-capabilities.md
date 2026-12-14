# GeckoReplay CoinGecko API capability report

Status: Live Phase 1 verification completed on 2026-12-13 using the configured Pro key. The key itself is not recorded here. The verifier made 15 targeted requests plus one small follow-up request pair for Solana response-shape inspection; all tested endpoints returned successful JSON responses.

This report separates documentation-based findings from results verified with the project credentials:

- **Documentation finding** means the behavior is described in CoinGecko’s official API documentation.
- **Credential result** is based on the configured Pro key and the exact sample requests listed below. A successful authentication does not imply access to endpoints that were not tested.

## Configuration and authentication

The client supports both documented modes:

| Plan | Base URL | Header |
| --- | --- | --- |
| Demo | `https://api.coingecko.com/api/v3` | `x-cg-demo-api-key` |
| Pro | `https://pro-api.coingecko.com/api/v3` | `x-cg-pro-api-key` |

The key is sent as a server-side header. Query-string authentication is deliberately not used because CoinGecko documents the risk of keys appearing in logs and browser history.

### Verified subscription access

The configured Pro key successfully accessed `/ping`, `/global`, `/global/market_cap_chart`, `/coins/markets`, both coin chart routes, both category routes, Solana top-pool discovery, Solana new-pool discovery and sampled pool OHLCV. The verification run produced no `401`, `403` or `429` responses. This establishes access for these tested requests only; it does not establish access to every Pro endpoint, every pagination depth or every historical pool. No maximum-depth request was made, so historical availability beyond the sampled replay windows remains unverified.

## Endpoint verification matrix

| Capability / endpoint | Documentation finding | Credential result |
| --- | --- | --- |
| API server status — `/ping` | Listed in Demo and Pro utility endpoints. | **Verified 200**; returned `gecko_says`. |
| Global market snapshot — `/global` | Current global data: active cryptocurrencies, markets, total market cap, total volume, market-cap percentages and 24-hour change. | **Verified 200**; returned the documented top-level `data` object. |
| Historical global market cap and volume — `/global/market_cap_chart` | Historical `market_cap` and `volume` arrays. Documented `days` values are `1`, `7`, `14`, `30`, `90`, `180`, `365`, and `max`; 1 day is hourly and 2+ days are daily. This endpoint is not listed in the Demo endpoint overview, so Demo access must be checked rather than assumed. | **Verified 200 under Pro.** `days=1`: 24 hourly points from `2026-12-13T02:00Z` to `2026-12-14T01:00Z`. `days=7`: 8 daily points from `2026-12-07T00:00Z` to `2026-12-14T00:00Z`. `days=30`: 31 daily points from `2026-11-14T00:00Z` to `2026-12-14T00:00Z`. Each point is `[Unix milliseconds, value]`. |
| Bulk market data — `/coins/markets` | Current price, market cap, volume and related fields for multiple coins; pagination is supported. | **Verified 200** for a 3-coin sample (`bitcoin`, `ethereum`, `solana`); returned current price, market cap, rank, total volume, 24-hour change and supply fields. |
| Historical coin data — `/coins/{id}/market_chart` | Returns timestamped price, market-cap and 24-hour volume arrays. Auto-granularity is 5-minute for 1 day from now, hourly for 2–90 days, and daily above 90 days. Demo historical data is documented as restricted to the past 365 days. | **Verified 200 for Solana.** The 7-day sample returned 169 hourly points in each of `prices`, `market_caps` and `total_volumes`, from `2026-12-07T03:00Z` to `2026-12-14T02:37:10Z`. |
| Historical coin range — `/coins/{id}/market_chart/range` | Accepts ISO dates or Unix timestamps. For a 2–90-day range, the documented default is hourly; the range endpoint is the route for exact 3-day and 30-day windows. | **Verified 200 for Solana.** Exact samples returned 24 hourly points for 24 hours (`2026-12-13T03:00Z`–`2026-12-14T02:00Z`), 72 for 3 days (`2026-12-11T03:00Z`–`2026-12-14T02:00Z`) and 720 for 30 days (`2026-11-14T03:00Z`–`2026-12-14T02:00Z`) in each series. |
| Category IDs — `/coins/categories/list` | Current list of category IDs and names. | **Verified 200**; returned 862 current categories. |
| Category market data — `/coins/categories` | Current category aggregates such as market cap, volume and 24-hour change. It does not establish historical membership. | **Verified 200**; returned 785 current category records with `market_cap`, `market_cap_change_24h`, `volume_24h`, top-coin fields and `updated_at`. |
| Solana pool discovery — `/onchain/networks/solana/pools` | Current top pools for a network; up to 20 pools per page. This is a selected/top-pool view, not network-wide DEX activity. | **Verified 200**; page 1 returned 20 pools and pool metadata including address, token prices, reserve, volume, transactions, price changes and `pool_created_at`. |
| Recently created Solana pools — `/onchain/networks/solana/new_pools` | Latest pools; documentation says pools created within the past 48 hours and up to 20 per page. It is not an arbitrary historical new-pool query. | **Verified 200**; page 1 returned 20 current new-pool records. Historical 3-, 7- or 30-day creation counts were not inferred. |
| Pool OHLCV — `/onchain/networks/solana/pools/{address}/ohlcv/{timeframe}` | Per-pool OHLCV with Unix timestamps. A response covers a maximum six-month range; `before_timestamp` pages backward. Historical access is plan-dependent: Basic is documented as past six months, while Analyst and above is documented from September 2021 subject to pool tracking start. | **Verified 200 under Pro** for a sampled Solana pool with `day` timeframe. The response contained `ohlcv_list` rows of six values `[timestamp, open, high, low, close, volume]`; this sampled pool returned 2 daily candles from `2026-12-13T00:00Z` to `2026-12-14T00:00Z`, so pool-specific tracking depth must be checked per pool. |
| Historical Solana network-wide DEX activity | No single network-wide historical activity endpoint is documented in this endpoint set. Pool and token trade routes are scoped to the requested pool/token. | **Not available as a single tested capability.** Do not aggregate the sampled top pools and label the result network-wide. |

The reusable verifier tests the listed routes, uses exact UTC range timestamps for Solana coin queries, and discovers a pool address before attempting pool OHLCV. It reports authentication, plan restriction, rate-limit and other failures without printing response headers, addresses or secrets.

## Replay-period feasibility

| Replay period | Global market chart | Coin historical chart | Solana pool OHLCV |
| --- | --- | --- | --- |
| Last 24 hours | **Verified:** direct `days=1` returned 24 hourly points. | **Verified:** exact range returned 24 hourly points per series. | Endpoint access verified, but the sampled pool returned only 2 daily candles; check each selected pool’s tracking depth. |
| Last 3 days | No documented `days=3` value; **verified workaround:** request `days=7` and slice daily observations. | **Verified:** exact range returned 72 hourly points per series. | Feasible only when each selected pool has sufficient history. |
| Last 7 days | **Verified:** direct `days=7` returned 8 daily points covering the requested window plus an inclusive boundary. | **Verified:** 7-day chart returned 169 hourly points per series. | Feasible only when each selected pool has sufficient history. |
| Last 30 days | **Verified:** direct `days=30` returned 31 daily points covering the requested window plus an inclusive boundary. | **Verified:** exact range returned 720 hourly points per series. | Feasible only when each selected pool has sufficient history; page with `before_timestamp` for older ranges if needed. |

All timestamps must be normalized to UTC. CoinGecko documents that historical values may be revised for up to two days after the date, so recent cards need an explicit observation timestamp and a settling policy.

## Additional historical data for anomaly detection

The tested endpoints provide enough observations for the four requested replay windows, but anomaly detection needs history before the replay window. Recommended collection requirements are:

- Keep at least a trailing 30–90 days of hourly coin price, market-cap and volume observations for tracked assets. This gives a past-only comparison baseline for a 24-hour to 30-day replay; the range is an engineering recommendation, not a CoinGecko plan guarantee.
- Keep daily global market-cap and volume observations for at least 90 days. The global chart endpoint supplies daily multi-day observations; it does not provide a direct `days=3` option.
- Store pool discovery snapshots with UTC collection time, pool address, pool creation time and the selected-pool universe. The OHLCV endpoint cannot prove historical network-wide Solana activity and individual pools may have very short tracking histories.
- Use pool OHLCV candle volume for non-overlapping interval analysis. Do not sum CoinGecko’s rolling 24-hour coin or global volume snapshots as hourly volume.
- Store category membership snapshots if historical sector membership is required. `/coins/categories` is current-state data with `updated_at`, not a historical membership query.
- Maintain a settling window of at least two days for recent historical observations because CoinGecko documents that historical values can be revised during that period.
- Build every baseline using only observations whose UTC timestamp is at or before the event timestamp. Never use the replay window’s future observations to explain an earlier card.

## Historical accuracy constraints

The implementation must preserve these boundaries:

- Current trending or category responses cannot be relabeled as historical trending or historical category membership.
- A rolling 24-hour volume field cannot be summed as independent hourly volume.
- Selected-pool observations cannot be described as Solana network-wide activity.
- An anomaly baseline must use only observations at or before the observation timestamp; future points are excluded.
- The product must state what the data shows and avoid inventing a cause for a price move.
- Failed endpoints produce no fabricated card or metric.

## Recommended data collection strategy

1. Store replay observations in UTC with the requested period, request timestamp, endpoint, parameters, and returned observation timestamps.
2. Use global chart data for market-wide market-cap and volume direction; use coin range charts for exact historical windows and coin-level price/market-cap/volume changes.
3. Treat category membership as a snapshot only unless GeckoReplay starts storing its own category snapshots.
4. Build Solana insights from a declared pool universe captured at collection time. Use per-pool OHLCV and label the pool set explicitly.
5. Do not use `/new_pools` to reconstruct 3-, 7- or 30-day historical pool creation without a separately collected history.
6. Cache stable responses and collect only the fields used by deterministic reporting templates.

## Estimated API requests per replay

The verifier used 15 targeted endpoint requests for capability coverage, plus one follow-up request pair to inspect the sampled Solana response shape. That is verification overhead, not the intended per-replay budget.

A minimal compact replay can use:

`1 global chart + 1 bulk market snapshot + N coin chart/range requests + 1 pool discovery + K pool OHLCV requests`

where `N` is the number of tracked coins and `K` is the number of selected Solana pools. The current default collector intentionally uses a broader representative sample—100-coin discovery, 20 detailed coin histories, and 5 selected pool histories—and the final shared generation measured **31 network requests, 0 cache hits**. All four replay periods reused that one collected dataset, so the four-snapshot run consumed 31 requests rather than 31 per period. A standalone replay with a fresh collector is therefore approximately 31 requests under the current defaults; a smaller tracked universe can reduce that count. Cache the global series, bulk market snapshot, category snapshot and pool discovery independently; do not repeat them for every card.

## Feasible detection criteria

| Proposed criterion | Phase 1 assessment |
| --- | --- |
| Global market-cap move over a replay window | Feasible, with daily resolution for multi-day global charts. |
| Global volume direction | Feasible as returned global volume observations; do not sum rolling snapshots. |
| Coin price, market-cap or volume change/anomaly | Feasible for tracked coin IDs using historical chart/range data and past-only baselines. |
| Current bulk market ranking | Feasible as current context, not as historical ranking unless snapshots are stored. |
| Current category aggregate change | Feasible as current context; historical category membership is not verified by these endpoints. |
| Solana selected-pool price/volume/OHLCV development | Feasible if the pool is discoverable and historical access is permitted. Label the pool universe. |
| Recently created Solana pools across the selected current response | Feasible for the documented latest 48-hour window. |
| Historical 3–30 day count of newly created Solana pools | Not feasible from `/new_pools` alone; requires a separately collected pool-creation history. |
| Historical network-wide Solana DEX activity | Not feasible as a direct metric from the listed routes; do not aggregate a handful of pools and call it network-wide. |

## Phase 1 conclusion

The Pro credentials support the core chronological engine inputs: global market-cap/volume history, hourly coin price/market-cap/volume history for all four replay windows, current bulk discovery, current sector aggregates, and selected Solana pool discovery plus per-pool OHLCV. The engine can deterministically order developments by UTC observation timestamp when it uses these sources with past-only baselines.

Sector developments must be labeled as current snapshots unless GeckoReplay begins collecting category snapshots over time. Solana developments must be labeled as selected-pool observations. Historical new-pool counts and network-wide Solana DEX activity are not supported by the tested routes and must not be presented as verified facts.

## Official documentation consulted

- [Authentication (Pro API)](https://docs.coingecko.com/reference/authentication)
- [Authentication (Demo API)](https://docs.coingecko.com/demo/reference/authentication.md)
- [Demo endpoint overview](https://docs.coingecko.com/demo/reference/endpoint-overview.md)
- [Global market cap chart](https://docs.coingecko.com/reference/global-market-cap-chart)
- [Coin historical chart](https://docs.coingecko.com/demo/reference/coins-id-market-chart.md)
- [Coin historical chart range](https://docs.coingecko.com/demo/reference/coins-id-market-chart-range.md)
- [Coin categories](https://docs.coingecko.com/demo/reference/coins-categories.md)
- [Top pools by network](https://docs.coingecko.com/demo/reference/top-pools-network.md)
- [New pools by network](https://docs.coingecko.com/demo/reference/latest-pools-network.md)
- [Pool OHLCV](https://docs.coingecko.com/demo/reference/pool-ohlcv-contract-address.md)
- [Errors and rate limits](https://docs.coingecko.com/docs/errors-and-rate-limits.md)

## Phase 2 handoff

The Phase 1 capability findings now feed the deterministic Phase 2 collector and detection engine. Phase 2 uses the verified historical coin/global data and explicitly scoped Solana pool data, while excluding unsupported historical category membership, historical new-pool counts and network-wide Solana activity claims. See [detection-rules.md](detection-rules.md), [data-architecture.md](data-architecture.md), and the generated replay evidence under `data/replays/`.
