# Editorial discovery and content intelligence

GeckoReplay now separates data collection from editorial selection:

`collect data → discover relationships → enrich with context → select useful stories → produce a digest`

The deterministic implementation lives in [`src/editorial-registry.mjs`](../src/editorial-registry.mjs) and [`src/editorial-discovery.mjs`](../src/editorial-discovery.mjs). It consumes the shared historical dataset; it does not make extra API requests per card.

## Editorial rules

The registry contains 40 criteria. An enabled criterion is still suppressed when its minimum coverage, timestamp alignment, or evidence requirements are not met. Rankings are always scoped to the monitored universe or the declared Solana sample.

| # | Criterion | Status | Required evidence / method | Boundary |
|---:|---|---|---|---|
| 1 | Total market-cap change | Enabled | Compare matching global market-cap boundaries | No boundary, no story |
| 2 | Largest monitored-market gain | Enabled | Rank matching-period monitored returns | Not a global rank |
| 3 | Largest monitored-market decline | Enabled | Rank matching-period monitored returns | Not a global rank |
| 4 | Market breadth | Enabled | Count monitored assets up, down, and flat | Requires five covered assets |
| 5 | Bitcoin dominance change | Disabled | Requires historical dominance series | Never infer from the monitored sample |
| 6 | Market recovery or reversal | Enabled | Ordered global decline/rally and confirmation | No future-point confirmation |
| 7 | Cumulative trading volume | Disabled | Would require non-overlapping intervals | Rolling 24h observations must not be summed |
| 8 | Average daily trading volume | Enabled | Average reported volume observations | Label as reported volume, not turnover |
| 9 | Volume increase | Enabled | Compare current and preceding average reported volume | No buying-pressure claim |
| 10 | Volume decrease | Enabled | Compare current and preceding average reported volume | No selling-pressure claim |
| 11 | Consistent volume leaders | Enabled | Count top-three monitored-volume appearances | Scoped to monitored assets |
| 12 | Volume relative to market cap | Enabled | Aligned reported volume / market cap | Describes a ratio, not liquidity or intent |
| 13 | Observed volume record | Enabled | Compare with prior observed maximum | Requires meaningful lookback |
| 14 | Cumulative price gainers | Enabled | Rank matching-period monitored returns | Scoped to monitored assets |
| 15 | Cumulative price losers | Enabled | Rank matching-period monitored returns | Scoped to monitored assets |
| 16 | Market-cap rank improvement | Enabled | Compare start/end monitored-universe ranks | Never call it a global rank |
| 17 | Market-cap rank decline | Enabled | Compare start/end monitored-universe ranks | Never call it a global rank |
| 18 | Outperformance versus Bitcoin | Enabled | Subtract matching Bitcoin return | Requires aligned intervals |
| 19 | Outperformance versus market | Enabled | Compare asset return with global market-cap return | No causal explanation |
| 20 | Lesser-known outperformance | Enabled | Asset outside monitored top five beats Bitcoin and market | Never call it an opportunity |
| 21 | Rank resilience | Enabled | Strong monitored rank despite a price decline | Does not imply capital inflow |
| 22 | Winning streak | Enabled | Longest positive adjacent observation sequence | State hourly or daily granularity |
| 23 | Losing streak | Enabled | Longest negative adjacent observation sequence | State hourly or daily granularity |
| 24 | Recovery from recent low | Enabled | Rise from observed low after a decline | Retrospective only |
| 25 | Decline from recent high | Enabled | Fall from observed high after a rally | Not an all-time claim |
| 26 | New period high | Enabled | New high with prior in-window context | Period high, not all-time high |
| 27 | New period low | Enabled | New low with prior in-window context | Period low, not all-time low |
| 28 | Asset up while market down | Enabled | Positive asset return during negative market interval | No causal explanation |
| 29 | Asset down while market up | Enabled | Negative asset return during positive market interval | No causal explanation |
| 30 | Range without end-to-end change | Enabled | Small close-to-close move with wide observed range | Show both range and close-to-close change |
| 31 | Rally retention | Enabled | Compare peak rally with retained gain | Retrospective only |
| 32 | Rally reversal | Enabled | Measure surrendered share of an earlier rally | Not a signal |
| 33 | Solana token volume | Enabled | Rank selected Solana tokens by average reported volume | Not all Solana tokens |
| 34 | Solana pool activity | Enabled | Sum completed, non-overlapping pool OHLCV candles | Selected pool sample, not network-wide |
| 35 | Solana pool liquidity change | Disabled | Requires historical reserves or liquidity | Current reserves cannot prove a historical change |
| 36 | Solana pool activity change | Enabled | Compare equivalent current/prior pool candle volumes | Preserve candle boundaries and sample scope |
| 37 | New Solana pool activity | Disabled | Requires historical creation, liquidity, and activity | Current new-pools snapshot cannot be backdated |
| 38 | Exchange listings/delistings | Disabled | Requires timestamped exchange event history | Current exchange lists are not historical events |
| 39 | Circulating-supply changes | Disabled | Requires timestamped supply history | Do not infer supply from price or market cap |
| 40 | Verified project developments | Disabled | Requires timestamped official announcements | No reliable historical announcement feed is collected |

