/**
 * Transport-agnostic sync protocol. Works over anything that can send strings
 * and ArrayBuffers in order: a WebRTC DataChannel, a WebSocket, or an in-memory
 * pair in tests.
 *
 *   hello  → identity + signature over the channel binding
 *   approve (both sides, after the user compares the safety code)
 *   vv     → each side's version vector
 *   events → batches of missing events, then events-done
 *   media-want / media header + binary chunks
 *   finished (both) → session complete
 */

const EVENT_BATCH = 250;
const CHUNK = 48 * 1024;
const enc = new TextEncoder();

export function b64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
}

async function sign(privateKey, data) {
  return b64u(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(data))));
}

async function verify(publicJwk, data, sig) {
  try {
    const key = await crypto.subtle.importKey('jwk', publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(sig), enc.encode(data));
  } catch {
    return false;
  }
}

/** Six-digit code both screens show; equal codes mean nobody sits between the devices. */
export async function safetyCode(binding) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(binding)));
  const n = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  return String(n % 1_000_000).padStart(6, '0').replace(/(\d{3})(\d{3})/, '$1 $2');
}

export class SyncSession extends EventTarget {
  /**
   * @param {import('../data/store.js').MemoryStore} store
   * @param {{ send(data: string|ArrayBuffer): void|Promise<void>, close(): void }} channel
   * @param {string} binding  Value both ends agree on (e.g. sorted DTLS fingerprints).
   */
  constructor(store, channel, binding) {
    super();
    this.store = store;
    this.channel = channel;
    this.binding = binding;
    this.peer = null;
    this.trusted = false;
    this.localApproved = false;
    this.remoteApproved = false;
    this.state = 'handshake';
    this.stats = { sentEvents: 0, receivedEvents: 0, sentMedia: 0, receivedMedia: 0 };
    this.pendingMedia = null; // { hash, type, size, parts: [] }
    this.wanted = new Set();
    this.peerEventsDone = false;
    this.sentEventsDone = false;
    this.localFinished = false;
    this.remoteFinished = false;
    this.queue = Promise.resolve();
  }

