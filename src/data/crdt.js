/**
 * Pure, platform-independent sync primitives for Memory Jar.
 *
 * - Hybrid Logical Clocks (HLC) give a total order that tolerates skewed device clocks.
 * - Every change is an immutable event identified by `${deviceId}:${seq}`.
 * - Entities merge per field (last-writer-wins by HLC), so concurrent edits of
 *   different fields on different devices both survive.
 * - Deletions are tombstones and win over any edit that is not causally later,
 *   so an old device can never resurrect a deleted memory.
 *
 * Nothing in here touches IndexedDB, the DOM or the network, so it is unit-tested
 * in Node and could be shared verbatim with a native (SQLite) client.
 */

const WALL_DIGITS = 15;
const COUNTER_DIGITS = 6;

/** Encode an HLC so that plain string comparison gives causal/total order. */
export function encodeHlc({ wall, counter, device }) {
  return `${String(wall).padStart(WALL_DIGITS, '0')}-${String(counter).padStart(COUNTER_DIGITS, '0')}-${device}`;
}

export function decodeHlc(str) {
  const [wall, counter, ...rest] = str.split('-');
  return { wall: Number(wall), counter: Number(counter), device: rest.join('-') };
}

/** Advance the local clock for a local event. */
export function tickHlc(lastStr, device, now = Date.now()) {
  const last = lastStr ? decodeHlc(lastStr) : { wall: 0, counter: 0 };
  if (now > last.wall) return encodeHlc({ wall: now, counter: 0, device });
  return encodeHlc({ wall: last.wall, counter: last.counter + 1, device });
}

/** Merge a remote clock into the local clock (on receive). */
export function receiveHlc(lastStr, remoteStr, device, now = Date.now()) {
  const last = lastStr ? decodeHlc(lastStr) : { wall: 0, counter: 0 };
  const remote = decodeHlc(remoteStr);
  const wall = Math.max(now, last.wall, remote.wall);
  let counter = 0;
  if (wall === last.wall && wall === remote.wall) counter = Math.max(last.counter, remote.counter) + 1;
  else if (wall === last.wall) counter = last.counter + 1;
  else if (wall === remote.wall) counter = remote.counter + 1;
  return encodeHlc({ wall, counter, device });
}

export const MEMORY_FIELDS = ['text', 'date', 'mood', 'tags', 'photo', 'jar'];

/**
 * Apply one event to an entity state and return the new state (never mutates).
 * Entity state: { id, kind, fields: { name: { v, t } }, deleted: hlc|null, created: hlc }
 */
export function applyEvent(entity, event) {
  const base = entity
    ? { ...entity, fields: { ...entity.fields } }
    : { id: event.entityId, kind: event.kind, fields: {}, deleted: null, created: event.hlc };

  if (event.hlc < base.created) base.created = event.hlc;

  if (event.op === 'delete') {
    if (!base.deleted || event.hlc > base.deleted) base.deleted = event.hlc;
    return base;
  }

  if (event.op === 'put') {
    for (const [name, value] of Object.entries(event.changes || {})) {
      const current = base.fields[name];
      if (!current || event.hlc > current.t) base.fields[name] = { v: value, t: event.hlc };
    }
    return base;
  }

  throw new Error(`Unknown op ${event.op}`);
}

/** Deletion is final: once tombstoned, no edit (earlier, concurrent or late) revives it. */
export function isAlive(entity) {
  return !!entity && !entity.deleted;
}

/** Flatten an entity into a plain record for the UI. */
export function materialize(entity) {
  const out = { id: entity.id, kind: entity.kind, createdAt: decodeHlc(entity.created).wall };
  for (const [k, f] of Object.entries(entity.fields)) out[k] = f.v;
  let updated = entity.created;
  for (const f of Object.values(entity.fields)) if (f.t > updated) updated = f.t;
  out.updatedAt = decodeHlc(updated).wall;
  return out;
}

/** { deviceId: highestContiguousSeq } from a list of events. */
export function versionVector(events) {
  const byDevice = new Map();
  for (const e of events) {
    if (!byDevice.has(e.device)) byDevice.set(e.device, new Set());
    byDevice.get(e.device).add(e.seq);
  }
  const vv = {};
  for (const [device, seqs] of byDevice) {
    let n = 0;
    while (seqs.has(n + 1)) n++;
    vv[device] = n;
  }
  return vv;
}

/** Events the peer is missing, given the peer's version vector. */
export function missingFor(events, peerVv) {
  return events
    .filter((e) => e.seq > (peerVv[e.device] || 0))
    .sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0));
}

/** Basic structural validation for events that arrive from a peer or a backup. */
export function validateEvent(e) {
  if (!e || typeof e !== 'object') return false;
  if (typeof e.id !== 'string' || typeof e.device !== 'string') return false;
  if (!Number.isInteger(e.seq) || e.seq < 1) return false;
  if (e.id !== `${e.device}:${e.seq}`) return false;
  if (typeof e.hlc !== 'string' || !/^\d{15}-\d{6}-.+$/.test(e.hlc)) return false;
  if (typeof e.entityId !== 'string' || !e.entityId) return false;
  if (!['memory', 'jar'].includes(e.kind)) return false;
  if (e.op === 'delete') return true;
  if (e.op !== 'put' || !e.changes || typeof e.changes !== 'object') return false;
  const allowed = new Set(MEMORY_FIELDS.concat(['name', 'color']));
  return Object.keys(e.changes).every((k) => allowed.has(k));
}