Seven criteria are disabled: 5, 7, 35, 37, 38, 39, and 40. Unsupported criteria remain visible in replay metadata so a missing capability cannot silently become a card.

## Story selection

Story candidates are selected before legacy detector primitives. Routine threshold alerts—such as isolated volume multipliers, low-volume price moves, generic major-coin moves, and duplicate pool-volume alerts—remain available for diagnostics but are not allowed to fill the consumer replay. The older recovery/reversal detectors remain eligible only where they carry an anchor, pivot, confirmation, and recovered/surrendered-fraction calculation. The selected result is sorted by observation/confirmation time.

Deterministic story-family caps keep one theme from taking over a replay: at most three trading-activity stories, two Solana pool stories, and bounded counts for overview, performance, comparison, trend, and significant-event families. The cap is applied before chronological ordering.

Story templates currently include market overview; monitored gainers and losers; reported-volume leaders, shifts, consistency, ratios, and records; monitored market-cap rank changes; comparisons with Bitcoin and global market capitalization; winning/losing streaks, recoveries, declines, highs, lows, ranges, retained rallies, and reversals; and selected Solana token volume and selected-pool OHLCV activity.

Cards state what the data shows and include the relevant comparison or ranking method. They do not add mandatory “why it stands out,” “worth exploring,” or “what you can do” sections, and they do not infer causes or give trading advice.

## Data and accuracy controls

- Coin volume stories use averages, maxima, or aligned changes in reported observations. Rolling 24-hour values are never summed as independent turnover.
- Solana pool stories use completed non-overlapping OHLCV candles and name the selected pool sample.
- Baselines and event confirmation use only observations at or before the event timestamp.
- Every card retains evidence, coverage, source endpoints, and internal calculations even though the consumer card uses a concise description.
- Distribution formatters reuse the same validated card evidence; they do not invent channel-specific facts.

## Fundamental-news boundary

The current collector verifies market, coin-history, category-snapshot, pool-discovery, and pool-OHLCV data. It does not collect a timestamped historical announcement, listing, delisting, supply-event, or official-project-development feed. Current descriptions, status metadata, category membership, and the current `/new_pools` response therefore cannot become historical replay stories. Adding fundamental-news stories requires a separately verified timestamped source and original-source links before enabling criteria 38–40.

## Review checklist

Before a snapshot is served, review chronological timestamps, duplicate subjects, scope labels, sufficient evidence, readable values, Solana sample boundaries, and unsupported causal language. Immutable snapshots keep the exact evidence used for the website and future distribution channels.
