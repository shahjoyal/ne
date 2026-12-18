// Data layer. Same interface for MongoDB (production) and a local JSON file (testing without a database).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLLECTIONS = ['questions', 'couples', 'players', 'awards', 'r4'];
let counter = 0;
const newId = () => crypto.randomUUID();
const nextSeq = () => Date.now() * 1000 + (counter++ % 1000); // keeps insert order, even within one millisecond
const clone = (x) => JSON.parse(JSON.stringify(x));
const matches = (doc, filter) => Object.keys(filter).every((k) => doc[k] === filter[k]);

/* ---------- local JSON file ---------- */
function openLocal(file) {
  let db = { settings: {} };
  COLLECTIONS.forEach((c) => (db[c] = []));
  try {
    db = Object.assign(db, JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (e) { /* first run */ }
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, file);
    }, 100);
  };
  const bySeq = (a, b) => (a.seq || 0) - (b.seq || 0);
  return {
    kind: 'local JSON file (data/db.json)',
    async list(c, filter = {}) { return clone(db[c].filter((d) => matches(d, filter)).sort(bySeq)); },
    async get(c, id) { const d = db[c].find((x) => x.id === id); return d ? clone(d) : null; },
    async insert(c, doc) {
      const d = { id: newId(), seq: nextSeq(), ...doc };
      db[c].push(d); save(); return clone(d);
    },
    async update(c, id, patch) {
      const d = db[c].find((x) => x.id === id);
      if (!d) return null;
      Object.assign(d, patch); save(); return clone(d);
    },
    async remove(c, id) {
      const n = db[c].length;
      db[c] = db[c].filter((x) => x.id !== id); save();
      return db[c].length < n;
    },
    async removeWhere(c, filter) { db[c] = db[c].filter((d) => !matches(d, filter)); save(); },
    async upsert(c, filter, doc) {
      const d = db[c].find((x) => matches(x, filter));
      if (d) { Object.assign(d, doc); save(); return clone(d); }
      return this.insert(c, { ...filter, ...doc });
    },
    async getSettings() { return clone(db.settings || {}); },
    async saveSettings(s) { db.settings = clone(s); save(); },
  };
}

/* ---------- MongoDB ---------- */
async function openMongo(uri, dbName) {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db = client.db(dbName);
  const col = (n) => db.collection(n);
  const out = (d) => { if (!d) return null; const { _id, ...rest } = d; return { id: _id, ...rest }; };
  try {
    await col('awards').createIndex({ questionId: 1, playerId: 1 }, { unique: true });
    await col('r4').createIndex({ playerId: 1 }, { unique: true });
  } catch (e) { console.warn('Index creation skipped:', e.message); }
  return {
    kind: 'MongoDB (' + dbName + ')',
    async list(c, filter = {}) { return (await col(c).find(filter).sort({ seq: 1 }).toArray()).map(out); },
    async get(c, id) { return out(await col(c).findOne({ _id: id })); },
    async insert(c, doc) {
      const d = { _id: newId(), seq: nextSeq(), ...doc };
      await col(c).insertOne(d); return out(d);
    },
    async update(c, id, patch) {
      return out(await col(c).findOneAndUpdate({ _id: id }, { $set: patch }, { returnDocument: 'after' }));
    },
    async remove(c, id) { return (await col(c).deleteOne({ _id: id })).deletedCount > 0; },
    async removeWhere(c, filter) { await col(c).deleteMany(filter); },
    async upsert(c, filter, doc) {
      await col(c).updateOne(filter, { $set: doc, $setOnInsert: { _id: newId(), seq: nextSeq() } }, { upsert: true });
      return out(await col(c).findOne(filter));
    },
    async getSettings() { const d = await col('settings').findOne({ _id: 'main' }); return d ? (({ _id, ...r }) => r)(d) : {}; },
    async saveSettings(s) { await col('settings').replaceOne({ _id: 'main' }, { _id: 'main', ...s }, { upsert: true }); },
  };
}

async function openStore() {
  if (process.env.MONGODB_URI) return openMongo(process.env.MONGODB_URI, process.env.MONGODB_DB || 'bollywood_mania');
  return openLocal(path.join(__dirname, '..', 'data', 'db.json'));
}

module.exports = { openStore };
