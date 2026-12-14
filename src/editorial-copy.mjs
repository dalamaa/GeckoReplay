function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatNumber(value, digits = 2) {
  const parsed = number(value);
  return parsed === null ? '—' : parsed.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function formatPercent(value, { signed = false, absolute = false, digits = 2 } = {}) {
  const parsed = number(value);
  if (parsed === null) return '—';
  const displayed = absolute ? Math.abs(parsed) : parsed;
  const prefix = signed && displayed > 0 ? '+' : '';
  return `${prefix}${displayed.toLocaleString('en-US', { maximumFractionDigits: digits })}%`;
}

function formatUsd(value) {
  const parsed = number(value);
  if (parsed === null) return '—';
  const absolute = Math.abs(parsed);
  const suffix = absolute >= 1e12 ? 'T' : absolute >= 1e9 ? 'B' : absolute >= 1e6 ? 'M' : absolute >= 1e3 ? 'K' : '';
  const divisor = suffix === 'T' ? 1e12 : suffix === 'B' ? 1e9 : suffix === 'M' ? 1e6 : suffix === 'K' ? 1e3 : 1;
  const maximumFractionDigits = suffix ? 2 : absolute < 0.01 ? 6 : absolute < 1 ? 4 : absolute < 100 ? 2 : 0;
  return `$${(parsed / divisor).toLocaleString('en-US', { maximumFractionDigits })}${suffix}`;
}

function ordinal(value) {
  const parsed = number(value);
  if (parsed === null) return '—';
  const mod100 = parsed % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[parsed % 10] || 'th';
  return `${parsed}${suffix}`;
}

function formatMultiple(value) {
  const parsed = number(value);
  return parsed === null ? '—' : `${parsed.toLocaleString('en-US', { maximumFractionDigits: 2 })}×`;
}

function subjectName(card) {
  return card.subject?.name || card.subjectName || 'The asset';
}

function evidenceFor(card) {
  return card.supportingStatistics || card.evidence || {};
}

function primaryValue(card) {
  return number(card.primaryMetric?.value ?? card.metricValue);
}

function primaryDirection(card) {
  return card.primaryMetric?.direction || card.direction || null;
}

function directionVerb(direction) {
  return direction === 'down' ? 'fell' : direction === 'up' ? 'rose' : direction === 'low' ? 'hit a new low' : direction === 'high' ? 'hit a new high' : 'changed';
}

function percentFromVolume(current, baseline) {
  const currentValue = number(current);
  const baselineValue = number(baseline);
  if (currentValue === null || baselineValue === null || baselineValue === 0) return null;
  return ((currentValue - baselineValue) / Math.abs(baselineValue)) * 100;
}

function relatedAssetsHeadline(card, evidence) {
  if (!Array.isArray(evidence.relatedAssets) || evidence.relatedAssets.length < 2) return null;
  const names = evidence.relatedAssets.map((asset) => asset.name).filter(Boolean);
  const subject = names.length > 2 ? `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}` : names.join(' and ');
  return `${subject} ${primaryDirection(card) === 'down' ? 'fell' : 'rallied'} together.`;
}

function periodPhrase(card) {
  return ({ '24h': 'the last 24 hours', '3d': 'the last 3 days', '7d': 'the last 7 days', '30d': 'the last 30 days' })[card.period] || 'this replay period';
}

function periodOverviewHeadline(card, evidence, value) {
  const rising = number(evidence.rising);
  const falling = number(evidence.falling);
  if (value !== null && Math.abs(value) < 0.5 && rising !== null && falling !== null && rising !== falling) {
    const window = ({ '24h': 'the last 24 hours', '3d': 'three days', '7d': 'week', '30d': 'month' })[card.period] || periodPhrase(card);
    return `Crypto ended the ${window} nearly unchanged, but most monitored coins ${falling > rising ? 'fell' : 'gained'}.`;
  }
  return `Crypto ${primaryDirection(card) === 'down' ? 'fell' : 'rose'} ${formatPercent(value, { absolute: true })} over ${periodPhrase(card)}.`;
}

function entryName(entry) {
  const name = entry?.name || entry?.id || entry?.address || 'Asset';
  if (!entry?.address || !entry?.name) return name;
  return `${name} · ${entry.address.slice(0, 6)}…${entry.address.slice(-4)}`;
}

function entryList(entries = [], formatter) {
  return entries.slice(0, 5).map((entry) => formatter(entry)).join('; ');
}

function leaderboardDescription(evidence, valueFormatter, label) {
  const entries = Array.isArray(evidence.entries) ? evidence.entries : [];
  if (!entries.length) return null;
  return `${entryList(entries, (entry) => `${entryName(entry)} ${valueFormatter(entry)}`)}. Ranked by ${label}.`;
}

function humanJoin(names) {
  if (names.length <= 1) return names[0] || 'These assets';
  if (names.length === 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
}

function streakUnit(evidence) {
  if (evidence.intervalLabel === 'daily') return 'days';
  if (evidence.intervalLabel === 'hourly') return 'hours';
  return evidence.intervalLabel ? `${evidence.intervalLabel} observations` : 'observations';
}

function recoveryHeadline(subject, evidence) {
  const recovered = number(evidence.recoveryFractionPct);
  if (recovered === null) return `${subject} recovered after an earlier selloff.`;
  const amount = formatPercent(recovered, { absolute: true, digits: 0 });
  return `${subject} recovered ${recovered < 100 ? 'nearly ' : ''}${amount} of its earlier losses.`;
}

function surrenderedGainsHeadline(subject, evidence) {
  const surrendered = number(evidence.surrenderFractionPct);
  if (surrendered === null) return `${subject} reversed after an earlier rally.`;
  if (surrendered > 100 && number(evidence.returnFromAnchorPct) !== null && number(evidence.returnFromAnchorPct) < 0) return `${subject} erased its earlier rally and fell even further.`;
  const amount = formatPercent(surrendered, { absolute: true, digits: 0 });
  return `${subject} gave back ${surrendered < 100 ? 'nearly ' : ''}${amount} of an earlier rally.`;
}

function poolActivityHeadline(evidence) {
  const leader = Array.isArray(evidence.entries) ? evidence.entries[0] : null;
  const change = number(leader?.changePct);
  if (!leader || change === null) return 'Solana pool activity changed across the monitored sample.';
  return `${entryName(leader)} pool activity ${change < 0 ? 'fell' : 'rose'} ${formatPercent(change, { absolute: true, digits: 0 })} versus the preceding period.`;
}

export function consumerHeadline(card) {
  const ruleId = card.ruleId;
  const evidence = evidenceFor(card);
  const subject = subjectName(card);
  const value = primaryValue(card);
  const related = relatedAssetsHeadline(card, evidence);
  if (related) return related;
  if (ruleId === 'period-overview') return periodOverviewHeadline(card, evidence, value);
  if (ruleId === 'period-performance-gainers') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} was the biggest monitored gainer over ${periodPhrase(card)} at +${formatPercent(leader.changePct, { absolute: true })}.` : `The biggest monitored gainers over ${periodPhrase(card)}.`;
  }
  if (ruleId === 'period-performance-losers') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} was the biggest monitored loser over ${periodPhrase(card)} at −${formatPercent(leader.changePct, { absolute: true })}.` : `The biggest monitored losers over ${periodPhrase(card)}.`;
  }
  if (ruleId === 'volume-leaderboard') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} led average reported volume over ${periodPhrase(card)} at ${formatUsd(leader.averageReportedVolumeUsd)}.` : `The most traded monitored cryptocurrencies over ${periodPhrase(card)}.`;
  }
  if (ruleId === 'volume-shift') {
    const leader = evidence.entries?.[0];
    const change = number(leader?.changePct);
    return leader && change !== null ? `${entryName(leader)} reported volume ${change < 0 ? 'fell' : 'rose'} ${formatPercent(change, { absolute: true, digits: 0 })} versus the preceding period.` : 'Reported volume changed most across these monitored assets.';
  }
  if (ruleId === 'volume-dominance') {
    const leaders = Array.isArray(evidence.entries) ? evidence.entries : [];
    const topCount = number(leaders[0]?.topThreeObservations);
    const observations = number(leaders[0]?.observations);
    const names = leaders.filter((entry) => number(entry.topThreeObservations) === topCount).slice(0, 3).map(entryName);
    if (topCount !== null && observations !== null && names.length) return topCount === observations
      ? `${humanJoin(names)} led reported volume throughout the period.`
      : `${humanJoin(names)} appeared most often among the period's top-three volume leaders.`;
    return 'These assets appeared most often among the monitored volume leaders.';
  }
  if (ruleId === 'volume-to-market-cap') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} had the highest average volume relative to market cap.` : 'These assets traded the most relative to their market caps.';
  }
  if (ruleId === 'volume-record') return `${subject} set its highest observed volume in the available lookback.`;
  if (ruleId === 'market-cap-rank-shift') return 'These assets moved most in monitored market-cap rank.';
  if (ruleId === 'btc-relative-performance') return `${subject} outperformed Bitcoin by ${formatPercent(value, { absolute: true })}.`;
  if (ruleId === 'market-relative-performance') return `${subject} outpaced the global market by ${formatPercent(value, { absolute: true })}.`;
  if (ruleId === 'lesser-known-outperformance') return `${subject} was a monitored standout beyond the top five.`;
  if (ruleId === 'rank-resilience') return `${subject} held a top monitored rank despite a price decline.`;
  if (ruleId === 'global-recovery' || ruleId === 'major-recovery') return recoveryHeadline(subject, evidence);
  if (ruleId === 'global-reversal' || ruleId === 'major-surrenders-gains') return surrenderedGainsHeadline(subject, evidence);
  if (ruleId === 'winning-streak' || ruleId === 'losing-streak') {
    const cumulative = number(evidence.cumulativeReturnPct) ?? value;
    const direction = primaryDirection(card) === 'down' ? 'lost' : 'gained';
    return `${subject} ${direction} ${formatPercent(cumulative, { absolute: true })} over ${formatNumber(evidence.consecutiveIntervals, 0)} consecutive ${streakUnit(evidence)}.`;
  }
  if (ruleId === 'recovery-from-low-story') return `${subject} recovered ${formatPercent(value, { absolute: true })} from its recent low.`;
  if (ruleId === 'decline-from-high-story') return `${subject} fell ${formatPercent(value, { absolute: true })} from its recent high.`;
  if (ruleId === 'period-high-story') return `${subject} finished at a new period high.`;
  if (ruleId === 'period-low-story') return `${subject} finished at a new period low.`;
  if (ruleId === 'range-without-change') return `${subject} ended nearly unchanged after a wide swing.`;
  if (ruleId === 'rally-retention') {
    const retained = number(evidence.gainRetainedPct);
    return retained !== null && retained >= 80
      ? `${subject} held on to over ${formatPercent(retained, { absolute: true, digits: 0 })} of its earlier gains.`
      : `${subject} kept most of an earlier rally.`;
  }
  if (ruleId === 'rally-reversal-story') return `${subject} gave back most of an earlier rally.`;
  if (ruleId === 'solana-token-volume') return `The most traded monitored Solana tokens over ${periodPhrase(card)}.`;
  if (ruleId === 'solana-pool-volume-leaderboard') {
    const leader = evidence.entries?.[0];
    return leader ? `${entryName(leader)} led monitored Solana pool activity over ${periodPhrase(card)} with ${formatUsd(leader.completedCandleVolumeUsd)} in completed candle volume.` : `The most active monitored Solana pools over ${periodPhrase(card)}.`;
  }
  if (ruleId === 'solana-pool-activity-change') return poolActivityHeadline(evidence);
  if (ruleId === 'global-significant-rally' || ruleId === 'global-significant-selloff') return `Global crypto market cap ${primaryDirection(card) === 'down' ? 'fell' : 'climbed'} ${formatPercent(value, { absolute: true })}.`;
  if (ruleId === 'global-volume-anomaly') return `Global trading volume jumped to ${formatMultiple(value)} its recent level.`;
  if (ruleId === 'broad-rally-participation' || ruleId === 'broad-selloff-participation') return `${formatNumber(primaryDirection(card) === 'up' ? evidence.rising : evidence.falling, 0)} of ${formatNumber(evidence.coveredAssets, 0)} tracked cryptocurrencies ${primaryDirection(card) === 'up' ? 'rose' : 'fell'}.`;
  if (ruleId === 'market-volatility') return 'Crypto prices moved in a much wider range.';
  if (ruleId === 'major-period-extreme') return `${subject} hit a new period ${primaryDirection(card) === 'low' ? 'low' : 'high'}.`;
  if (ruleId === 'recovery-from-period-low') return `${subject} bounced ${formatPercent(value, { absolute: true })} from its period low.`;
  if (ruleId === 'collapse-from-period-high') return `${subject} gave back ${formatPercent(value, { absolute: true })} from its period high.`;
  if (ruleId === 'reported-volume-2x' || ruleId === 'reported-volume-4x') return `${subject}'s trading volume jumped to ${formatMultiple(value)} its recent level.`;
  if (ruleId === 'rising-volume-rising-price') return `${subject} rose as trading volume jumped.`;
  if (ruleId === 'rising-volume-falling-price') return `${subject} fell as trading volume surged.`;
  if (ruleId === 'high-volume-flat-price') return `${subject} traded heavily without a big price move.`;
  if (ruleId === 'price-move-low-volume') return `${subject} ${number(evidence.priceChangePct) < 0 ? 'fell' : 'rose'} as trading activity cooled.`;
  if (ruleId === 'solana-pool-volume-increase' || ruleId === 'solana-pool-volume-decline') {
    const change = percentFromVolume(evidence.aggregateVolume, evidence.baselineVolume);
    return change === null
      ? `Trading volume ${primaryDirection(card) === 'down' ? 'fell' : 'rose'} across the monitored Solana pools.`
      : `${formatNumber(evidence.poolCount, 0)} monitored Solana pools saw volume ${change < 0 ? 'fall' : 'rise'} ${formatPercent(change, { absolute: true })}.`;
  }
  if (ruleId === 'solana-pool-exceptional-activity') return `A monitored Solana pool saw trading volume jump to ${formatMultiple(value)} its recent level.`;
  if (ruleId === 'solana-ecosystem-outperformance') return `Selected Solana ecosystem assets outpaced the global market.`;
  if (ruleId === 'market-cap-growth') return `${subject}'s market cap grew ${formatPercent(value, { absolute: true })}.`;
  if (ruleId === 'token-rallies-against-market') return `${subject} rose while the global market fell.`;
  if (ruleId === 'token-declines-against-market') return `${subject} fell while the global market rose.`;
  if (ruleId === 'sustained-price-rally') return `${subject} gained ${formatPercent(value, { absolute: true })} across the observed intervals.`;
  if (ruleId === 'ethereum-outperforms-btc') return `Ethereum outperformed Bitcoin by ${formatPercent(value, { absolute: true })}.`;
  if (ruleId === 'solana-outperforms-btc-eth') return `Solana outperformed Bitcoin and Ethereum.`;
  if (ruleId === 'bitcoin-move' || ruleId === 'ethereum-move' || ruleId === 'solana-move' || ruleId === 'exceptional-price-gain' || ruleId === 'exceptional-price-decline') return `${subject} ${directionVerb(primaryDirection(card))} ${formatPercent(value, { absolute: true })}.`;
  return `${subject} ${directionVerb(primaryDirection(card))} ${formatPercent(value, { absolute: true })}.`;
}

