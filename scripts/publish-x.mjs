import { getConfig, loadEnvFile } from '../src/config.mjs';
import { ReplayStore } from '../src/replay-store.mjs';
import { DeliveryLog } from '../src/delivery-log.mjs';
import { createXPostPreview, createXReplayPreview, publishXPost } from '../src/x-distribution.mjs';

loadEnvFile();
const config = getConfig();
const args = new Set(process.argv.slice(2));
const periodArg = process.argv.slice(2).find((value) => value.startsWith('--period='))?.split('=')[1] || '7d';
const period = periodArg === 'daily' ? '24h' : periodArg === 'weekly' ? '7d' : periodArg;
if (!['24h', '3d', '7d', '30d'].includes(period)) throw new Error('period must be one of: 24h, 3d, 7d, 30d.');
const replay = await new ReplayStore().latestForPeriod(period);
if (!replay) throw new Error(`No validated ${period} replay snapshot is available.`);
const baseUrl = config.publicBaseUrl || `http://localhost:${config.port}`;
const cardId = process.argv.slice(2).find((value) => value.startsWith('--card='))?.split('=')[1];
const card = cardId ? replay.cards.find((item) => item.cardId === cardId) : null;
if (cardId && !card) throw new Error('The requested card is not in the validated replay.');
const preview = card ? createXPostPreview(replay, card, { baseUrl }) : createXReplayPreview(replay, { baseUrl });
if (!args.has('--publish')) {
  console.log(JSON.stringify({ mode: 'preview', replayId: replay.replayId, preview }, null, 2));
  process.exit(0);
}
const log = new DeliveryLog();
const posts = card ? [{ key: `x:${replay.replayId}:${card.cardId}`, post: preview }] : preview.posts.map((post) => ({ key: `x:${replay.replayId}:${post.link.split('/').at(-1)}`, post }));
const results = [];
for (const item of posts) {
  if (await log.has(item.key)) {
    results.push({ key: item.key, status: 'duplicate_skipped' });
    continue;
  }
  try {
    const delivery = await publishXPost(config, item.post);
    await log.record({ key: item.key, kind: 'x', status: 'sent', replayId: replay.replayId, providerMessageId: delivery.id });
    results.push({ key: item.key, status: 'sent', providerMessageId: delivery.id });
  } catch (error) {
    results.push({ key: item.key, status: 'failed', message: error.message });
  }
}
console.log(JSON.stringify({ mode: 'live', replayId: replay.replayId, results }, null, 2));
