// Score storage: MongoDB when configured, in memory otherwise (handy for local dev).

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class MemoryStore {
  kind = 'memory';
  ready = true;
  #rows = [];
  async start() {}
  async ping() {}
  async top(n = 10) {
    return [...this.#rows].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, n).map((r) => ({ ...r }));
  }
  async add(doc) {
    this.#rows.push({ ...doc });
  }
  async stats() {
    return { count: this.#rows.length, best: this.#rows.reduce((m, r) => Math.max(m, r.score), 0) };
  }
}

class MongoStore {
  kind = 'mongo';
  ready = false;
  #client = null;
  #col = null;
  constructor(env) {
    this.url = env.MONGO_URL || buildUrl(env);
    this.dbName = env.MONGO_DB || 'byterun';
  }
  async start() {
    // Keeps trying: the database may come up after the app (or be restored under it).
    for (;;) {
      try {
        const { MongoClient } = await import('mongodb');
        this.#client = new MongoClient(this.url, { serverSelectionTimeoutMS: 5000 });
        await this.#client.connect();
        this.#col = this.#client.db(this.dbName).collection('highscores');
        await this.#col.createIndex({ score: -1 });
        this.ready = true;
        console.log(`[store] connected to MongoDB, database "${this.dbName}"`);
        return;
      } catch (e) {
        console.log(`[store] MongoDB not ready: ${e.message}. Retrying in 3 s`);
        try {
          await this.#client?.close();
        } catch {}
        await sleep(3000);
      }
    }
  }
  async ping() {
    if (!this.ready) throw new Error('not connected');
    await this.#client.db(this.dbName).command({ ping: 1 });
  }
  async top(n = 10) {
    return this.#col.find({}, { projection: { _id: 0 } }).sort({ score: -1, at: 1 }).limit(n).toArray();
  }
  async add(doc) {
    await this.#col.insertOne({ ...doc });
  }
  async stats() {
    const count = await this.#col.countDocuments();
    const best = await this.#col.find({}, { projection: { _id: 0, score: 1 } }).sort({ score: -1 }).limit(1).toArray();
    return { count, best: best[0]?.score ?? 0 };
  }
}

function buildUrl(env) {
  const host = env.MONGO_HOST;
  const port = env.MONGO_PORT || '27017';
  const auth =
    env.MONGO_USER && env.MONGO_PASSWORD
      ? `${encodeURIComponent(env.MONGO_USER)}:${encodeURIComponent(env.MONGO_PASSWORD)}@`
      : '';
  return `mongodb://${auth}${host}:${port}/?authSource=admin`;
}

export function createStore(env = process.env) {
  return env.MONGO_URL || env.MONGO_HOST ? new MongoStore(env) : new MemoryStore();
}