  async start() {
    const id = this.store.identity;
    this.#send({
      t: 'hello',
      deviceId: id.deviceId,
      name: id.name,
      publicJwk: id.publicJwk,
      sig: await sign(id.privateKey, `memory-jar/v1|${this.binding}|${id.deviceId}`),
    });
  }

  /** Feed every incoming channel message here. Messages are processed strictly in order. */
  receive(data) {
    this.queue = this.queue.then(() => this.#handle(data)).catch((err) => this.#fail(err));
  }

  approve() {
    this.localApproved = true;
    this.#send({ t: 'approve' });
    this.#maybeBegin();
  }

  reject() {
    this.#send({ t: 'reject' });
    this.#fail(new Error('Pairing was declined on this device.'));
  }

  async #handle(data) {
    if (typeof data !== 'string') return this.#onChunk(new Uint8Array(data));
    const msg = JSON.parse(data);
    switch (msg.t) {
      case 'hello': return this.#onHello(msg);
      case 'approve':
        this.remoteApproved = true;
        return this.#maybeBegin();
      case 'reject': return this.#fail(new Error('The other device declined the connection.'));
      case 'vv': return this.#sendEvents(msg.vv);
      case 'events': {
        this.#requireSyncing();
        const n = await this.store.ingest(msg.events);
        this.stats.receivedEvents += n;
        return this.#progress();
      }
      case 'events-done':
        this.peerEventsDone = true;
        return this.#requestMedia();
      case 'media-want': return this.#sendMedia(msg.hashes);
      case 'media':
        this.#requireSyncing();
        this.pendingMedia = { hash: msg.hash, type: msg.type, size: msg.size, parts: [], received: 0 };
        if (msg.size === 0) return this.#finishMedia();
        return;
      case 'finished':
        this.remoteFinished = true;
        return this.#maybeComplete();
      default:
        return undefined; // ignore unknown messages for forward compatibility
    }
  }

  async #onHello(msg) {
    if (this.peer) return;
    if (typeof msg.deviceId !== 'string' || !msg.publicJwk || !msg.sig) throw new Error('Malformed hello');
    if (msg.deviceId === this.store.deviceId) throw new Error('A device cannot pair with itself.');
    const ok = await verify(msg.publicJwk, `memory-jar/v1|${this.binding}|${msg.deviceId}`, msg.sig);
    if (!ok) throw new Error('The other device failed its identity check.');

    const known = (await this.store.devices()).find((d) => d.id === msg.deviceId);
    // A previously paired device proves it holds the same key; no re-approval needed.
    this.trusted = !!known && JSON.stringify(known.publicJwk) === JSON.stringify(msg.publicJwk);
    this.peer = { id: msg.deviceId, name: String(msg.name || 'Device').slice(0, 40), publicJwk: msg.publicJwk, known };
    this.code = await safetyCode(this.binding);
    this.dispatchEvent(new CustomEvent('peer', { detail: { peer: this.peer, trusted: this.trusted, code: this.code } }));
    if (this.trusted) this.approve();
  }

  async #maybeBegin() {
    if (!(this.localApproved && this.remoteApproved && this.peer) || this.state !== 'handshake') return;
    this.state = 'syncing';
    const prev = this.peer.known;
    await this.store.saveDevice({
      id: this.peer.id,
      name: this.peer.name,
      publicJwk: this.peer.publicJwk,
      pairedAt: prev?.pairedAt || Date.now(),
      lastSync: prev?.lastSync || null,
      history: prev?.history || [],
    });
    this.#progress();
    this.#send({ t: 'vv', vv: await this.store.versionVector() });
  }

  async #sendEvents(peerVv) {
    this.#requireSyncing();
    const missing = await this.store.eventsMissingFor(peerVv || {});
    for (let i = 0; i < missing.length; i += EVENT_BATCH) {
      this.#send({ t: 'events', events: missing.slice(i, i + EVENT_BATCH) });
      await this.#drain();
    }
    this.stats.sentEvents += missing.length;
    this.#send({ t: 'events-done' });
    this.sentEventsDone = true;
    this.#progress();
    this.#maybeFinish();
  }

  async #requestMedia() {
    const missing = await this.store.missingMedia();
    for (const h of missing) this.wanted.add(h);
    this.#send({ t: 'media-want', hashes: missing });
    this.#maybeFinish();
  }

  async #sendMedia(hashes) {
    this.#requireSyncing();
    for (const hash of (hashes || []).slice(0, 10_000)) {
      const rec = await this.store.getMedia(hash);
      const bytes = rec ? new Uint8Array(await rec.blob.arrayBuffer()) : new Uint8Array();
      this.#send({ t: 'media', hash, type: rec?.type || '', size: bytes.length });
      for (let o = 0; o < bytes.length; o += CHUNK) {
        await this.channel.send(bytes.slice(o, o + CHUNK).buffer);
        await this.#drain();
      }
      if (rec) this.stats.sentMedia++;
      this.#progress();
    }
  }

  async #onChunk(chunk) {
    const p = this.pendingMedia;
    if (!p) throw new Error('Unexpected binary data');
    p.parts.push(chunk);
    p.received += chunk.length;
    if (p.received > p.size) throw new Error('Media transfer overflow');
    if (p.received === p.size) await this.#finishMedia();
  }

  async #finishMedia() {
    const p = this.pendingMedia;
    this.pendingMedia = null;
    if (p.size > 0 && this.wanted.has(p.hash)) {
      const bytes = new Uint8Array(p.size);
      let o = 0;
      for (const part of p.parts) {
        bytes.set(part, o);
        o += part.length;
      }
      await this.store.putMediaVerified(p.hash, p.type, bytes);
      this.stats.receivedMedia++;
      this.store.dispatchEvent(new CustomEvent('change', { detail: { local: false, media: p.hash } }));
    }
    this.wanted.delete(p.hash);
    this.#progress();
    this.#maybeFinish();
  }

  #maybeFinish() {
    if (this.localFinished || !this.sentEventsDone || !this.peerEventsDone || this.wanted.size) return;
    // We still have to have asked (media-want sent) before we can be finished.
    this.localFinished = true;
    this.#send({ t: 'finished' });
    this.#maybeComplete();
  }

  async #maybeComplete() {
    if (!(this.localFinished && this.remoteFinished) || this.state === 'done') return;
    this.state = 'done';
    const dev = (await this.store.devices()).find((d) => d.id === this.peer.id);
    if (dev) {
      const entry = { at: Date.now(), ...this.stats };
      await this.store.saveDevice({ ...dev, lastSync: entry.at, history: [entry, ...(dev.history || [])].slice(0, 20) });
    }
    this.dispatchEvent(new CustomEvent('done', { detail: { ...this.stats } }));
  }

  #requireSyncing() {
    if (this.state !== 'syncing' && this.state !== 'done') throw new Error('Peer sent data before pairing was approved.');
  }

  #progress() {
    this.dispatchEvent(new CustomEvent('progress', { detail: { ...this.stats, state: this.state } }));
  }

  #send(obj) {
    return this.channel.send(JSON.stringify(obj));
  }

  async #drain() {
    if (this.channel.drain) await this.channel.drain();
  }

  #fail(err) {
    if (this.state === 'failed') return;
    this.state = 'failed';
    this.dispatchEvent(new CustomEvent('error', { detail: err }));
    try {
      this.channel.close();
    } catch { /* already closed */ }
  }
}
