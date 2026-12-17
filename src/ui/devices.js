import { $, html, raw, relativeTime } from './dom.js';
import { qrSvg, startScanner } from './qr.js';
import { createInvite, joinInvite, rtcSupported } from '../sync/webrtc.js';
import { SyncSession } from '../sync/protocol.js';

const PHONE = '<svg viewBox="0 0 24 24"><rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M11 18.5h2"/></svg>';
const LAPTOP = '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/></svg>';
const iconFor = (name = '') => (/phone|android|ios/i.test(name) ? PHONE : LAPTOP);

let cleanup = [];
function runCleanup() {
  cleanup.forEach((fn) => {
    try { fn(); } catch { /* ignore */ }
  });
  cleanup = [];
}

export async function openDevices(ctx) {
  runCleanup();
  const { store, openSheet } = ctx;
  const devices = (await store.devices()).sort((a, b) => (b.lastSync || 0) - (a.lastSync || 0));
  const el = openSheet('Devices & sync', html`
    <p class="muted">Devices sync directly with each other over the same Wi-Fi or hotspot. Nothing passes through a server.</p>
    <div class="device">
      <span class="dev-icon">${raw(iconFor(store.identity.name))}</span>
      <div class="grow"><input class="input" id="devName" value="${store.identity.name}" aria-label="This device's name" maxlength="40"><div class="meta">This device</div></div>
    </div>
    ${devices.map((d) => html`
      <div class="device">
        <span class="dev-icon">${raw(iconFor(d.name))}</span>
        <div class="grow"><div class="name">${d.name}</div><div class="meta">Last synced ${relativeTime(d.lastSync)}${d.history?.[0] ? ` · ↓${d.history[0].receivedEvents} ↑${d.history[0].sentEvents} changes` : ''}</div></div>
        <button class="btn small danger" data-revoke="${d.id}">Remove</button>
      </div>`)}
    ${devices.length ? '' : html`<p class="muted center">No paired devices yet.</p>`}
    ${rtcSupported() ? html`
      <div class="actions">
        <button class="btn primary" id="hostBtn">Show my code</button>
        <button class="btn" id="joinBtn">Scan a code</button>
      </div>
      <p class="muted" style="font-size:13px;margin-top:12px">On one device tap <b>Show my code</b>, on the other tap <b>Scan a code</b>. Paired devices reconnect the same way, without approving again.</p>`
    : html`<p class="note warn">This browser cannot make direct connections. Use Backup → Export and import the ZIP on the other device.</p>`}
  `, { onClose: runCleanup });

  $('#devName', el).addEventListener('change', (e) => store.setDeviceName(e.target.value.trim()));
  el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remove this device? It will need to be approved again to sync.')) return;
    await store.revokeDevice(b.dataset.revoke);
    openDevices(ctx);
  }));
  $('#hostBtn', el)?.addEventListener('click', () => hostFlow(ctx));
  $('#joinBtn', el)?.addEventListener('click', () => joinFlow(ctx));
}

function steps(n, of = 4) {
  return raw(`<div class="steps" aria-hidden="true">${Array.from({ length: of }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div>`);
}

function scanBlock(label) {
  return html`
    <div class="scanner"><video id="scanVideo" playsinline muted></video></div>
    <p class="muted center" id="scanMsg">${label}</p>
    <details class="paste"><summary>Paste the code instead</summary>
      <textarea class="input code-box" id="pasteCode" rows="4" placeholder="MJ1.…"></textarea>
      <button class="btn small block" id="pasteGo" style="margin-top:8px">Use this code</button>
    </details>`;
}

function codeBlock(code) {
  return html`
    <div class="qr">${raw(qrSvg(code))}</div>
    <details class="paste"><summary>Can't scan? Copy the code</summary>
      <textarea class="input code-box" readonly rows="4">${code}</textarea>
      <button class="btn small block" id="copyCode" style="margin-top:8px">Copy</button>
    </details>`;
}

function wireCopy(el, code, toast) {
  $('#copyCode', el)?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast('Code copied');
    } catch {
      toast('Select the text and copy it manually');
    }
  });
}

async function wireScan(el, onCode) {
  let handled = false;
  const handle = (text) => {
    if (handled) return;
    handled = true;
    stop();
    onCode(text);
  };
  const stop = await startScanner($('#scanVideo', el), handle, (err) => {
    const msg = $('#scanMsg', el);
    if (msg) msg.textContent = err.message;
    const d = $('details.paste', el);
    if (d) d.open = true;
  });
  cleanup.push(stop);
  $('#pasteGo', el).addEventListener('click', () => {
    const v = $('#pasteCode', el).value.trim();
    if (v) handle(v);
  });
}