function relatedAssetsDescription(evidence) {
  return evidence.relatedAssets.map((asset) => `${asset.name} ${formatPercent(asset.changePct, { signed: true })}`).join('; ');
}

export function consumerDescription(card) {
  const ruleId = card.ruleId;
  const evidence = evidenceFor(card);
  const subject = subjectName(card);
  const value = primaryValue(card);
  if (Array.isArray(evidence.relatedAssets) && evidence.relatedAssets.length > 1) return `${relatedAssetsDescription(evidence)} over the same observation interval.`;
  if (ruleId === 'period-overview') return `${formatNumber(evidence.rising, 0)} of ${formatNumber(evidence.coveredAssets, 0)} monitored assets gained; Bitcoin ${formatPercent(evidence.bitcoinReturnPct, { signed: true })}, Ethereum ${formatPercent(evidence.ethereumReturnPct, { signed: true })}, and Solana ${formatPercent(evidence.solanaReturnPct, { signed: true })}.`;
  if (ruleId === 'period-performance-gainers') return leaderboardDescription(evidence, (entry) => `+${formatPercent(entry.changePct, { absolute: true })}`, 'matching-period return');
  if (ruleId === 'period-performance-losers') return leaderboardDescription(evidence, (entry) => `−${formatPercent(entry.changePct, { absolute: true })}`, 'matching-period return');
  if (ruleId === 'volume-leaderboard' || ruleId === 'solana-token-volume') return leaderboardDescription(evidence, (entry) => `${formatUsd(entry.averageReportedVolumeUsd)} average reported volume`, 'average reported volume, not cumulative turnover');
  if (ruleId === 'volume-shift') return leaderboardDescription(evidence, (entry) => `${formatPercent(entry.changePct, { signed: true })} versus the preceding period`, 'change in average reported volume');
  if (ruleId === 'volume-dominance') return leaderboardDescription(evidence, (entry) => `top-three volume leader in ${formatNumber(entry.topThreeObservations, 0)} of ${formatNumber(entry.observations, 0)} observations`, 'reported volume rank');
  if (ruleId === 'volume-to-market-cap') return leaderboardDescription(evidence, (entry) => `${formatMultiple(entry.volumeToMarketCap)} volume-to-market-cap`, 'reported volume divided by market cap');
  if (ruleId === 'volume-record') return `Reported volume reached ${formatUsd(evidence.reportedVolume)}, ${formatPercent(evidence.changePct, { absolute: true })} above the previous observed maximum.`;
  if (ruleId === 'market-cap-rank-shift') return leaderboardDescription(evidence, (entry) => `${ordinal(entry.startRank)} to ${ordinal(entry.endRank)} (${entry.change > 0 ? 'up' : 'down'} ${formatNumber(Math.abs(entry.change), 0)} ${Math.abs(entry.change) === 1 ? 'place' : 'places'})`, 'market-cap rank within the monitored universe');
  if (ruleId === 'btc-relative-performance') return `${subject} changed ${formatPercent(evidence.assetReturnPct, { signed: true })}; Bitcoin changed ${formatPercent(evidence.bitcoinReturnPct, { signed: true })}.`;
  if (ruleId === 'market-relative-performance' || ruleId === 'lesser-known-outperformance') return `${subject} changed ${formatPercent(evidence.assetReturnPct, { signed: true })}; global market capitalization changed ${formatPercent(evidence.marketReturnPct, { signed: true })}.`;
  if (ruleId === 'rank-resilience') return `${subject} changed ${formatPercent(evidence.priceChangePct, { signed: true })} and ended ${ordinal(evidence.endRank)} among monitored market caps.`;
  if (ruleId === 'winning-streak' || ruleId === 'losing-streak') return `Price moved from ${formatUsd(evidence.startPrice)} to ${formatUsd(evidence.endPrice)} across ${formatNumber(evidence.consecutiveIntervals, 0)} consecutive ${evidence.intervalLabel || 'observed'} intervals.`;
  if (ruleId === 'recovery-from-low-story') return `Price moved from ${formatUsd(evidence.lowPrice)} to ${formatUsd(evidence.endPrice)} after falling ${formatPercent(evidence.declineFromStartPct, { absolute: true })} from the period start.`;
  if (ruleId === 'decline-from-high-story') return `Price moved from ${formatUsd(evidence.highPrice)} to ${formatUsd(evidence.endPrice)} after rallying ${formatPercent(evidence.rallyFromStartPct, { absolute: true })} from the period start.`;
  if (ruleId === 'period-high-story') return `The latest observed price was ${formatUsd(evidence.periodHighPrice)} versus ${formatUsd(evidence.startPrice)} at the period start.`;
  if (ruleId === 'period-low-story') return `The latest observed price was ${formatUsd(evidence.periodLowPrice)} versus ${formatUsd(evidence.startPrice)} at the period start.`;
  if (ruleId === 'range-without-change') return `The period ranged from ${formatUsd(evidence.periodLow)} to ${formatUsd(evidence.periodHigh)} while the start-to-end change was ${formatPercent(value, { signed: true })}.`;
  if (ruleId === 'rally-retention') return `Price rose ${formatPercent(evidence.rallyPct, { absolute: true })} to ${formatUsd(evidence.peakPrice)} and ended at ${formatUsd(evidence.endPrice)}; ${formatPercent(evidence.gainRetainedPct, { absolute: true })} of that gain remained.`;
  if (ruleId === 'rally-reversal-story') return `Price rose ${formatPercent(evidence.rallyPct, { absolute: true })} from ${formatUsd(evidence.startPrice)} to ${formatUsd(evidence.peakPrice)} before ending at ${formatUsd(evidence.endPrice)}.`;
  if (ruleId === 'solana-pool-volume-leaderboard') return leaderboardDescription(evidence, (entry) => `${formatUsd(entry.completedCandleVolumeUsd)} completed candle volume`, 'completed pool candles, each counted once');
  if (ruleId === 'solana-pool-activity-change') return leaderboardDescription(evidence, (entry) => `${formatPercent(entry.changePct, { signed: true })} versus the preceding period`, 'completed pool candle volume, with each candle counted once');
  if (ruleId === 'broad-rally-participation' || ruleId === 'broad-selloff-participation') return `${formatNumber(evidence.rising, 0)} tracked assets moved higher and ${formatNumber(evidence.falling, 0)} moved lower.`;
  if (ruleId === 'market-volatility') return `The spread between tracked returns was ${formatNumber(evidence.currentSpread, 2)} percentage points, versus ${formatNumber(evidence.baselineSpread, 2)} previously.`;
  if (ruleId === 'global-significant-rally' || ruleId === 'global-significant-selloff' || ruleId === 'market-cap-growth') return `Market cap moved from ${formatUsd(evidence.previousMarketCap)} to ${formatUsd(evidence.currentMarketCap)} during this interval.`;
  if (ruleId === 'global-volume-anomaly' || ruleId === 'reported-volume-2x' || ruleId === 'reported-volume-4x') return `Reported volume was ${formatUsd(evidence.reportedVolume ?? evidence.currentVolume)} versus ${formatUsd(evidence.baselineVolume)} recently.`;
  if (ruleId === 'price-move-low-volume') {
    const change = percentFromVolume(evidence.reportedVolume, evidence.baselineVolume);
    return `Reported volume was ${formatUsd(evidence.reportedVolume)} versus ${formatUsd(evidence.baselineVolume)} recently — ${formatPercent(change, { absolute: true })} lower.`;
  }
  if (ruleId === 'token-rallies-against-market' || ruleId === 'token-declines-against-market') return `${subject} changed ${formatPercent(evidence.coinReturnPct, { signed: true })} while global market cap changed ${formatPercent(evidence.marketReturnPct, { signed: true })}.`;
  if (ruleId === 'major-period-extreme') return `The new ${primaryDirection(card) === 'low' ? 'low' : 'high'} followed a move of ${formatPercent(value, { absolute: true })} from the preceding range.`;
  if (ruleId === 'recovery-from-period-low') return `Price rose ${formatPercent(evidence.priceIncreaseFromLowPct, { signed: true })} from the low and is ${formatPercent(evidence.returnFromAnchorPct, { signed: true })} versus the earlier anchor.`;
  if (ruleId === 'collapse-from-period-high') return `Price fell ${formatPercent(evidence.priceDeclineFromPeakPct, { signed: true })} from the high and is ${formatPercent(evidence.returnFromAnchorPct, { signed: true })} versus the earlier anchor.`;
  if (ruleId === 'solana-pool-volume-increase' || ruleId === 'solana-pool-volume-decline') return `The monitored sample covered ${formatNumber(evidence.poolCount, 0)} pools: ${formatUsd(evidence.aggregateVolume)} observed volume versus ${formatUsd(evidence.baselineVolume)} in the preceding comparison.`;
  if (ruleId === 'solana-pool-exceptional-activity') return `The pool's observed candle volume was ${formatMultiple(value)} its recent baseline.`;
  if (ruleId === 'solana-ecosystem-outperformance') return `${formatNumber(evidence.qualifyingAssets, 0)} of ${formatNumber(evidence.coveredAssets, 0)} selected ecosystem assets outperformed the global market.`;
  if (ruleId === 'rising-volume-rising-price' || ruleId === 'rising-volume-falling-price' || ruleId === 'high-volume-flat-price') return `Price changed ${formatPercent(evidence.priceChangePct, { signed: true })}; reported volume was ${formatUsd(evidence.reportedVolume)} versus ${formatUsd(evidence.baselineVolume)} recently.`;
  if (ruleId === 'sustained-price-rally') return `${formatNumber((evidence.intervalChangesPct || []).length, 0)} consecutive observations combined into the move.`;
  if (ruleId === 'major-recovery' || ruleId === 'global-recovery') {
    const anchor = evidence.anchorPrice ?? evidence.anchorMarketCap;
    const pivot = evidence.pivotPrice ?? evidence.pivotMarketCap;
    const current = evidence.currentPrice ?? evidence.currentMarketCap;
    const noun = evidence.anchorMarketCap !== undefined ? 'Market cap' : 'Price';
    return `${noun} fell from ${formatUsd(anchor)} to ${formatUsd(pivot)} before recovering to ${formatUsd(current)}; ${formatPercent(evidence.recoveryFractionPct, { absolute: true })} of the earlier loss was recovered.`;
  }
  if (ruleId === 'major-surrenders-gains' || ruleId === 'global-reversal') {
    const anchor = evidence.anchorPrice ?? evidence.anchorMarketCap;
    const pivot = evidence.pivotPrice ?? evidence.pivotMarketCap;
    const current = evidence.currentPrice ?? evidence.currentMarketCap;
    const noun = evidence.anchorMarketCap !== undefined ? 'Market cap' : 'Price';
    return `${noun} rose from ${formatUsd(anchor)} to ${formatUsd(pivot)} before falling to ${formatUsd(current)}; ${formatPercent(evidence.surrenderFractionPct, { absolute: true })} of the earlier gain was surrendered.`;
  }
  if (number(evidence.previousPrice) !== null && number(evidence.currentPrice) !== null) return `Price moved from ${formatUsd(evidence.previousPrice)} to ${formatUsd(evidence.currentPrice)} during the interval.`;
  return card.description || card.explanation || null;
}

