import { getConfig, loadEnvFile } from '../src/config.mjs';
import { CoinGeckoClient } from '../src/coingecko-client.mjs';
import { ReplayService } from '../src/replay-service.mjs';
import { ReplayStore } from '../src/replay-store.mjs';

loadEnvFile();
const config = getConfig();
const service = new ReplayService({ client: new CoinGeckoClient(config), config, store: new ReplayStore() });
const reports = [];

for (const period of ['24h', '3d', '7d', '30d']) {
  const replay = await service.generate(period, { force: true });
  reports.push({
    period: replay.period,
    replayId: replay.replayId,
    window: replay.window,
    cards: replay.cards.map((card) => ({ cardId: card.cardId, ruleId: card.ruleId, storyType: card.storyType || null, presentation: card.presentation || null, scope: card.scope || null, headline: card.headline, description: card.description, observationTimestamp: card.observationTimestamp })),
    summary: {
      marketReturnPct: replay.summary.marketReturn.value,
      bitcoinReturnPct: replay.summary.majorReturns.bitcoin.value,
      ethereumReturnPct: replay.summary.majorReturns.ethereum.value,
      solanaReturnPct: replay.summary.majorReturns.solana.value,
      solana: replay.summary.solana,
      storyCount: replay.summary.storyCount,
    },
    usage: replay.usage,
    coverage: replay.coverage,
  });
}

console.log(JSON.stringify({ apiKeyConfigured: config.apiKeyConfigured, plan: config.plan, port: config.port, replays: reports }, null, 2));
