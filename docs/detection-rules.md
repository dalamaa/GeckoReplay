# GeckoReplay detection rules

The original 40-rule registry remains the diagnostic detector layer. Consumer replays now use the separate 40-criterion editorial discovery registry documented in [editorial-discovery.md](editorial-discovery.md). Editorial story candidates replace routine threshold alerts when cards are selected; the technical rules remain available for evidence, regression tests, and future calibration.

Thresholds are deliberately provisional and should be calibrated against replay samples. Percentage thresholds refer to the selected UTC interval: hourly for `24h`, daily for `3d`, `7d`, and `30d`.

## Registry

| # | Rule | Category | Required data | Provisional threshold(s) | Status | Deduplication |
|---:|---|---|---|---|---|---|
| 1 | `global-significant-rally` | Overall market | Global market cap | 3% daily; 1.5% hourly | Enabled | Global direction |
| 2 | `global-significant-selloff` | Overall market | Global market cap | 3% daily; 1.5% hourly | Enabled | Global direction |
| 3 | `global-recovery` | Overall market | Global market cap | 3% decline; recover 60% | Enabled | Global reversal |
| 4 | `global-reversal` | Overall market | Global market cap | 3% rally; surrender 60% | Enabled | Global reversal |
| 5 | `global-volume-anomaly` | Overall market | Global volume | 2x prior median; 4x extreme marker | Enabled | Global volume |
| 6 | `broad-rally-participation` | Overall market | Covered coin prices | 60% participation; at least 5 assets | Enabled | Broad participation |
| 7 | `broad-selloff-participation` | Overall market | Covered coin prices | 60% participation; at least 5 assets | Enabled | Broad participation |
| 8 | `market-volatility` | Overall market | Covered coin prices | 2x past dispersion; at least 5 assets | Enabled | Market volatility |
| 9 | `bitcoin-move` | Major cryptocurrencies | Bitcoin prices | 5% daily; 2% hourly | Enabled | Coin direction |
| 10 | `ethereum-move` | Major cryptocurrencies | Ethereum prices | 5% daily; 2% hourly | Enabled | Coin direction |
| 11 | `solana-move` | Major cryptocurrencies | Solana prices | 5% daily; 2% hourly | Enabled | Coin direction |
| 12 | `ethereum-outperforms-btc` | Major cryptocurrencies | ETH and BTC prices | 8 percentage-point spread | Enabled | Major relative |
| 13 | `solana-outperforms-btc-eth` | Major cryptocurrencies | SOL, BTC, and ETH prices | 8 percentage-point spread | Enabled | Major relative |
| 14 | `major-recovery` | Major cryptocurrencies | Major-asset prices | 5% decline; recover 60% | Enabled | Coin reversal |
| 15 | `major-surrenders-gains` | Major cryptocurrencies | Major-asset prices | 5% rally; surrender 60% | Enabled | Coin reversal |
| 16 | `major-period-extreme` | Major cryptocurrencies | Major-asset prices | 1% preceding high/low break | Enabled | Coin extreme |
| 17 | `exceptional-price-gain` | Individual cryptocurrencies | Coin prices, market cap, volume | 15% daily; 5% hourly; $50m cap; $5m volume | Enabled | Coin direction |
| 18 | `exceptional-price-decline` | Individual cryptocurrencies | Coin prices, market cap, volume | 15% daily; 5% hourly; $50m cap; $5m volume | Enabled | Coin direction |
| 19 | `token-rallies-against-market` | Individual cryptocurrencies | Coin prices and global market cap | 8 percentage-point relative spread | Enabled | Coin relative |
| 20 | `token-declines-against-market` | Individual cryptocurrencies | Coin prices and global market cap | 8 percentage-point relative spread | Enabled | Coin relative |
| 21 | `market-cap-growth` | Individual cryptocurrencies | Coin market caps | 10% daily; 4% hourly | Enabled | Coin market cap |
| 22 | `sustained-price-rally` | Individual cryptocurrencies | Coin prices | 3 qualifying observations; 1% daily; 0.5% hourly | Enabled | Coin sustained |
| 23 | `recovery-from-period-low` | Individual cryptocurrencies | Coin prices | 10% decline; recover 60% | Enabled | Coin extreme |
| 24 | `collapse-from-period-high` | Individual cryptocurrencies | Coin prices | 10% rally; surrender 60% | Enabled | Coin extreme |
| 25 | `reported-volume-2x` | Trading activity | Coin reported volumes | 2x past-only median | Enabled | Coin volume |
| 26 | `reported-volume-4x` | Trading activity | Coin reported volumes | 4x past-only median | Enabled; merged with rule 25 when overlapping | Coin volume |
| 27 | `rising-volume-rising-price` | Trading activity | Coin prices and volumes | 2x volume baseline; 2% price rise | Enabled | Coin volume direction |
| 28 | `rising-volume-falling-price` | Trading activity | Coin prices and volumes | 2x volume baseline; 2% price fall | Enabled | Coin volume direction |
| 29 | `high-volume-flat-price` | Trading activity | Coin prices and volumes | 2x volume baseline; price within 2% | Enabled | Coin volume direction |
| 30 | `price-move-low-volume` | Trading activity | Coin prices and volumes | 5% price move; volume at most 0.75x baseline | Enabled | Coin volume direction |
| 31 | `sector-outperforms` | Sector developments | Historical category membership | 8 percentage-point spread | Disabled | Sector relative |
| 32 | `sector-underperforms` | Sector developments | Historical category membership | 8 percentage-point spread | Disabled | Sector relative |
| 33 | `sector-leadership-change` | Sector developments | Historical category membership | No safe threshold | Disabled | Sector leadership |
| 34 | `sector-broad-rally` | Sector developments | Historical category membership | 60% participation | Disabled | Sector breadth |
| 35 | `sector-divergence` | Sector developments | Historical category membership | 8 percentage-point spread | Disabled | Sector divergence |
| 36 | `solana-pool-volume-increase` | Solana ecosystem | Selected Solana pool OHLCV | 2x aggregate candle-volume baseline; at least 2 pools | Enabled | Pool volume |
| 37 | `solana-pool-volume-decline` | Solana ecosystem | Selected Solana pool OHLCV | At most 0.5x aggregate baseline; at least 2 pools | Enabled | Pool volume |
| 38 | `solana-pool-exceptional-activity` | Solana ecosystem | Selected Solana pool OHLCV | 4x pool candle-volume baseline | Enabled | Individual pool volume |
| 39 | `new-solana-pool-activity` | Solana ecosystem | Historical pool creation and liquidity | Current new-pool snapshot is insufficient | Disabled | New pool |
| 40 | `solana-ecosystem-outperformance` | Solana ecosystem | Selected ecosystem coin history and global market cap | 8 percentage-point spread; at least 2 assets | Enabled | Solana relative |

