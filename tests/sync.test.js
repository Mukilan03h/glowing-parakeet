import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/data/store.js';
import { SyncSession } from '../src/sync/protocol.js';
import { exportArchive, readArchive, applyArchive } from '../src/backup/archive.js';

let n = 0;
const open = () => MemoryStore.open(`test-${process.pid}-${n++}`);

function pair() {
  const a = { peer: null, closed: false };
  const b = { peer: null, closed: false };
  const mk = (self, other) => ({
    send(data) { const copy = typeof data === 'string' ? data : data.slice(0); setTimeout(() => other.session.receive(copy), 0); },
    close() { self.closed = true; },
  });
  return { a, b, chA: mk(a, b), chB: mk(b, a) };
}

async function sync(storeA, storeB, { approve = true } = {}) {
  const { a, b, chA, chB } = pair();
  a.session = new SyncSession(storeA, chA, 'fpA|fpB');
  b.session = new SyncSession(storeB, chB, 'fpA|fpB');
  const codes = [];
  for (const s of [a.session, b.session]) {
    s.addEventListener('peer', (e) => { codes.push(e.detail.code); if (approve && !e.detail.trusted) s.approve(); });
  }
  const done = Promise.all([a.session, b.session].map((s) => new Promise((res, rej) => {
    s.addEventListener('done', (e) => res(e.detail));
    s.addEventListener('error', (e) => rej(e.detail));
  })));
  await a.session.start();
  await b.session.start();
  const stats = await done;
  return { stats, codes, a: a.session, b: b.session };
}

test('two devices converge, including photos, edits and deletions', async () => {
  const A = await open();
  const B = await open();
  const photo = new Blob([new Uint8Array(200_000).map((_, i) => i % 251)], { type: 'image/jpeg' });
  const hash = await A.putMedia(photo);
  const m1 = await A.createMemory({ text: 'Birthday', date: '2026-03-02', mood: 'joy', photo: hash });
  const m2 = await A.createMemory({ text: 'To delete', date: '2026-04-01', mood: 'calm' });
  await B.createMemory({ text: 'From B', date: '2025-12-31', mood: 'love' });

  const first = await sync(A, B);
  assert.equal(first.codes[0], first.codes[1], 'both screens show the same safety code');
  assert.equal(B.memories().length, 3);
  assert.equal((await B.getMedia(hash)).size, photo.size);

  // Concurrent edits on different fields + a deletion.
  await A.updateMemory(m1, { text: 'Amazing birthday' });
  await B.updateMemory(m1, { mood: 'love' });
  await B.deleteMemory(m2);
  const second = await sync(A, B);
  assert.equal(second.a.trusted, true, 'paired devices reconnect without re-approval');

  for (const s of [A, B]) {
    const m = s.get(m1);
    assert.equal(m.text, 'Amazing birthday');
    assert.equal(m.mood, 'love');
    assert.equal(s.get(m2), null);
    assert.equal(s.memories().length, 2);
  }
  const devA = await A.devices();
  assert.equal(devA.length, 1);
  assert.ok(devA[0].lastSync);
});

test('identity signatures bound to a different channel are rejected', async () => {
  const A = await open();
  const B = await open();
  const { a, b, chA, chB } = pair();
  a.session = new SyncSession(A, chA, 'fpA|fpB');
  b.session = new SyncSession(B, chB, 'fpX|fpY'); // MITM: bindings differ
  const err = new Promise((res) => a.session.addEventListener('error', (e) => res(e.detail)));
  await a.session.start();
  await b.session.start();
  assert.match((await err).message, /identity check/);
});

test('backup round-trip with encryption, merge and restore', async () => {
  const A = await open();
  const hash = await A.putMedia(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }));
  const id = await A.createMemory({ text: 'Trip', date: '2024-07-10', mood: 'proud', photo: hash, tags: ['travel'] });
  await A.createMemory({ text: 'Gone', date: '2025-01-01', mood: 'calm' }).then((x) => A.deleteMemory(x));

  const { bytes } = await exportArchive(A, { password: 'correct horse' });
  await assert.rejects(readArchive(bytes), /encrypted/);
  await assert.rejects(readArchive(bytes, 'wrong'), /Wrong password/);
  const parsed = await readArchive(bytes, 'correct horse');
  assert.equal(parsed.manifest.counts.memories, 1);

  const C = await open();
  await C.createMemory({ text: 'Existing', date: '2026-01-01', mood: 'joy' });
  await applyArchive(C, parsed, 'merge');
  assert.equal(C.memories().length, 2);
  assert.deepEqual(C.get(id).tags, ['travel']);
  assert.equal((await C.getMedia(hash)).size, 4);

  await applyArchive(C, parsed, 'restore');
  assert.equal(C.memories().length, 1);
});

test('tampered archives are refused', async () => {
  const A = await open();
  await A.createMemory({ text: 'x', date: '2026-01-01', mood: 'joy' });
  const { bytes } = await exportArchive(A, {});
  const { unzipSync, zipSync, strToU8 } = await import('fflate');
  const files = unzipSync(bytes);
  files['memory-jar/database/events.json'] = strToU8('[]');
  await assert.rejects(readArchive(zipSync(files)), /checksum/);
  const evil = unzipSync(bytes);
  evil['memory-jar/../evil.txt'] = strToU8('x');
  await assert.rejects(readArchive(zipSync(evil)), /Unsafe path/);
});
