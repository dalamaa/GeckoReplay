import { formatCardContent, publicReplayUrl } from './content-formatting.mjs';

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function wrap(text, maxCharacters) {
  const words = String(text || '').split(/\s+/u).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line && `${line} ${word}`.length > maxCharacters) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

function textLines(lines, { x, y, size, lineHeight, weight = 500, fill = '#1e2722', family = 'Manrope, Arial, sans-serif' }) {
  return `<text x="${x}" y="${y}" fill="${fill}" font-family="${family}" font-size="${size}" font-weight="${weight}">${lines.map((line, index) => `<tspan x="${x}" dy="${index ? lineHeight : 0}">${escapeXml(line)}</tspan>`).join('')}</text>`;
}

function metricText(card) {
  const value = Number(card.primaryMetric?.value);
  if (!Number.isFinite(value)) return 'No single headline metric';
  const unit = card.primaryMetric?.unit;
  if (unit === 'percent' || unit === 'percentage-points') return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}${unit === 'percent' ? '%' : ' pp'}`;
  if (unit === 'multiple') return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}×`;
  if (unit === 'usd') {
    const absolute = Math.abs(value);
    const suffix = absolute >= 1e9 ? 'B' : absolute >= 1e6 ? 'M' : absolute >= 1e3 ? 'K' : '';
    const divisor = suffix === 'B' ? 1e9 : suffix === 'M' ? 1e6 : suffix === 'K' ? 1e3 : 1;
    return `$${(value / divisor).toLocaleString('en-US', { maximumFractionDigits: suffix ? 2 : 0 })}${suffix}`;
  }
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function entryValue(entry) {
  if (Number.isFinite(Number(entry.changePct))) return `${Number(entry.changePct) >= 0 ? '+' : ''}${Number(entry.changePct).toFixed(2)}%`;
  if (Number.isFinite(Number(entry.averageReportedVolumeUsd))) return `$${(Number(entry.averageReportedVolumeUsd) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })}M`;
  if (Number.isFinite(Number(entry.completedCandleVolumeUsd))) return `$${(Number(entry.completedCandleVolumeUsd) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}M`;
  if (Number.isFinite(Number(entry.volumeToMarketCap))) return `${Number(entry.volumeToMarketCap).toFixed(2)}×`;
  return '';
}

function entryLabel(entry) {
  const name = entry.name || entry.id || entry.address || 'Asset';
  return entry.address && entry.name ? `${name} · ${entry.address.slice(0, 6)}…${entry.address.slice(-4)}` : name;
}

function chartMarkup(card, x, y, width) {
  const entries = Array.isArray(card.supportingStatistics?.entries) ? card.supportingStatistics.entries.slice(0, 5) : [];
  if (!entries.length) return '';
  const values = entries.map((entry) => Number(entry.changePct ?? entry.averageReportedVolumeUsd ?? entry.completedCandleVolumeUsd ?? entry.volumeToMarketCap ?? 0));
  const max = Math.max(...values.map((value) => Math.abs(value)), 1);
  return entries.map((entry, index) => {
    const value = values[index];
    const barWidth = Math.max(12, Math.abs(value) / max * (width - 280));
    const rowY = y + index * 58;
    const color = value < 0 ? '#c75b54' : '#47896b';
    return `<text x="${x}" y="${rowY + 18}" fill="#1e2722" font-family="Manrope, Arial, sans-serif" font-size="22" font-weight="700">${escapeXml(entryLabel(entry))}</text><rect x="${x + 250}" y="${rowY}" width="${width - 280}" height="24" rx="12" fill="#ebe6da"/><rect x="${x + 250}" y="${rowY}" width="${barWidth}" height="24" rx="12" fill="${color}"/><text x="${x + width - 10}" y="${rowY + 18}" text-anchor="end" fill="#6c756d" font-family="DM Mono, monospace" font-size="20">${escapeXml(entryValue(entry))}</text>`;
  }).join('');
}

export function createShareImageSvg(replay, card, { baseUrl, format = 'portrait' } = {}) {
  const content = formatCardContent(replay, card, { baseUrl });
  const landscape = format === 'landscape';
  const width = landscape ? 1600 : 1080;
  const height = landscape ? 900 : 1350;
  const padding = landscape ? 86 : 72;
  const headlineLines = wrap(content.headline, landscape ? 46 : 31).slice(0, 4);
  const descriptionLines = wrap(content.whatHappened, landscape ? 74 : 46).slice(0, 5);
  const headlineX = padding;
  const headlineY = landscape ? 178 : 244;
  const chartX = landscape ? width * .52 : padding;
  const chartY = landscape ? 252 : 790;
  const chartWidth = landscape ? width * .4 : width - padding * 2;
  const attribution = content.category === 'solana-ecosystem' ? 'Data: CoinGecko · Solana monitored pool sample' : 'Data: CoinGecko';
  const period = `${new Date(replay.window.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} – ${new Date(replay.window.end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`;
  const cardUrl = publicReplayUrl(replay, baseUrl, card.cardId);
  const metricColor = Number(card.primaryMetric?.value) < 0 ? '#c75b54' : '#2d654d';
  const descriptionX = landscape ? padding : headlineX;
  const descriptionY = headlineY + headlineLines.length * 66 + 72;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
  <title id="title">${escapeXml(content.headline)}</title>
  <desc id="desc">${escapeXml(content.whatHappened)}</desc>
  <rect width="${width}" height="${height}" fill="#f5f2e9"/>
  <rect x="${padding}" y="${padding}" width="44" height="44" rx="13" fill="#47896b" transform="rotate(-7 ${padding + 22} ${padding + 22})"/>
  <text x="${padding + 22}" y="${padding + 31}" text-anchor="middle" fill="#ffffff" font-family="Manrope, Arial, sans-serif" font-size="25" font-weight="800">G</text>
  <text x="${padding + 64}" y="${padding + 30}" fill="#1e2722" font-family="Manrope, Arial, sans-serif" font-size="25" font-weight="800">GeckoReplay</text>
  <text x="${width - padding}" y="${padding + 29}" text-anchor="end" fill="#6c756d" font-family="DM Mono, monospace" font-size="16">${escapeXml(period)}</text>
  <line x1="${padding}" y1="${padding + 70}" x2="${width - padding}" y2="${padding + 70}" stroke="#d9d8cc"/>
  ${textLines(headlineLines, { x: headlineX, y: headlineY, size: landscape ? 54 : 58, lineHeight: 66, weight: 800 })}
  <text x="${headlineX}" y="${descriptionY + 2}" fill="${metricColor}" font-family="DM Mono, monospace" font-size="48" font-weight="500">${escapeXml(metricText(card))}</text>
  ${textLines(descriptionLines, { x: descriptionX, y: descriptionY + 62, size: 24, lineHeight: 35, weight: 500, fill: '#4f5a52' })}
  ${chartMarkup(card, chartX, chartY, chartWidth)}
  <line x1="${padding}" y1="${height - 110}" x2="${width - padding}" y2="${height - 110}" stroke="#d9d8cc"/>
  <text x="${padding}" y="${height - 67}" fill="#6c756d" font-family="Manrope, Arial, sans-serif" font-size="17">${escapeXml(attribution)}</text>
  <text x="${width - padding}" y="${height - 67}" text-anchor="end" fill="#2d654d" font-family="Manrope, Arial, sans-serif" font-size="17">${escapeXml(new URL(cardUrl).origin)}</text>
</svg>`;
}
