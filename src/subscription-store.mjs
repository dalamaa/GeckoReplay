import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const FREQUENCIES = new Set(['daily', 'weekly']);

function now() {
  return new Date().toISOString();
}

export function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 254) throw new Error('Enter a valid email address.');
  return email;
}

export function normalizeFrequencies(value) {
  const values = Array.isArray(value) ? value : [value];
  const frequencies = [...new Set(values.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean))];
  if (!frequencies.length || frequencies.some((item) => !FREQUENCIES.has(item))) throw new Error('Choose daily, weekly, or both digest frequencies.');
  return frequencies.sort();
}

export function hashToken(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}

function token() {
  return randomBytes(32).toString('base64url');
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    throw error;
  }
}

export class SubscriptionStore {
  constructor(filePath = path.resolve(process.cwd(), 'data/subscriptions.json'), { storage = null } = {}) {
    this.filePath = filePath;
    this.storage = storage;
    this.writeQueue = Promise.resolve();
  }

  async load() {
    const value = await readJson(this.filePath, { subscriptions: [] });
    return Array.isArray(value?.subscriptions) ? value : { subscriptions: [] };
  }

  async save(value) {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporary, this.filePath);
  }

  async update(mutator) {
    this.writeQueue = this.writeQueue.then(async () => {
      const value = await this.load();
      const result = await mutator(value);
      await this.save(value);
      return result;
    });
    return this.writeQueue;
  }

  async upsert(emailValue, frequencyValue) {
    const email = normalizeEmail(emailValue);
    const frequencies = normalizeFrequencies(frequencyValue);
    const emailHash = hashToken(email);
    if (this.storage) {
      const existing = await this.storage.findSubscription(emailHash);
      const timestamp = now();
      if (existing?.status === 'confirmed') {
        const changed = JSON.stringify(existing.frequencies) !== JSON.stringify(frequencies);
        const subscription = changed
          ? await this.storage.updateSubscriptionFrequencies(emailHash, frequencies, timestamp)
          : existing;
        return { kind: changed ? 'updated' : 'duplicate', subscription };
      }
      const confirmationToken = token();
      const unsubscribeToken = token();
      const subscription = {
        id: existing?.id || `sub-${randomUUID()}`,
        email,
        emailHash,
        frequencies,
        status: 'pending',
        confirmationTokenHash: hashToken(confirmationToken),
        unsubscribeTokenHash: hashToken(unsubscribeToken),
        unsubscribeToken,
        createdAt: existing?.createdAt || timestamp,
        updatedAt: timestamp,
        confirmedAt: existing?.confirmedAt || null,
      };
      const saved = await this.storage.saveSubscription(subscription);
      return { kind: 'created', subscription: saved || subscription, confirmationToken, unsubscribeToken };
    }
    return this.update((value) => {
      const existing = value.subscriptions.find((item) => item.emailHash === emailHash);
      const timestamp = now();
      if (existing?.status === 'confirmed') {
        const changed = JSON.stringify(existing.frequencies) !== JSON.stringify(frequencies);
        existing.frequencies = frequencies;
        existing.updatedAt = timestamp;
        return { kind: changed ? 'updated' : 'duplicate', subscription: { ...existing } };
      }
      const confirmationToken = token();
      const unsubscribeToken = token();
      const subscription = {
        id: existing?.id || `sub-${randomUUID()}`,
        email,
        emailHash,
        frequencies,
        status: 'pending',
        confirmationTokenHash: hashToken(confirmationToken),
        unsubscribeTokenHash: hashToken(unsubscribeToken),
        unsubscribeToken,
        createdAt: existing?.createdAt || timestamp,
        updatedAt: timestamp,
        confirmedAt: existing?.confirmedAt || null,
      };
      if (existing) Object.assign(existing, subscription);
      else value.subscriptions.push(subscription);
      return { kind: 'created', subscription, confirmationToken, unsubscribeToken };
    });
  }

  async confirm(rawToken) {
    const tokenHash = hashToken(rawToken);
    if (this.storage) return this.storage.confirmSubscription(tokenHash, now());
    return this.update((value) => {
      const subscription = value.subscriptions.find((item) => item.confirmationTokenHash === tokenHash);
      if (!subscription) return null;
      subscription.status = 'confirmed';
      subscription.confirmedAt = subscription.confirmedAt || now();
      subscription.updatedAt = now();
      subscription.confirmationTokenHash = null;
      return { ...subscription };
    });
  }

  async unsubscribe(rawToken) {
    const tokenHash = hashToken(rawToken);
    if (this.storage) return this.storage.unsubscribeSubscription(tokenHash, now());
    return this.update((value) => {
      const subscription = value.subscriptions.find((item) => item.unsubscribeTokenHash === tokenHash);
      if (!subscription) return null;
      subscription.status = 'unsubscribed';
      subscription.updatedAt = now();
      return { ...subscription };
    });
  }

  async confirmed(frequency) {
    if (!FREQUENCIES.has(frequency)) throw new Error('Unknown digest frequency.');
    if (this.storage) return this.storage.confirmedSubscriptions(frequency);
    const value = await this.load();
    return value.subscriptions.filter((item) => item.status === 'confirmed' && item.frequencies.includes(frequency)).map((item) => ({ ...item }));
  }
}
