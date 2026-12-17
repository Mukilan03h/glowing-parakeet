import { openDb, STORES } from './db.js';
import { applyEvent, isAlive, materialize, receiveHlc, tickHlc, validateEvent, versionVector, missingFor } from './crdt.js';

export const MOODS = {
  joy: { label: 'Joy', color: '#ffb547' },
  love: { label: 'Love', color: '#ff7aa8' },
  calm: { label: 'Calm', color: '#6fd3c7' },
  proud: { label: 'Proud', color: '#8c7bff' },
  grateful: { label: 'Grateful', color: '#9be15d' },
  nostalgic: { label: 'Nostalgic', color: '#5aa9ff' },
};

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function sha256Hex(data) {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function defaultDeviceName() {
  const ua = navigator.userAgent || '';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Mac/i.test(ua) ? 'Mac'
    : /Windows/i.test(ua) ? 'Windows' : /Linux/i.test(ua) ? 'Linux' : 'Device';
  const kind = /Mobi|Android|iPhone/i.test(ua) ? 'phone' : 'browser';
  return `${os} ${kind}`;
}

/**
 * Local-first memory store. Every mutation is recorded as an event first, then
 * folded into the materialized entity, inside a single IndexedDB transaction.
 */
export class MemoryStore extends EventTarget {
  static async open(dbName) {
    const store = new MemoryStore(await openDb(dbName));
    await store.#init();
    return store;
  }

  constructor(db) {
    super();
    this.db = db;
    this.entities = new Map();
  }

  async #init() {
    let identity = await this.db.get(STORES.meta, 'identity');
    if (!identity) {
      const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      identity = {
        deviceId: uuid().slice(0, 13).replace(/-/g, ''),
        name: defaultDeviceName(),
        createdAt: Date.now(),
        privateKey: keys.privateKey,
        publicJwk: await crypto.subtle.exportKey('jwk', keys.publicKey),
      };
      await this.db.put(STORES.meta, identity, 'identity');
    }
    this.identity = identity;
    this.seq = (await this.db.get(STORES.meta, 'seq')) || 0;
    this.hlc = (await this.db.get(STORES.meta, 'hlc')) || null;
    for (const e of await this.db.getAll(STORES.entities)) this.entities.set(e.id, e);
  }

  get deviceId() {
    return this.identity.deviceId;
  }

  async setDeviceName(name) {
    this.identity = { ...this.identity, name: name.slice(0, 40) || defaultDeviceName() };
    await this.db.put(STORES.meta, this.identity, 'identity');
    this.#emit('identity');
  }

  /** All live memories, newest memory date first. */
  memories() {
    return [...this.entities.values()]
      .filter((e) => e.kind === 'memory' && isAlive(e))
      .map(materialize)
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
  }

  years() {
    const set = new Set(this.memories().map((m) => Number((m.date || '').slice(0, 4))).filter(Boolean));
    set.add(new Date().getFullYear());
    return [...set].sort((a, b) => b - a);
  }

  get(id) {
    const e = this.entities.get(id);
    return isAlive(e) ? materialize(e) : null;
  }

  async createMemory({ text, date, mood, tags = [], photo = null }) {
    const id = uuid();
    await this.#commit([{ kind: 'memory', entityId: id, op: 'put', changes: { text, date, mood, tags, photo } }]);
    return id;
  }

  async updateMemory(id, changes) {
    const current = this.get(id);
    if (!current) throw new Error('Memory not found');
    const diff = {};
    for (const [k, v] of Object.entries(changes)) {
      if (JSON.stringify(current[k]) !== JSON.stringify(v)) diff[k] = v;
    }
    if (Object.keys(diff).length) await this.#commit([{ kind: 'memory', entityId: id, op: 'put', changes: diff }]);
  }

  async deleteMemory(id) {
    await this.#commit([{ kind: 'memory', entityId: id, op: 'delete' }]);
  }

  async #commit(drafts) {
    const events = drafts.map((d) => {
      this.seq += 1;
      this.hlc = tickHlc(this.hlc, this.deviceId);
      return { ...d, id: `${this.deviceId}:${this.seq}`, device: this.deviceId, seq: this.seq, hlc: this.hlc };
    });
    await this.#persist(events);
    this.#emit('change', { local: true });
  }

  /** Fold events into entities and write events + entities + clock atomically. */
  async #persist(events) {
    const touched = new Map();
    for (const e of events) {
      const next = applyEvent(touched.get(e.entityId) || this.entities.get(e.entityId), e);
      touched.set(e.entityId, next);
    }
    await this.db.tx([STORES.events, STORES.entities, STORES.meta], (s) => {
      for (const e of events) s.events.put(e);
      for (const ent of touched.values()) s.entities.put(ent);
      s.meta.put(this.seq, 'seq');
      s.meta.put(this.hlc, 'hlc');
    });
    for (const [id, ent] of touched) this.entities.set(id, ent);
  }

  // ---------- Sync surface ----------

  async allEvents() {
    return this.db.getAll(STORES.events);
  }

  async versionVector() {
    return versionVector(await this.allEvents());
  }

  async eventsMissingFor(peerVv) {
    return missingFor(await this.allEvents(), peerVv);
  }

  /** Ingest events from a peer or a backup. Returns the number of new events applied. */
  async ingest(incoming) {
    const known = new Set(await this.db.getAllKeys(STORES.events));
    const fresh = [];
    for (const e of incoming) {
      if (!validateEvent(e)) continue;
      if (known.has(e.id)) continue; // duplicate delivery is a no-op
      known.add(e.id);
      fresh.push({
        id: e.id, device: e.device, seq: e.seq, hlc: e.hlc, kind: e.kind,
        entityId: e.entityId, op: e.op, ...(e.op === 'put' ? { changes: e.changes } : {}),
      });
    }
    if (!fresh.length) return 0;
    fresh.sort((a, b) => (a.hlc < b.hlc ? -1 : 1));
    // Restoring our own history from a backup must never let us reuse a sequence number.
    for (const e of fresh) if (e.device === this.deviceId && e.seq > this.seq) this.seq = e.seq;
    this.hlc = receiveHlc(this.hlc, fresh[fresh.length - 1].hlc, this.deviceId);
    await this.#persist(fresh);
    this.#emit('change', { local: false, count: fresh.length });
    return fresh.length;
  }

  // ---------- Media (content addressed) ----------

  async putMedia(blob) {
    const hash = await sha256Hex(blob);
    const existing = await this.db.get(STORES.media, hash);
    if (!existing) await this.db.put(STORES.media, { hash, type: blob.type || 'application/octet-stream', blob, size: blob.size });
    return hash;
  }

  async putMediaVerified(hash, type, bytes) {
    if ((await sha256Hex(bytes)) !== hash) throw new Error('Media checksum mismatch');
    const blob = new Blob([bytes], { type });
    await this.db.put(STORES.media, { hash, type, blob, size: blob.size });
  }

  async getMedia(hash) {
    return hash ? this.db.get(STORES.media, hash) : null;
  }

  async mediaHashes() {
    return this.db.getAllKeys(STORES.media);
  }

  /** Hashes referenced by live memories that are not stored locally. */
  async missingMedia() {
    const have = new Set(await this.mediaHashes());
    return [...new Set(this.memories().map((m) => m.photo).filter((h) => h && !have.has(h)))];
  }

  // ---------- Devices ----------

  async devices() {
    return this.db.getAll(STORES.devices);
  }

  async saveDevice(device) {
    await this.db.put(STORES.devices, device);
    this.#emit('devices');
  }

  async revokeDevice(id) {
    await this.db.delete(STORES.devices, id);
    this.#emit('devices');
  }

  async getSetting(key, fallback) {
    const v = await this.db.get(STORES.meta, `setting:${key}`);
    return v === undefined ? fallback : v;
  }

  async setSetting(key, value) {
    await this.db.put(STORES.meta, value, `setting:${key}`);
  }

  /** Wipe all memories, events and media (used by "restore", never silently). */
  async wipeContent() {
    await Promise.all([STORES.entities, STORES.events, STORES.media].map((s) => this.db.clear(s)));
    this.entities.clear();
    this.#emit('change', { local: true });
  }

  #emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
