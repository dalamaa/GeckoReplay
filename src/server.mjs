import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, loadEnvFile } from './config.mjs';
import { CoinGeckoApiError, CoinGeckoClient } from './coingecko-client.mjs';
import { ReplayService } from './replay-service.mjs';
import { ReplayStore } from './replay-store.mjs';
import { getPeriod } from './periods.mjs';
import { formatCardContent, formatEmailDigest, formatReplayShareText, formatSocialPost } from './content-formatting.mjs';
import { createShareImageSvg } from './share-image.mjs';
import { createXPostPreview, createXReplayPreview } from './x-distribution.mjs';
import { SubscriptionStore } from './subscription-store.mjs';
import { emailProviderFor } from './email-provider.mjs';
import { buildConfirmationEmail, DigestService } from './digest-service.mjs';
import { DeliveryLog } from './delivery-log.mjs';
import { ProductionStorage } from './production-storage.mjs';

loadEnvFile();
const config = getConfig();
const rootDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.resolve(rootDirectory, '../public');
const indexTemplatePath = path.join(publicDirectory, 'index.html');
const client = new CoinGeckoClient(config);
const productionStorage = config.postgresUrl ? new ProductionStorage(config.postgresUrl) : null;
const localReplayDirectory = path.resolve(process.cwd(), 'data/replays');
const productionSeedDirectory = path.resolve(process.cwd(), 'data/seed-replays');
const replayDirectory = productionStorage ? path.join('/tmp', 'gecko-replay-replays') : localReplayDirectory;
const seedDirectory = productionStorage ? productionSeedDirectory : localReplayDirectory;
const replayStore = new ReplayStore(replayDirectory, { storage: productionStorage, seedDirectory });
const replayService = new ReplayService({ client, config, store: replayStore });
const subscriptionStore = new SubscriptionStore(undefined, { storage: productionStorage });
const emailProvider = emailProviderFor(config);
const deliveryLog = new DeliveryLog(undefined, { storage: productionStorage });
const digestService = new DigestService({ replayStore, subscriptionStore, emailProvider, config, deliveryLog });
const requestBuckets = new Map();

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(body);
}

function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}

function requestBaseUrl(request) {
  const forwardedProtocol = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const protocol = forwardedProtocol || (process.env.VERCEL ? 'https' : 'http');
  return String(config.publicBaseUrl || `${protocol}://${request.headers.host || `localhost:${config.port}`}`).replace(/\/+$/u, '');
}

