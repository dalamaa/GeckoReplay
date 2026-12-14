import { getConfig, loadEnvFile } from '../src/config.mjs';
import { ReplayStore } from '../src/replay-store.mjs';
import { SubscriptionStore } from '../src/subscription-store.mjs';
import { emailProviderFor } from '../src/email-provider.mjs';
import { DigestService } from '../src/digest-service.mjs';

loadEnvFile();
const config = getConfig();
const args = new Set(process.argv.slice(2));
const periodArg = process.argv.slice(2).find((value) => value.startsWith('--period='))?.split('=')[1];
const periods = periodArg ? [periodArg === 'daily' ? '24h' : periodArg === 'weekly' ? '7d' : periodArg] : ['24h', '7d'];
if (periods.some((period) => !['24h', '7d'].includes(period))) throw new Error('Use --period=daily, --period=weekly, or omit --period to run both.');
const testRecipient = args.has('--test') ? config.emailTestRecipient : null;
if (args.has('--test') && !testRecipient) throw new Error('EMAIL_TEST_RECIPIENT must be configured for --test.');
const service = new DigestService({
  replayStore: new ReplayStore(),
  subscriptionStore: new SubscriptionStore(),
  emailProvider: emailProviderFor(config),
  config,
});
const results = [];
for (const period of periods) results.push(await service.deliver(period, { testRecipient, preview: args.has('--preview') }));
console.log(JSON.stringify({ timezone: config.digestTimezone, emailMode: emailProviderFor(config) && !args.has('--preview') ? 'live' : 'preview', results }, null, 2));