/** Device A: show invitation QR, then scan B's reply. */
async function hostFlow(ctx) {
  const { store, openSheet, toast } = ctx;
  let el = openSheet('Connect a device', html`${steps(1)}<div class="spinner"></div><p class="muted center">Preparing a secure invitation…</p>`, { onClose: runCleanup });
  let invite;
  try {
    invite = await createInvite(store);
  } catch (e) {
    return failure(ctx, e);
  }
  cleanup.push(() => invite.cancel());
  el = openSheet('Connect a device', html`
    ${steps(1)}
    <p class="center"><b>1.</b> On your other device open <b>Sync → Scan a code</b> and scan this.</p>
    ${codeBlock(invite.code)}
    <p class="muted center" style="font-size:12px">Expires in 10 minutes. It contains connection details only, never memories.</p>
    <button class="btn primary block" id="nextBtn">The other device shows a code →</button>`, { onClose: runCleanup });
  wireCopy(el, invite.code, toast);
  $('#nextBtn', el).addEventListener('click', async () => {
    el = openSheet('Connect a device', html`${steps(2)}<p class="center"><b>2.</b> Scan the code now shown on the other device.</p>${scanBlock('Point the camera at the other screen')}`, { onClose: runCleanup });
    wireScan(el, async (answer) => {
      openSheet('Connecting…', html`${steps(3)}<div class="spinner"></div><p class="muted center">Connecting directly over your local network…</p>`, { onClose: runCleanup });
      try {
        const { channel, binding } = await invite.accept(answer);
        runSession(ctx, channel, binding);
      } catch (e) {
        failure(ctx, e);
      }
    });
  });
}

/** Device B: scan A's invitation, show reply QR, wait for the channel. */
async function joinFlow(ctx) {
  const { store, openSheet, toast } = ctx;
  const el = openSheet('Join a device', html`${steps(1)}<p class="center"><b>1.</b> Scan the code shown on your other device.</p>${scanBlock('Point the camera at the other screen')}`, { onClose: runCleanup });
  wireScan(el, async (offer) => {
    openSheet('Join a device', html`${steps(2)}<div class="spinner"></div>`, { onClose: runCleanup });
    let join;
    try {
      join = await joinInvite(store, offer);
    } catch (e) {
      return failure(ctx, e);
    }
    cleanup.push(() => join.cancel());
    const el2 = openSheet('Join a device', html`
      ${steps(2)}
      <p class="center"><b>2.</b> Now let <b>${join.peerName || 'the other device'}</b> scan this code.</p>
      ${codeBlock(join.code)}
      <div class="spinner"></div><p class="muted center">Waiting for the connection…</p>`, { onClose: runCleanup });
    wireCopy(el2, join.code, toast);
    try {
      const { channel, binding } = await join.connected();
      runSession(ctx, channel, binding);
    } catch (e) {
      failure(ctx, e);
    }
  });
}

function runSession(ctx, channel, binding) {
  const { store, openSheet, toast } = ctx;
  const session = new SyncSession(store, channel, binding);
  channel.dc.addEventListener('message', (e) => session.receive(e.data));
  channel.dc.addEventListener('close', () => {
    if (session.state !== 'done' && session.state !== 'failed') session.dispatchEvent(new CustomEvent('error', { detail: new Error('The connection closed before sync finished.') }));
  });
  cleanup.push(() => channel.close());

  session.addEventListener('peer', (e) => {
    const { peer, trusted, code } = e.detail;
    if (trusted) {
      openSheet('Syncing…', html`${steps(4)}<div class="spinner"></div><p class="center">Syncing with <b>${peer.name}</b></p><p class="muted center" id="syncProgress"></p>`, { onClose: runCleanup });
      return;
    }
    const el = openSheet('Confirm device', html`
      ${steps(3)}
      <p class="center">Connect to <b>${peer.name}</b>?</p>
      <p class="muted center">Check that both screens show the same safety code.</p>
      <div class="safety" aria-label="Safety code ${code}">${code}</div>
      <div class="actions"><button class="btn danger" id="rejectBtn">Codes differ</button><button class="btn primary" id="approveBtn">They match</button></div>`, { onClose: runCleanup });
    $('#approveBtn', el).addEventListener('click', () => {
      session.approve();
      openSheet('Syncing…', html`${steps(4)}<div class="spinner"></div><p class="center">Waiting for <b>${peer.name}</b> to confirm…</p><p class="muted center" id="syncProgress"></p>`, { onClose: runCleanup });
    });
    $('#rejectBtn', el).addEventListener('click', () => session.reject());
  });

  session.addEventListener('progress', (e) => {
    const p = document.getElementById('syncProgress');
    if (p && e.detail.state === 'syncing') p.textContent = `Received ${e.detail.receivedEvents} changes, ${e.detail.receivedMedia} photos · Sent ${e.detail.sentEvents} changes, ${e.detail.sentMedia} photos`;
  });

  session.addEventListener('done', (e) => {
    const s = e.detail;
    openSheet('All synced', html`
      <div class="center" style="font-size:54px">✓</div>
      <p class="center"><b>Synchronization completed.</b></p>
      <p class="muted center">Received ${s.receivedEvents} changes and ${s.receivedMedia} photos. Sent ${s.sentEvents} changes and ${s.sentMedia} photos.<br>No cloud upload. No account. No relay server.</p>
      <button class="btn primary block" id="doneBtn">Done</button>`, { onClose: runCleanup });
    $('#doneBtn').addEventListener('click', () => openDevices(ctx));
    toast('Sync complete');
    setTimeout(() => channel.close(), 1500);
  });

  session.addEventListener('error', (e) => failure(ctx, e.detail));
  session.start().catch((err) => failure(ctx, err));
}

function failure(ctx, err) {
  runCleanup();
  const el = ctx.openSheet('Could not sync', html`
    <p class="error">${err?.message || String(err)}</p>
    <p class="note">Tips: keep both devices on the same Wi-Fi or connect one to the other's hotspot, keep both screens on, and avoid VPNs or "guest" Wi-Fi networks that isolate devices.</p>
    <button class="btn primary block" id="retryBtn" style="margin-top:14px">Back</button>`);
  $('#retryBtn', el).addEventListener('click', () => openDevices(ctx));
}
