import fs from 'node:fs/promises';
import path from 'node:path';

const REPLAY_ID = /^replay-[a-z0-9-]+$/u;
const SEED_REPLAY_IDS = new Set([
  'replay-24h-1d723a2f0586',
  'replay-3d-8bcaa4ddbbf8',
  'replay-7d-4c6e347c2982',
  'replay-30d-f0dd882c7119',
]);

function hasCopiedPoolEvidence(card) {
  if (!['solana-pool-volume-leaderboard', 'solana-pool-activity-change'].includes(card?.ruleId)) return false;
  const entries = card.supportingStatistics?.entries;
  if (!Array.isArray(entries)) return false;
  const fields = card.ruleId === 'solana-pool-volume-leaderboard'
    ? ['completedCandleVolumeUsd']
    : ['currentVolumeUsd', 'changePct'];
  return fields.some((field) => {
    const byValue = new Map();
    for (const entry of entries) {
      if (!entry?.address || !Number.isFinite(Number(entry[field]))) continue;
      const addresses = byValue.get(String(entry[field])) || new Set();
      addresses.add(entry.address);
      byValue.set(String(entry[field]), addresses);
    }
    return [...byValue.values()].some((addresses) => addresses.size > 1);
  });
}

export function isServableReplay(replay) {
  if (!replay || replay.schemaVersion !== '2.1' || replay.validation?.status !== 'validated') return false;
  if (!replay.replayId || !replay.period || !replay.window || !replay.summary) return false;
  if (!Array.isArray(replay.cards) || replay.cards.length === 0) return false;
  // Legacy pool snapshots were produced while the collector deduplicated all
  // daily OHLCV requests under one generic endpoint key. They remain on disk
  // as immutable history, but are not valid replay sources anymore.
  if (replay.cards.some(hasCopiedPoolEvidence)) return false;
  return replay.cards.every((card) => card?.cardId && card?.observationTimestamp && card?.eventStart && card?.eventEnd);
}

function assertReplayId(replayId) {
  if (!REPLAY_ID.test(String(replayId))) throw new Error('Invalid replay ID.');
}

export class ReplayStore {
  constructor(directory = path.resolve(process.cwd(), 'data/replays'), { storage = null, seedDirectory = directory } = {}) {
    this.directory = directory;
    this.storage = storage;
    this.seedDirectory = seedDirectory;
  }

  async ensureDirectory() {
    await fs.mkdir(this.directory, { recursive: true });
  }

  filePath(replayId) {
    assertReplayId(replayId);
    return path.join(this.directory, `${replayId}.json`);
  }

  async write(replay) {
    assertReplayId(replay?.replayId);
    if (this.storage) return this.storage.writeReplay(replay);
    await this.ensureDirectory();
    const target = this.filePath(replay.replayId);
    const temporary = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(replay, null, 2)}\n`, 'utf8');
    await fs.rename(temporary, target);
    return replay;
  }

  async read(replayId) {
    assertReplayId(replayId);
    if (this.storage) {
      const stored = await this.storage.readReplay(replayId);
      return stored || (SEED_REPLAY_IDS.has(replayId) ? this.readFromDirectory(this.seedDirectory, replayId) : null);
    }
    try {
      const contents = await fs.readFile(this.filePath(replayId), 'utf8');
      return JSON.parse(contents);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async list() {
    if (this.storage) {
      const stored = await this.storage.listReplays();
      const seeded = (await Promise.all([...SEED_REPLAY_IDS].map((replayId) => this.readFromDirectory(this.seedDirectory, replayId)))).filter(Boolean);
      const byId = new Map(seeded.map((replay) => [replay.replayId, replay]));
      for (const replay of stored) byId.set(replay.replayId, replay);
      return [...byId.values()].sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)));
    }
    return this.listFromDirectory(this.directory);
  }

  async readFromDirectory(directory, replayId) {
    try {
      const contents = await fs.readFile(path.join(directory, `${replayId}.json`), 'utf8');
      return JSON.parse(contents);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async listFromDirectory(directory) {
    let names;
    try {
      names = await fs.readdir(directory);
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    const replays = [];
    for (const name of names.filter((item) => item.startsWith('replay-') && item.endsWith('.json'))) {
      try {
        const value = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'));
        if (value?.replayId && value?.period) replays.push(value);
      } catch {
        // Ignore an incomplete or manually damaged snapshot while serving valid replays.
      }
    }
    return replays.sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)));
  }

  async latestForPeriod(period) {
    const replays = (await this.list()).filter((replay) => replay.period === period && isServableReplay(replay));
    return replays[0] || null;
  }
}
