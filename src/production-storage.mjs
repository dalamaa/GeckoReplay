import { neon } from '@neondatabase/serverless';

function timestamp(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function subscriptionFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    emailHash: row.email_hash,
    frequencies: Array.isArray(row.frequencies) ? row.frequencies : [],
    status: row.status,
    confirmationTokenHash: row.confirmation_token_hash,
    unsubscribeTokenHash: row.unsubscribe_token_hash,
    unsubscribeToken: row.unsubscribe_token,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
    confirmedAt: timestamp(row.confirmed_at),
  };
}

export function productionStorageConfigured(config = process.env) {
  return Boolean(String(config.POSTGRES_URL || config.DATABASE_URL || '').trim());
}

export class ProductionStorage {
  constructor(connectionString) {
    if (!connectionString) throw new Error('POSTGRES_URL is required for production storage.');
    this.sql = neon(connectionString);
    this.schemaPromise = null;
  }

  async ensureSchema() {
    if (!this.schemaPromise) {
      this.schemaPromise = (async () => {
        await this.sql`
          CREATE TABLE IF NOT EXISTS gecko_replay_snapshots (
            replay_id TEXT PRIMARY KEY,
            period TEXT NOT NULL,
            generated_at TIMESTAMPTZ NOT NULL,
            document JSONB NOT NULL
          )
        `;
        await this.sql`
          CREATE INDEX IF NOT EXISTS gecko_replay_snapshots_period_generated_idx
            ON gecko_replay_snapshots (period, generated_at DESC)
        `;
        await this.sql`
          CREATE TABLE IF NOT EXISTS gecko_replay_subscriptions (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            email_hash TEXT UNIQUE NOT NULL,
            frequencies JSONB NOT NULL,
            status TEXT NOT NULL,
            confirmation_token_hash TEXT,
            unsubscribe_token_hash TEXT UNIQUE NOT NULL,
            unsubscribe_token TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL,
            confirmed_at TIMESTAMPTZ
          )
        `;
        await this.sql`
          CREATE INDEX IF NOT EXISTS gecko_replay_subscriptions_status_idx
            ON gecko_replay_subscriptions (status)
        `;
        await this.sql`
          CREATE TABLE IF NOT EXISTS gecko_replay_deliveries (
            delivery_key TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            status TEXT NOT NULL,
            entry JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
      })();
    }
    await this.schemaPromise;
  }

  async readReplay(replayId) {
    await this.ensureSchema();
    const rows = await this.sql`SELECT document FROM gecko_replay_snapshots WHERE replay_id = ${replayId} LIMIT 1`;
    return rows[0]?.document || null;
  }

  async listReplays() {
    await this.ensureSchema();
    const rows = await this.sql`SELECT document FROM gecko_replay_snapshots ORDER BY generated_at DESC`;
    return rows.map((row) => row.document).filter(Boolean);
  }

  async writeReplay(replay) {
    await this.ensureSchema();
    await this.sql`
      INSERT INTO gecko_replay_snapshots (replay_id, period, generated_at, document)
      VALUES (${replay.replayId}, ${replay.period}, ${replay.generatedAt}, ${JSON.stringify(replay)})
      ON CONFLICT (replay_id) DO UPDATE SET
        period = EXCLUDED.period,
        generated_at = EXCLUDED.generated_at,
        document = EXCLUDED.document
    `;
    return replay;
  }

  async findSubscription(emailHash) {
    await this.ensureSchema();
    const rows = await this.sql`SELECT * FROM gecko_replay_subscriptions WHERE email_hash = ${emailHash} LIMIT 1`;
    return subscriptionFromRow(rows[0]);
  }

  async saveSubscription(subscription) {
    await this.ensureSchema();
    const rows = await this.sql`
      INSERT INTO gecko_replay_subscriptions (
        id, email, email_hash, frequencies, status, confirmation_token_hash,
        unsubscribe_token_hash, unsubscribe_token, created_at, updated_at, confirmed_at
      ) VALUES (
        ${subscription.id}, ${subscription.email}, ${subscription.emailHash},
        ${JSON.stringify(subscription.frequencies)}, ${subscription.status},
        ${subscription.confirmationTokenHash}, ${subscription.unsubscribeTokenHash},
        ${subscription.unsubscribeToken}, ${subscription.createdAt}, ${subscription.updatedAt}, ${subscription.confirmedAt}
      )
      ON CONFLICT (email_hash) DO UPDATE SET
        id = EXCLUDED.id,
        email = EXCLUDED.email,
        frequencies = EXCLUDED.frequencies,
        status = EXCLUDED.status,
        confirmation_token_hash = EXCLUDED.confirmation_token_hash,
        unsubscribe_token_hash = EXCLUDED.unsubscribe_token_hash,
        unsubscribe_token = EXCLUDED.unsubscribe_token,
        created_at = EXCLUDED.created_at,
        updated_at = EXCLUDED.updated_at,
        confirmed_at = EXCLUDED.confirmed_at
      RETURNING *
    `;
    return subscriptionFromRow(rows[0]);
  }

  async updateSubscriptionFrequencies(emailHash, frequencies, updatedAt) {
    await this.ensureSchema();
    const rows = await this.sql`
      UPDATE gecko_replay_subscriptions
      SET frequencies = ${JSON.stringify(frequencies)}, updated_at = ${updatedAt}
      WHERE email_hash = ${emailHash} AND status = 'confirmed'
      RETURNING *
    `;
    return subscriptionFromRow(rows[0]);
  }

  async confirmSubscription(tokenHash, updatedAt) {
    await this.ensureSchema();
    const rows = await this.sql`
      UPDATE gecko_replay_subscriptions
      SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, ${updatedAt}), updated_at = ${updatedAt}, confirmation_token_hash = NULL
      WHERE confirmation_token_hash = ${tokenHash}
      RETURNING *
    `;
    return subscriptionFromRow(rows[0]);
  }

  async unsubscribeSubscription(tokenHash, updatedAt) {
    await this.ensureSchema();
    const rows = await this.sql`
      UPDATE gecko_replay_subscriptions
      SET status = 'unsubscribed', updated_at = ${updatedAt}
      WHERE unsubscribe_token_hash = ${tokenHash}
      RETURNING *
    `;
    return subscriptionFromRow(rows[0]);
  }

  async confirmedSubscriptions(frequency) {
    await this.ensureSchema();
    const rows = await this.sql`
      SELECT * FROM gecko_replay_subscriptions
      WHERE status = 'confirmed' AND frequencies ? ${frequency}
      ORDER BY created_at ASC
    `;
    return rows.map(subscriptionFromRow);
  }

  async hasDelivery(key) {
    await this.ensureSchema();
    const rows = await this.sql`SELECT 1 FROM gecko_replay_deliveries WHERE delivery_key = ${key} AND status = 'sent' LIMIT 1`;
    return rows.length > 0;
  }

  async recordDelivery(entry) {
    await this.ensureSchema();
    const createdAt = new Date().toISOString();
    await this.sql`
      INSERT INTO gecko_replay_deliveries (delivery_key, kind, status, entry, created_at)
      VALUES (${entry.key}, ${entry.kind}, ${entry.status}, ${JSON.stringify({ ...entry, createdAt })}, ${createdAt})
      ON CONFLICT (delivery_key) DO UPDATE SET
        kind = EXCLUDED.kind,
        status = EXCLUDED.status,
        entry = EXCLUDED.entry,
        created_at = EXCLUDED.created_at
    `;
  }
}
