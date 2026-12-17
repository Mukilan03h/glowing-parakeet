/**
 * Minimal promise wrapper over IndexedDB. All Memory Jar data lives here, on the device.
 */
const DB_NAME = 'memory-jar';
const DB_VERSION = 1;

export const STORES = {
  entities: 'entities', // materialized CRDT state, keyPath id
  events: 'events', // append-only change log, keyPath id
  media: 'media', // content-addressed blobs, keyPath hash
  meta: 'meta', // key/value: identity, clock, settings
  devices: 'devices', // paired peers, keyPath id
};

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function openDb(name = DB_NAME) {
  const open = indexedDB.open(name, DB_VERSION);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains(STORES.entities)) db.createObjectStore(STORES.entities, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(STORES.events)) {
      const ev = db.createObjectStore(STORES.events, { keyPath: 'id' });
      ev.createIndex('device', 'device');
    }
    if (!db.objectStoreNames.contains(STORES.media)) db.createObjectStore(STORES.media, { keyPath: 'hash' });
    if (!db.objectStoreNames.contains(STORES.meta)) db.createObjectStore(STORES.meta);
    if (!db.objectStoreNames.contains(STORES.devices)) db.createObjectStore(STORES.devices, { keyPath: 'id' });
  };
  const db = await req(open);
  return new Db(db);
}

export class Db {
  constructor(idb) {
    this.idb = idb;
  }

  async get(store, key) {
    return req(this.idb.transaction(store).objectStore(store).get(key));
  }

  async getAll(store) {
    return req(this.idb.transaction(store).objectStore(store).getAll());
  }

  async getAllKeys(store) {
    return req(this.idb.transaction(store).objectStore(store).getAllKeys());
  }

  async put(store, value, key) {
    const tx = this.idb.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    return done(tx);
  }

  async delete(store, key) {
    const tx = this.idb.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    return done(tx);
  }

  async clear(store) {
    const tx = this.idb.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    return done(tx);
  }

  /** Run fn(storesByName) inside one readwrite transaction across several stores. */
  async tx(storeNames, fn) {
    const tx = this.idb.transaction(storeNames, 'readwrite');
    const stores = Object.fromEntries(storeNames.map((n) => [n, tx.objectStore(n)]));
    const result = await fn(stores, tx);
    await done(tx);
    return result;
  }
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export { req };
