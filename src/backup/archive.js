import { zip, unzip, strToU8, strFromU8 } from 'fflate';
import { sha256Hex } from '../data/store.js';
import { validateEvent } from '../data/crdt.js';

export const FORMAT = 'memory-jar-backup';
export const SCHEMA = 1;
const ROOT = 'memory-jar/';
const LIMITS = { maxFiles: 50_000, maxTotalBytes: 2 * 1024 ** 3, maxJsonBytes: 256 * 1024 ** 2 };
const PBKDF2_ITERATIONS = 600_000;

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/webm': 'webm', 'audio/mp4': 'm4a' };

const zipAsync = (files, opts) => new Promise((res, rej) => zip(files, opts, (e, d) => (e ? rej(e) : res(d))));
const unzipAsync = (data, opts) => new Promise((res, rej) => unzip(data, opts, (e, d) => (e ? rej(e) : res(d))));

/**
 * Build a backup ZIP.
 * @param {import('../data/store.js').MemoryStore} store
 * @param {{years?: number[], ids?: string[], includeMedia?: boolean, password?: string}} opts
 */
export async function exportArchive(store, { years, ids, includeMedia = true, password } = {}) {
  let memories = store.memories();
  if (years?.length) memories = memories.filter((m) => years.includes(Number(m.date?.slice(0, 4))));
  if (ids?.length) memories = memories.filter((m) => ids.includes(m.id));
  const keep = new Set(memories.map((m) => m.id));
  const filtered = !!(years?.length || ids?.length);

  // Full exports carry every event (incl. tombstones) so a restore keeps deletions.
  let events = await store.allEvents();
  if (filtered) events = events.filter((e) => keep.has(e.entityId));
  if (!includeMedia) {
    events = events.map((e) => (e.changes && 'photo' in e.changes ? { ...e, changes: { ...e.changes, photo: null } } : e));
    memories = memories.map((m) => ({ ...m, photo: null }));
  }

  const files = {};
  const add = (path, bytes) => (files[ROOT + path] = bytes);
  const json = (v) => strToU8(JSON.stringify(v, null, 2));

  const yearCounts = {};
  for (const m of memories) {
    const y = m.date?.slice(0, 4) || 'undated';
    yearCounts[y] = (yearCounts[y] || 0) + 1;
  }

  let mediaCount = 0;
  if (includeMedia) {
    for (const hash of new Set(memories.map((m) => m.photo).filter(Boolean))) {
      const rec = await store.getMedia(hash);
      if (!rec) continue;
      add(`media/photos/${hash}.${EXT[rec.type] || 'bin'}`, new Uint8Array(await rec.blob.arrayBuffer()));
      mediaCount++;
    }
  }

  add('database/events.json', json(events));
  add('database/memories.json', json(memories));
  add('database/jars.json', json(Object.entries(yearCounts).map(([year, count]) => ({ year, count }))));
  add('database/settings.json', json({ deviceName: store.identity.name }));

  const manifest = {
    format: FORMAT,
    schema: SCHEMA,
    app: 'Memory Jar',
    createdAt: new Date().toISOString(),
    device: { id: store.deviceId, name: store.identity.name },
    scope: filtered ? 'partial' : 'full',
    counts: { memories: memories.length, events: events.length, media: mediaCount, years: yearCounts },
  };
  add('manifest.json', json(manifest));

  const checksums = {};
  for (const [path, bytes] of Object.entries(files)) checksums[path.slice(ROOT.length)] = await sha256Hex(bytes);
  add('checksums.json', json(checksums));

  // Media is already compressed; storing it avoids wasting CPU on phones.
  const opts = Object.fromEntries(Object.keys(files).map((p) => [p, p.includes('/media/') ? { level: 0 } : { level: 6 }]));
  const inner = await zipAsync(Object.fromEntries(Object.entries(files).map(([p, b]) => [p, [b, opts[p]]])), {});
  if (!password) return { bytes: inner, manifest };

  const encrypted = await encrypt(inner, password);
  const outer = await zipAsync({
    [ROOT + 'manifest.json']: json({ format: FORMAT, schema: SCHEMA, encrypted: true, createdAt: manifest.createdAt, ...encrypted.params }),
    [ROOT + 'payload.bin']: [encrypted.ciphertext, { level: 0 }],
  }, {});
  return { bytes: outer, manifest: { ...manifest, encrypted: true } };
}