export function solanaPoolActivityDigestDescription(replay, card) {
  if (card?.ruleId !== 'solana-pool-activity-change') return null;
  const summary = replay?.summary?.solana;
  const evidence = evidenceFor(card);
  const current = Number(summary?.aggregateNonOverlappingCandleVolumeUsd);
  const previous = Number(summary?.precedingAggregateNonOverlappingCandleVolumeUsd);
  const change = Number(summary?.aggregateVolumeChangePct);
  const pools = Number(summary?.coveredPoolCount ?? summary?.selectedPoolCount);
  const observed = Number(summary?.observedCandles);
  const expected = Number(summary?.expectedCandles);
  const exceptional = Array.isArray(evidence.entries)
    ? [...evidence.entries].sort((a, b) => Number(b.changePct) - Number(a.changePct))[0]
    : null;
  if (![current, previous, change, pools].every(Number.isFinite) || !exceptional) return null;
  const range = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  };
  const currentRange = summary.currentPeriod ? `${range(summary.currentPeriod.start)}–${range(summary.currentPeriod.end)}` : null;
  const previousRange = summary.precedingPeriod ? `${range(summary.precedingPeriod.start)}–${range(summary.precedingPeriod.end)}` : null;
  const coverage = Number.isFinite(observed) && Number.isFinite(expected) ? ` with ${observed} of ${expected} expected candles` : '';
  const periodContext = currentRange && previousRange ? ` (${currentRange} versus ${previousRange})` : '';
  return `Monitored Solana pool volume ${change < 0 ? 'fell' : 'rose'} ${formatPercent(Math.abs(change), { absolute: true, digits: 1 })}, from ${formatUsd(previous)} to ${formatUsd(current)}, across ${formatNumber(pools, 0)} selected pools${coverage}${periodContext}. ${entryName(exceptional)} ${Number(exceptional.changePct) < 0 ? 'fell' : 'rose'} ${formatPercent(Math.abs(Number(exceptional.changePct)), { absolute: true, digits: 0 })}, from ${formatUsd(exceptional.precedingVolumeUsd)} to ${formatUsd(exceptional.currentVolumeUsd)}. This is selected pool activity, not network-wide Solana volume.`;
}

export function editorialContextForCard(card) {
  // Editorial context remains available to distribution callers as an optional
  // field, but card layouts do not reserve space for a second interpretation of
  // the same fact. Useful context belongs in the story evidence itself.
  return null;
}
