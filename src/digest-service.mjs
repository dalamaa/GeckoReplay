import fs from 'node:fs/promises';
import path from 'node:path';
import { formatEmailDigest } from './content-formatting.mjs';
import { DeliveryLog } from './delivery-log.mjs';
import { hashToken } from './subscription-store.mjs';

function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}

function digestSubject(digest) {
  return `${digest.periodLabel}: ${digest.highlights.length} developments worth knowing`;
}

export function buildDigestEmail(replay, { baseUrl, unsubscribeUrl }) {
  const digest = formatEmailDigest(replay, { baseUrl, limit: 5 });
  const highlights = digest.highlights.map((item) => `<li><a href="${escapeHtml(item.link)}"><strong>${escapeHtml(item.headline)}</strong></a><p>${escapeHtml(item.whatHappened)}</p></li>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f5f2e9;color:#1e2722;font-family:Arial,sans-serif"><main style="max-width:640px;margin:0 auto;padding:32px 20px"><p style="color:#2d654d;font-weight:700">GeckoReplay</p><h1 style="font-size:30px;line-height:1.1">${escapeHtml(digest.headline)}</h1><p style="font-size:16px;line-height:1.5">${escapeHtml(digest.summary)}</p><ol style="padding-left:20px">${highlights}</ol><p style="margin-top:28px"><a href="${escapeHtml(digest.replayLink)}" style="display:inline-block;padding:12px 16px;background:#47896b;color:#fff;text-decoration:none;border-radius:8px">Open the replay</a></p><hr style="border:0;border-top:1px solid #d9d8cc;margin:30px 0"><p style="color:#6c756d;font-size:12px;line-height:1.5">Historical market data by CoinGecko. Selected Solana pool activity is a monitored sample, not network-wide volume.</p><p style="font-size:12px"><a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe</a></p></main></body></html>`;
  const text = `${digest.headline}\n\n${digest.summary}\n\n${digest.highlights.map((item) => `${item.headline}\n${item.whatHappened}\n${item.link}`).join('\n\n')}\n\nReplay: ${digest.replayLink}\n\nHistorical market data by CoinGecko. Selected Solana pool activity is a monitored sample, not network-wide volume.\nUnsubscribe: ${unsubscribeUrl}`;
  return { subject: digestSubject(digest), html, text, digest };
}

export function buildConfirmationEmail({ confirmationUrl, unsubscribeUrl }) {
  const subject = 'Confirm your GeckoReplay digest';
  const html = `<!doctype html><html><body style="margin:0;background:#f5f2e9;color:#1e2722;font-family:Arial,sans-serif"><main style="max-width:600px;margin:0 auto;padding:32px 20px"><p style="color:#2d654d;font-weight:700">GeckoReplay</p><h1>One click to confirm your digest.</h1><p>Confirm your subscription to receive concise crypto developments grounded in validated market observations.</p><p><a href="${confirmationUrl}" style="display:inline-block;padding:12px 16px;background:#47896b;color:#fff;text-decoration:none;border-radius:8px">Confirm subscription</a></p><p style="color:#6c756d;font-size:12px">You can unsubscribe at any time: <a href="${unsubscribeUrl}">unsubscribe</a>.</p></main></body></html>`;
  const text = `Confirm your GeckoReplay digest\n\nConfirm subscription: ${confirmationUrl}\n\nUnsubscribe: ${unsubscribeUrl}`;
  return { subject, html, text };
}

export async function writeDigestPreview(email, { directory = path.resolve(process.cwd(), 'data/digest-previews') } = {}) {
  await fs.mkdir(directory, { recursive: true });
  const safeName = email.subject.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 80);
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-');
  const htmlPath = path.join(directory, `${stamp}-${safeName}.html`);
  const textPath = path.join(directory, `${stamp}-${safeName}.txt`);
  await fs.writeFile(htmlPath, `${email.html}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.writeFile(textPath, `${email.text}\n`, { encoding: 'utf8', mode: 0o600 });
  return { htmlPath, textPath };
}

export class DigestService {
  constructor({ replayStore, subscriptionStore, emailProvider = null, config, deliveryLog = new DeliveryLog() }) {
    this.replayStore = replayStore;
    this.subscriptionStore = subscriptionStore;
    this.emailProvider = emailProvider;
    this.config = config;
    this.deliveryLog = deliveryLog;
  }

  baseUrl(requestBaseUrl = '') {
    return String(this.config.publicBaseUrl || requestBaseUrl || `http://localhost:${this.config.port}`).replace(/\/+$/u, '');
  }

  async build(period, { requestBaseUrl = '', unsubscribeToken = 'preview-token' } = {}) {
    const replay = await this.replayStore.latestForPeriod(period);
    if (!replay) throw new Error(`No validated ${period} replay snapshot is available.`);
    const baseUrl = this.baseUrl(requestBaseUrl);
    return { replay, email: buildDigestEmail(replay, { baseUrl, unsubscribeUrl: `${baseUrl}/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}` }) };
  }

  async deliver(period, { requestBaseUrl = '', testRecipient = null, preview = false, writePreview = true } = {}) {
    const replay = await this.replayStore.latestForPeriod(period);
    if (!replay) throw new Error(`No validated ${period} replay snapshot is available.`);
    const baseUrl = this.baseUrl(requestBaseUrl);
    const recipients = testRecipient ? [{ id: 'test-recipient', email: testRecipient, unsubscribeToken: 'test-preview-token' }] : await this.subscriptionStore.confirmed(period === '24h' ? 'daily' : 'weekly');
    const results = [];
    if (!recipients.length && (preview || !this.emailProvider)) {
      if (!writePreview) return { period, replayId: replay.replayId, mode: 'preview', results: [{ id: 'no-recipient', status: 'preview_only' }] };
      const email = buildDigestEmail(replay, { baseUrl, unsubscribeUrl: `${baseUrl}/unsubscribe?token=preview-token` });
      const previewFiles = await writeDigestPreview(email);
      return { period, replayId: replay.replayId, mode: 'preview', results: [{ id: 'local-preview', status: 'preview_only', previewFiles }] };
    }
    for (const recipient of recipients) {
      const unsubscribeUrl = `${baseUrl}/unsubscribe?token=${encodeURIComponent(recipient.unsubscribeToken || 'missing')}`;
      const email = buildDigestEmail(replay, { baseUrl, unsubscribeUrl });
      const key = `digest:${period}:${replay.replayId}:${recipient.id}`;
      if (!testRecipient && await this.deliveryLog.has(key)) {
        results.push({ id: recipient.id, status: 'duplicate_skipped' });
        continue;
      }
      if (preview || !this.emailProvider) {
        if (!writePreview) {
          results.push({ id: recipient.id, status: 'preview_only' });
          continue;
        }
        const previewFiles = await writeDigestPreview(email);
        results.push({ id: recipient.id, status: 'preview_only', previewFiles });
        continue;
      }
      try {
        const delivery = await this.emailProvider.send({ to: recipient.email, subject: email.subject, html: email.html, text: email.text });
        await this.deliveryLog.record({ key, kind: 'email', status: 'sent', subscriberId: recipient.id, recipientHash: recipient.email ? hashToken(recipient.email) : 'test', period, replayId: replay.replayId, providerMessageId: delivery.messageId });
        results.push({ id: recipient.id, status: 'sent', providerMessageId: delivery.messageId });
      } catch (error) {
        await this.deliveryLog.record({ key, kind: 'email', status: 'failed', subscriberId: recipient.id, period, replayId: replay.replayId, error: error.message });
        results.push({ id: recipient.id, status: 'failed' });
      }
    }
    return { period, replayId: replay.replayId, mode: this.emailProvider && !preview ? 'live' : 'preview', results };
  }
}