/** Parse, validate and (optionally) decrypt an archive. Returns a preview + payload. */
export async function readArchive(bytes, password) {
  let files = await safeUnzip(bytes);
  let manifest = parseJson(files, 'manifest.json');
  if (manifest.format !== FORMAT) throw new Error('This file is not a Memory Jar backup.');
  if (manifest.schema > SCHEMA) throw new Error('This backup was made by a newer version of Memory Jar.');

  if (manifest.encrypted) {
    if (!password) {
      const err = new Error('This backup is encrypted. Enter its password.');
      err.needsPassword = true;
      throw err;
    }
    const inner = await decrypt(files[ROOT + 'payload.bin'], password, manifest);
    files = await safeUnzip(inner);
    manifest = parseJson(files, 'manifest.json');
  }

  const checksums = parseJson(files, 'checksums.json');
  for (const [path, bytesOf] of Object.entries(files)) {
    const rel = path.slice(ROOT.length);
    if (rel === 'checksums.json' || rel.endsWith('/')) continue;
    if (!checksums[rel]) throw new Error(`Unexpected file in backup: ${rel}`);
    if ((await sha256Hex(bytesOf)) !== checksums[rel]) throw new Error(`Backup is damaged: ${rel} failed its checksum.`);
  }
  for (const rel of Object.keys(checksums)) if (!files[ROOT + rel]) throw new Error(`Backup is incomplete: ${rel} is missing.`);

  const events = parseJson(files, 'database/events.json');
  if (!Array.isArray(events)) throw new Error('Backup events are malformed.');
  const invalid = events.filter((e) => !validateEvent(e)).length;

  const media = [];
  for (const [path, b] of Object.entries(files)) {
    const m = path.match(/^memory-jar\/media\/photos\/([0-9a-f]{64})\.(\w+)$/);
    if (!m) continue;
    const type = Object.entries(EXT).find(([, ext]) => ext === m[2])?.[0] || 'application/octet-stream';
    media.push({ hash: m[1], type, bytes: b });
  }
  return { manifest, events, media, invalid };
}

/** Apply a parsed archive. mode: 'merge' keeps current data; 'restore' replaces it. */
export async function applyArchive(store, parsed, mode = 'merge') {
  if (mode === 'restore') await store.wipeContent();
  for (const m of parsed.media) await store.putMediaVerified(m.hash, m.type, m.bytes);
  const added = await store.ingest(parsed.events);
  return { added, media: parsed.media.length };
}

// ---------- helpers ----------

function safePath(path) {
  if (!path.startsWith(ROOT)) return false;
  if (path.includes('\\') || path.includes('\0')) return false;
  return !path.split('/').some((seg) => seg === '..' || seg === '.');
}

async function safeUnzip(bytes) {
  let count = 0;
  let total = 0;
  let rejected = null;
  const files = await unzipAsync(bytes, {
    filter(info) {
      count++;
      total += info.originalSize;
      if (!safePath(info.name)) rejected = `Unsafe path in archive: ${info.name}`;
      else if (count > LIMITS.maxFiles) rejected = 'Archive contains too many files.';
      else if (total > LIMITS.maxTotalBytes) rejected = 'Archive is too large to import on this device.';
      return !rejected;
    },
  });
  if (rejected) throw new Error(rejected);
  return files;
}

function parseJson(files, rel) {
  const b = files[ROOT + rel];
  if (!b) throw new Error(`Backup is missing ${rel}.`);
  if (b.length > LIMITS.maxJsonBytes) throw new Error(`${rel} is too large.`);
  try {
    return JSON.parse(strFromU8(b));
  } catch {
    throw new Error(`${rel} is not valid JSON.`);
  }
}

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', strToU8(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encrypt(plain, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  return { ciphertext, params: { cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: b64(salt), iv: b64(iv) } };
}

async function decrypt(cipher, password, params) {
  if (!cipher) throw new Error('Encrypted payload is missing.');
  if (params.cipher !== 'AES-256-GCM' || params.kdf !== 'PBKDF2-SHA256') throw new Error('Unsupported encryption format.');
  const iterations = Math.min(Math.max(Number(params.iterations) || 0, 100_000), 5_000_000);
  const key = await deriveKey(password, unb64(params.salt), iterations);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(params.iv) }, key, cipher));
  } catch {
    const err = new Error('Wrong password, or the backup was modified.');
    err.needsPassword = true;
    throw err;
  }
}