async function sendIndex(response, { statusCode = 200, title = 'GeckoReplay — What you missed in crypto', description = 'Swipe through the biggest crypto market developments in chronological order.', url = '', image = '' } = {}) {
  let body = await fs.readFile(indexTemplatePath, 'utf8');
  const meta = `\n    <meta property="og:title" content="${escapeHtml(title)}">\n    <meta property="og:description" content="${escapeHtml(description)}">\n    <meta property="og:type" content="article">\n    ${url ? `<meta property="og:url" content="${escapeHtml(url)}">` : ''}\n    ${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ''}\n    <meta name="twitter:card" content="summary_large_image">\n    <meta name="twitter:title" content="${escapeHtml(title)}">\n    <meta name="twitter:description" content="${escapeHtml(description)}">\n    ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : ''}`;
  body = body.replace(/<title>[^<]*<\/title>/u, `<title>${escapeHtml(title)}</title>${meta}`);
  response.writeHead(statusCode, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
}

function sendHtml(response, statusCode, title, message) {
  response.writeHead(statusCode, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · GeckoReplay</title><body style="margin:0;background:#f5f2e9;color:#1e2722;font:16px/1.5 system-ui,sans-serif"><main style="max-width:560px;margin:16vh auto;padding:24px"><p style="color:#2d654d;font-weight:800">GeckoReplay</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/">Back to GeckoReplay</a></p></main></body></html>`);
}

async function readJsonBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

function rateLimited(request, bucket = 'general', limit = 20, windowMs = 60_000) {
  const address = request.socket.remoteAddress || 'unknown';
  const key = `${bucket}:${address}`;
  const now = Date.now();
  const current = requestBuckets.get(key) || { start: now, count: 0 };
  if (now - current.start >= windowMs) { current.start = now; current.count = 0; }
  current.count += 1;
  requestBuckets.set(key, current);
  return current.count > limit;
}

function cronAuthorized(request) {
  if (!config.cronSecret) return false;
  return request.headers.authorization === `Bearer ${config.cronSecret}`;
}

async function metadataForPath(request) {
  const origin = requestBaseUrl(request);
  const pathname = new URL(request.url || '/', origin).pathname;
  const cardMatch = pathname.match(/^\/r\/([^/]+)\/card\/([^/]+)$/u);
  const replayMatch = pathname.match(/^\/r\/([^/]+)$/u);
  if (cardMatch) {
    const replay = await replayService.getById(decodeURIComponent(cardMatch[1]));
    const card = replay?.cards.find((item) => item.cardId === decodeURIComponent(cardMatch[2]));
    if (!replay || !card) return { statusCode: 404, title: 'Replay unavailable · GeckoReplay', description: 'This replay snapshot is not available.' };
    const content = formatCardContent(replay, card, { baseUrl: origin });
    return { title: `${content.headline} · GeckoReplay`, description: content.whatHappened, url: `${origin}${pathname}`, image: `${origin}/api/replay/${encodeURIComponent(replay.replayId)}/card/${encodeURIComponent(card.cardId)}/image?format=landscape` };
  }
  if (replayMatch) {
    const replay = await replayService.getById(decodeURIComponent(replayMatch[1]));
    if (!replay) return { statusCode: 404, title: 'Replay unavailable · GeckoReplay', description: 'This replay snapshot is not available.' };
    const digest = formatEmailDigest(replay, { baseUrl: origin, limit: 3 });
    const overview = replay.cards.find((card) => card.ruleId === 'period-overview') || replay.cards[0];
    return { title: `${digest.headline} · GeckoReplay`, description: digest.summary, url: `${origin}${pathname}`, image: overview ? `${origin}/api/replay/${encodeURIComponent(replay.replayId)}/card/${encodeURIComponent(overview.cardId)}/image?format=landscape` : '' };
  }
  return { url: `${origin}${pathname}` };
}

async function sendStatic(response, fileName, contentType) {
  const body = await fs.readFile(path.join(publicDirectory, fileName));
  response.writeHead(200, { 'content-type': contentType });
  response.end(body);
}

function healthPayload() {
  return {
    service: 'GeckoReplay',
    phase: 4,
    status: 'ok',
    port: config.port,
    replayPeriods: ['24h', '3d', '7d', '30d'],
    coingecko: {
      plan: config.plan,
      baseUrl: config.baseUrl,
      apiKeyConfigured: config.apiKeyConfigured,
    },
    distribution: {
      emailMode: emailProvider ? 'live' : 'preview',
      xPublishingEnabled: Boolean(config.xPublishEnabled && config.xApiAccessToken),
    },
    storage: productionStorage ? 'postgres' : 'local-filesystem',
    storageDurable: Boolean(productionStorage),
  };
}

function apiFailure(error) {
  if (error instanceof CoinGeckoApiError) {
    return {
      error: 'Replay generation failed while reading CoinGecko data.',
      details: {
        status: error.status,
        code: error.code || undefined,
        endpoint: error.endpoint,
        retryable: error.retryable,
      },
    };
  }
  return { error: 'Replay generation failed.' };
}

function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen({ port, host: '0.0.0.0', exclusive: true }, () => {
      probe.close((error) => (error ? reject(error) : resolve()));
    });
  });
}

