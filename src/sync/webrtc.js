import { deflateSync, inflateSync, strToU8, strFromU8 } from 'fflate';
import { b64u, unb64u } from './protocol.js';

/**
 * Serverless WebRTC: the offer and answer travel as QR codes (or copied text),
 * and ICE uses host candidates only — no STUN, no TURN, no signaling server.
 * Devices therefore connect only when they can reach each other directly
 * (same Wi-Fi or a phone hotspot), which is exactly the privacy promise.
 */
const PREFIX = 'MJ1.';
const INVITE_TTL_MS = 10 * 60 * 1000;
const RTC_CONFIG = { iceServers: [], iceCandidatePoolSize: 0 };

export function rtcSupported() {
  return typeof RTCPeerConnection !== 'undefined';
}

function encode(obj) {
  return PREFIX + b64u(deflateSync(strToU8(JSON.stringify(obj)), { level: 9 }));
}

export function decodeCode(text) {
  const clean = String(text || '').trim().replace(/\s+/g, '');
  if (!clean.startsWith(PREFIX)) throw new Error('That is not a Memory Jar pairing code.');
  let obj;
  try {
    obj = JSON.parse(strFromU8(inflateSync(unb64u(clean.slice(PREFIX.length)))));
  } catch {
    throw new Error('The pairing code is damaged. Try scanning again.');
  }
  if (!obj || !['offer', 'answer'].includes(obj.k) || typeof obj.sdp !== 'string') throw new Error('Unrecognised pairing code.');
  if (obj.exp && Date.now() > obj.exp) throw new Error('This pairing code has expired. Create a new one.');
  return obj;
}

/** Drop SDP lines a data-channel-only session does not need, to keep QR codes small. */
function slimSdp(sdp) {
  return sdp
    .split('\r\n')
    .filter((l) => l && !/^a=(extmap|msid-semantic|ice-options:trickle$)/.test(l))
    .join('\r\n') + '\r\n';
}

function fingerprint(sdp) {
  return (sdp.match(/a=fingerprint:\S+ (\S+)/) || [])[1] || '';
}

function waitForIce(pc, timeout = 4000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, timeout);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(t);
        resolve();
      }
    });
  });
}

/** Wrap a DataChannel into the minimal channel interface SyncSession needs. */
function wrapChannel(dc, pc) {
  dc.binaryType = 'arraybuffer';
  dc.bufferedAmountLowThreshold = 256 * 1024;
  return {
    dc,
    send: (data) => dc.send(data),
    drain: () => (dc.bufferedAmount < 1024 * 1024
      ? Promise.resolve()
      : new Promise((r) => dc.addEventListener('bufferedamountlow', r, { once: true }))),
    close: () => {
      try { dc.close(); } catch { /* noop */ }
      try { pc.close(); } catch { /* noop */ }
    },
  };
}

function openChannel(pc, dc) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Could not reach the other device. Make sure both are on the same Wi-Fi or hotspot.')), 30000);
    const ready = () => {
      clearTimeout(t);
      resolve(wrapChannel(dc, pc));
    };
    if (dc.readyState === 'open') ready();
    else dc.addEventListener('open', ready, { once: true });
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed') {
        clearTimeout(t);
        reject(new Error('Direct connection failed. The devices may be on different networks.'));
      }
    });
  });
}

/** Device A: create an invitation (offer) to show as a QR code. */
export async function createInvite(store) {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const dc = pc.createDataChannel('memory-jar', { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await waitForIce(pc);
  const sdp = slimSdp(pc.localDescription.sdp);
  const code = encode({ k: 'offer', sdp, n: store.identity.name, exp: Date.now() + INVITE_TTL_MS, nonce: b64u(crypto.getRandomValues(new Uint8Array(8))) });

  return {
    code,
    expiresAt: Date.now() + INVITE_TTL_MS,
    /** Feed the answer code scanned from device B. Resolves once the channel opens. */
    async accept(answerText) {
      const answer = decodeCode(answerText);
      if (answer.k !== 'answer') throw new Error('Scan the code shown on the other device after it joined.');
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      const channel = await openChannel(pc, dc);
      return { channel, binding: [fingerprint(sdp), fingerprint(answer.sdp)].sort().join('|') };
    },
    cancel: () => pc.close(),
  };
}

/** Device B: answer an invitation. Returns the answer code to show back to A. */
export async function joinInvite(store, offerText) {
  const offer = decodeCode(offerText);
  if (offer.k !== 'offer') throw new Error('Scan the invitation code from the other device.');
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const dcPromise = new Promise((resolve) => pc.addEventListener('datachannel', (e) => resolve(e.channel), { once: true }));
  await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitForIce(pc);
  const sdp = slimSdp(pc.localDescription.sdp);
  return {
    code: encode({ k: 'answer', sdp, n: store.identity.name }),
    peerName: offer.n,
    async connected() {
      const dc = await Promise.race([
        dcPromise,
        new Promise((_, rej) => setTimeout(() => rej(new Error('The other device did not connect. Check that it scanned this code.')), 120000)),
      ]);
      const channel = await openChannel(pc, dc);
      return { channel, binding: [fingerprint(offer.sdp), fingerprint(sdp)].sort().join('|') };
    },
    cancel: () => pc.close(),
  };
}
