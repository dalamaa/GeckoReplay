import fs from 'node:fs/promises';
import path from 'node:path';

async function readLog(filePath) {
  try {
    const value = JSON.parse(await fs.readFile(filePath, 'utf8'));
    return Array.isArray(value?.deliveries) ? value : { deliveries: [] };
  } catch (error) {
    if (error?.code === 'ENOENT') return { deliveries: [] };
    throw error;
  }
}

export class DeliveryLog {
  constructor(filePath = path.resolve(process.cwd(), 'data/delivery-log.json'), { storage = null } = {}) {
    this.filePath = filePath;
    this.storage = storage;
    this.queue = Promise.resolve();
  }

  async has(key) {
    if (this.storage) return this.storage.hasDelivery(key);
    const value = await readLog(this.filePath);
    return value.deliveries.some((item) => item.key === key && item.status === 'sent');
  }

  async record(entry) {
    if (this.storage) return this.storage.recordDelivery(entry);
    this.queue = this.queue.then(async () => {
      const value = await readLog(this.filePath);
      value.deliveries = value.deliveries.filter((item) => item.key !== entry.key);
      value.deliveries.push({ ...entry, createdAt: new Date().toISOString() });
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.${process.pid}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporary, this.filePath);
    });
    return this.queue;
  }
}
