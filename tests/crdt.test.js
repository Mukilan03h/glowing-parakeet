import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, isAlive, materialize, tickHlc, receiveHlc, versionVector, missingFor, validateEvent } from '../src/data/crdt.js';

const ev = (device, seq, hlc, op, changes, entityId = 'm1') => ({ id: `${device}:${seq}`, device, seq, hlc, kind: 'memory', entityId, op, changes });

test('HLC is monotonic even when the wall clock goes backwards', () => {
  const a = tickHlc(null, 'A', 1000);
  const b = tickHlc(a, 'A', 500);
  assert.ok(b > a);
  const c = receiveHlc(b, tickHlc(null, 'B', 9000), 'A', 600);
  assert.ok(c > b && c.startsWith('000000000009000'));
});

test('concurrent edits to different fields both survive, in any order', () => {
  const create = ev('A', 1, tickHlc(null, 'A', 1), 'put', { text: 'Birthday', photo: null });
  const editA = ev('A', 2, tickHlc(null, 'A', 10), 'put', { text: 'Amazing birthday' });
  const editB = ev('B', 1, tickHlc(null, 'B', 11), 'put', { photo: 'hash1' });
  const one = [create, editA, editB].reduce(applyEvent, null);
  const two = [editB, create, editA].reduce(applyEvent, null);
  assert.deepEqual(materialize(one), materialize(two));
  assert.equal(materialize(one).text, 'Amazing birthday');
  assert.equal(materialize(one).photo, 'hash1');
});

test('same field: later HLC wins deterministically', () => {
  const x = ev('A', 1, tickHlc(null, 'A', 5), 'put', { text: 'A' });
  const y = ev('B', 1, tickHlc(null, 'B', 5), 'put', { text: 'B' });
  assert.equal(materialize([x, y].reduce(applyEvent, null)).text, 'B');
  assert.equal(materialize([y, x].reduce(applyEvent, null)).text, 'B');
});

test('deletion is final, even against late or stale edits', () => {
  const c = ev('A', 1, tickHlc(null, 'A', 1), 'put', { text: 'x' });
  const d = ev('A', 2, tickHlc(null, 'A', 2), 'delete');
  const late = ev('B', 1, tickHlc(null, 'B', 99), 'put', { text: 'y' });
  assert.equal(isAlive([c, d, late].reduce(applyEvent, null)), false);
  assert.equal(isAlive([late, d, c].reduce(applyEvent, null)), false);
});

test('version vectors only count contiguous sequences', () => {
  const es = [ev('A', 1, 'h', 'delete'), ev('A', 2, 'h', 'delete'), ev('A', 4, 'h', 'delete'), ev('B', 1, 'h', 'delete')];
  assert.deepEqual(versionVector(es), { A: 2, B: 1 });
  assert.deepEqual(missingFor(es, { A: 2 }).map((e) => e.id).sort(), ['A:4', 'B:1']);
});

test('validateEvent rejects forged ids and unknown fields', () => {
  const ok = ev('A', 1, tickHlc(null, 'A', 1), 'put', { text: 'x' });
  assert.ok(validateEvent(ok));
  assert.ok(!validateEvent({ ...ok, id: 'A:2' }));
  assert.ok(!validateEvent({ ...ok, changes: { __proto__x: 1 } }));
  assert.ok(!validateEvent({ ...ok, op: 'drop' }));
});