## Disabled rules and boundaries

Rules 31–35 are disabled because CoinGecko’s current category constituents do not establish historical membership. Rule 39 is disabled because the available new-pools response is a current snapshot and current liquidity cannot prove historical liquidity or activity. These rules remain in the registry so the product reports the missing capability explicitly rather than silently treating current metadata as historical.

The detector never presents an observed relationship as a cause. It also does not claim that the selected Solana pools represent the entire network, nor does it use a rolling 24-hour sum where the API’s OHLCV candles already represent intervals. Final summary volume comparisons use the same pool membership and an equivalent preceding duration.

## Phase 2.1 editorial and accuracy controls

Major-asset rules are bound to canonical CoinGecko IDs (`bitcoin`, `ethereum`, and `solana`); a card’s historical statistics must reconcile to the same subject. Recovery and reversal cards use absolute-price anchors and explicitly distinguish the fraction of a loss recovered or gain surrendered from the price change since the low/high and the return to the anchor. An event that does not have a qualifying chronology, begins outside the selected replay window, uses an unfinished OHLCV candle, or lacks adequate baseline coverage is rejected. Recovery, surrender-gains, and period-extreme rules use in-window event observations; outside-window values may remain comparison evidence only.

Cards are sorted by confirmation/observation time. Same-direction overlapping detections are merged, simultaneous major-asset moves can be grouped into one evidence-backed card, opposite-direction events are kept separate, and temporal caps reduce repetitive daily coverage. Consumer descriptions use ordinary market language; calculations, baselines, coverage, and source endpoints remain available in supporting evidence.