export async function handleRequest(request, response) {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (!['GET', 'POST'].includes(request.method)) return sendJson(response, 405, { error: 'Method not allowed.' });

    if (request.method === 'GET' && (url.pathname === '/' || /^\/(?:replay\/[^/]+|r\/[^/]+(?:\/card\/[^/]+)?)$/u.test(url.pathname))) return await sendIndex(response, await metadataForPath(request));
    if (url.pathname === '/health' || url.pathname === '/api/status') {
      return sendJson(response, 200, healthPayload());
    }
    if (request.method === 'GET' && url.pathname === '/api/distribution/status') {
      return sendJson(response, 200, {
        emailMode: emailProvider ? 'live' : 'preview',
        emailProvider: emailProvider ? 'Resend' : null,
        storageMode: productionStorage ? 'postgres' : 'local-filesystem',
        message: emailProvider ? 'Email confirmation and digest delivery are configured.' : 'Preview mode only. Configure RESEND_API_KEY and RESEND_FROM_EMAIL to send email.',
        storageMessage: productionStorage ? 'Persistent Postgres storage is configured.' : 'Local storage only. Configure POSTGRES_URL in Vercel for durable subscriptions and deliveries.',
      });
    }
    if (url.pathname === '/api/cron/digest') {
      if (!cronAuthorized(request)) return sendJson(response, config.cronSecret ? 401 : 503, { error: config.cronSecret ? 'Unauthorized.' : 'Digest cron is not configured.' });
      const requestedPeriod = url.searchParams.get('period') || 'daily';
      const period = requestedPeriod === 'daily' ? '24h' : requestedPeriod === 'weekly' ? '7d' : null;
      if (!period) return sendJson(response, 400, { error: 'period must be daily or weekly.' });
      const result = await digestService.deliver(period, { requestBaseUrl: requestBaseUrl(request), writePreview: false });
      return sendJson(response, 200, result);
    }
    if (request.method === 'GET' && url.pathname === '/api/distribution/x/preview') {
      const period = getPeriod(url.searchParams.get('period') || '7d').key;
      const replay = await replayStore.latestForPeriod(period);
      if (!replay) return sendJson(response, 404, { error: 'No validated replay snapshot is available.' });
      const origin = requestBaseUrl(request);
      const cardId = url.searchParams.get('card');
      const card = cardId ? replay.cards.find((item) => item.cardId === cardId) : null;
      return sendJson(response, 200, card ? createXPostPreview(replay, card, { baseUrl: origin }) : createXReplayPreview(replay, { baseUrl: origin }));
    }
    const imageMatch = url.pathname.match(/^\/api\/replay\/([^/]+)\/(?:card|cards)\/([^/]+)\/image$/u);
    if (request.method === 'GET' && imageMatch) {
      const replay = await replayService.getById(decodeURIComponent(imageMatch[1]));
      const card = replay?.cards.find((item) => item.cardId === decodeURIComponent(imageMatch[2]));
      if (!replay || !card) return sendJson(response, 404, { error: 'Replay or card not found.' });
      const format = url.searchParams.get('format') === 'landscape' ? 'landscape' : 'portrait';
      const svg = createShareImageSvg(replay, card, { baseUrl: requestBaseUrl(request), format });
      response.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'content-disposition': `attachment; filename="geckoreplay-${replay.period}-${card.cardId}-${format}.svg"`, 'cache-control': 'public, max-age=300' });
      return response.end(svg);
    }
    const shareMatch = url.pathname.match(/^\/api\/replay\/([^/]+)\/(?:card|cards)\/([^/]+)\/share$/u);
    if (request.method === 'GET' && shareMatch) {
      const replay = await replayService.getById(decodeURIComponent(shareMatch[1]));
      const card = replay?.cards.find((item) => item.cardId === decodeURIComponent(shareMatch[2]));
      if (!replay || !card) return sendJson(response, 404, { error: 'Replay or card not found.' });
      const origin = requestBaseUrl(request);
      const content = formatCardContent(replay, card, { baseUrl: origin });
      return sendJson(response, 200, { ...content, socialPost: formatSocialPost(replay, card, { baseUrl: origin }), image: `${origin}/api/replay/${encodeURIComponent(replay.replayId)}/card/${encodeURIComponent(card.cardId)}/image?format=portrait`, replayShareText: formatReplayShareText(replay, { baseUrl: origin }) });
    }
    if (request.method === 'GET' && url.pathname === '/api/subscriptions/confirm') {
      const subscription = await subscriptionStore.confirm(url.searchParams.get('token'));
      return subscription ? sendJson(response, 200, { status: 'confirmed', message: 'Your GeckoReplay digest is confirmed.' }) : sendJson(response, 404, { error: 'That confirmation link is invalid or expired.' });
    }
    if (request.method === 'GET' && url.pathname === '/subscribe/confirm') {
      const subscription = await subscriptionStore.confirm(url.searchParams.get('token'));
      return sendHtml(response, subscription ? 200 : 404, subscription ? 'You are confirmed.' : 'Confirmation link unavailable.', subscription ? 'Your GeckoReplay digest is confirmed.' : 'That confirmation link is invalid or expired.');
    }
    if (request.method === 'GET' && url.pathname === '/unsubscribe') {
      const subscription = await subscriptionStore.unsubscribe(url.searchParams.get('token'));
      return sendHtml(response, subscription ? 200 : 404, subscription ? 'You are unsubscribed.' : 'Unsubscribe link unavailable.', subscription ? 'GeckoReplay will no longer send digest emails to this subscription.' : 'That unsubscribe link is invalid or has already been used.');
    }
    if (request.method === 'POST' && url.pathname === '/api/subscriptions') {
      if (rateLimited(request, 'subscription', 8)) return sendJson(response, 429, { error: 'Too many subscription attempts. Try again shortly.' });
      const payload = await readJsonBody(request);
      if (payload.consent !== true) return sendJson(response, 400, { error: 'Consent is required before subscribing.' });
      let result;
      try {
        result = await subscriptionStore.upsert(payload.email, payload.frequencies || payload.frequency);
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : 'Subscription details are invalid.' });
      }
      if (result.kind === 'duplicate') return sendJson(response, 200, { status: 'already_subscribed', message: 'That email is already subscribed to the selected digests.' });
      if (result.kind === 'updated') return sendJson(response, 200, { status: 'updated', message: 'Your GeckoReplay digest preferences were updated.' });
      const origin = requestBaseUrl(request);
      const confirmationUrl = `${origin}/subscribe/confirm?token=${encodeURIComponent(result.confirmationToken)}`;
      const unsubscribeUrl = `${origin}/unsubscribe?token=${encodeURIComponent(result.unsubscribeToken)}`;
      if (emailProvider) {
        try {
          const confirmation = buildConfirmationEmail({ confirmationUrl, unsubscribeUrl });
          const delivery = await emailProvider.send({ to: result.subscription.email, ...confirmation });
          return sendJson(response, 201, { status: 'pending_confirmation', emailDelivery: 'requested', providerMessageId: delivery.messageId, message: 'Check your inbox to confirm the GeckoReplay digest.' });
        } catch {
          return sendJson(response, 502, { status: 'saved_pending_confirmation', emailDelivery: 'failed', message: 'Your subscription was saved, but the confirmation email could not be sent. Try again shortly.' });
        }
      }
      return sendJson(response, 202, { status: 'preview_only', emailDelivery: 'not_configured', confirmationUrl, unsubscribeUrl, message: 'Subscription saved in local preview mode. No email was sent; configure Resend for live delivery.' });
    }
    if (request.method === 'POST' && url.pathname === '/api/subscriptions/unsubscribe') {
      if (rateLimited(request, 'unsubscribe', 12)) return sendJson(response, 429, { error: 'Too many unsubscribe attempts. Try again shortly.' });
      const payload = await readJsonBody(request);
      const subscription = await subscriptionStore.unsubscribe(payload.token);
      return subscription ? sendJson(response, 200, { status: 'unsubscribed', message: 'You are unsubscribed from GeckoReplay digests.' }) : sendJson(response, 404, { error: 'That unsubscribe link is invalid or has already been used.' });
    }
    if (url.pathname === '/api/replay') {
      let period;
      try {
        period = getPeriod(url.searchParams.get('period') || '7d').key;
      } catch {
        return sendJson(response, 400, { error: 'period must be one of: 24h, 3d, 7d, 30d' });
      }
      try {
        return sendJson(response, 200, await replayService.getOrGenerate(period));
      } catch (error) {
        console.error('Replay generation failed:', error instanceof CoinGeckoApiError ? error.code || error.status : 'internal error');
        return sendJson(response, error instanceof CoinGeckoApiError ? 502 : 500, apiFailure(error));
      }
    }
    const cardMatch = url.pathname.match(/^\/api\/replay\/([^/]+)\/(?:card|cards)\/([^/]+)$/u);
    if (cardMatch) {
      const replay = await replayService.getById(decodeURIComponent(cardMatch[1]));
      if (!replay) return sendJson(response, 404, { error: 'Replay not found.' });
      const card = replay.cards.find((item) => item.cardId === decodeURIComponent(cardMatch[2]));
      return card ? sendJson(response, 200, card) : sendJson(response, 404, { error: 'Card not found.' });
    }
    const replayMatch = url.pathname.match(/^\/api\/replay\/([^/]+)$/u);
    if (replayMatch) {
      const replay = await replayService.getById(decodeURIComponent(replayMatch[1]));
      return replay ? sendJson(response, 200, replay) : sendJson(response, 404, { error: 'Replay not found.' });
    }
    if (url.pathname === '/app.js') return await sendStatic(response, 'app.js', 'text/javascript; charset=utf-8');
    if (url.pathname === '/styles.css') return await sendStatic(response, 'styles.css', 'text/css; charset=utf-8');

    return sendJson(response, 404, { error: 'Not found.' });
  } catch (error) {
    console.error('Request failed:', error instanceof Error ? error.message : 'unknown error');
    return sendJson(response, 500, { error: 'Internal server error.' });
  }
}

export async function startLocalServer() {
  try {
    await assertPortAvailable(config.port);
  } catch (error) {
    if (error?.code === 'EADDRINUSE') {
      console.error(`Port ${config.port} is already in use. GeckoReplay will not switch ports automatically. Set PORT in .env to an available alternative.`);
    } else {
      console.error('Could not verify port availability:', error instanceof Error ? error.message : 'unknown error');
    }
    process.exit(1);
  }
  const server = http.createServer(handleRequest);
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') console.error(`Port ${config.port} is already in use. Set PORT to another available port.`);
    else console.error('Server failed:', error.message);
    process.exitCode = 1;
  });
  server.listen({ port: config.port, host: '0.0.0.0', exclusive: true }, () => {
    console.log(`GeckoReplay Phase 4 server listening on http://localhost:${config.port}`);
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await startLocalServer();
