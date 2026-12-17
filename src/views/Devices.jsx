import { useEffect, useRef, useState } from 'react';
import { SmartPhone01Icon, Laptop, QrCodeIcon, ScanIcon, Wifi01Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import { useApp } from '../app/hooks.js';
import { relativeTime } from '../ui/dom.js';
import { qrSvg, startScanner } from '../ui/qr.js';
import { createInvite, joinInvite, rtcSupported } from '../sync/webrtc.js';
import { SyncSession } from '../sync/protocol.js';
import Stepper, { Step } from '../components/reactbits/Stepper.jsx';
import Icon from '../components/Icon.jsx';

const deviceIcon = (name = '') => (/phone|android|ios/i.test(name) ? SmartPhone01Icon : Laptop);

export default function Devices() {
  const { store } = useApp();
  const [mode, setMode] = useState(null); // null | 'host' | 'join'
  const [devices, setDevices] = useState([]);

  useEffect(() => {
    const load = () => store.devices().then((d) => setDevices(d.sort((a, b) => (b.lastSync || 0) - (a.lastSync || 0))));
    load();
    store.addEventListener('devices', load);
    return () => store.removeEventListener('devices', load);
  }, [store]);

  if (mode) return <PairFlow role={mode} onExit={() => setMode(null)} />;

  return (
    <div className="devices">
      <div className="callout">
        <Icon icon={Wifi01Icon} size={20} />
        <p>Devices talk to each other <b>directly</b> over the same Wi-Fi or a hotspot. No server, no account, nothing uploaded.</p>
      </div>

      <ul className="device-list">
        <li className="device device--self">
          <span className="device__icon"><Icon icon={deviceIcon(store.identity.name)} /></span>
          <div className="device__main">
            <input
              className="device__name-input"
              defaultValue={store.identity.name}
              maxLength={40}
              aria-label="This device's name"
              onBlur={(e) => store.setDeviceName(e.target.value.trim())}
            />
            <span className="device__meta">This device</span>
          </div>
        </li>
        {devices.map((d) => (
          <li className="device" key={d.id}>
            <span className="device__icon"><Icon icon={deviceIcon(d.name)} /></span>
            <div className="device__main">
              <span className="device__name">{d.name}</span>
              <span className="device__meta">
                Synced {relativeTime(d.lastSync)}
                {d.history?.[0] ? ` · ↓${d.history[0].receivedEvents} ↑${d.history[0].sentEvents}` : ''}
              </span>
            </div>
            <button
              className="btn btn--sm btn--danger"
              onClick={async () => {
                if (confirm(`Remove ${d.name}? It will need approval again to sync.`)) await store.revokeDevice(d.id);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {!devices.length && <p className="muted center">No paired devices yet.</p>}

      {rtcSupported() ? (
        <>
          <div className="pair-choice">
            <button className="choice" onClick={() => setMode('host')}>
              <Icon icon={QrCodeIcon} size={28} />
              <b>Show my code</b>
              <small>Use on the device that has the memories</small>
            </button>
            <button className="choice" onClick={() => setMode('join')}>
              <Icon icon={ScanIcon} size={28} />
              <b>Scan a code</b>
              <small>Use on the new or other device</small>
            </button>
          </div>
          <p className="muted small center">Paired devices reconnect the same way, without approving again.</p>
        </>
      ) : (
        <p className="callout callout--warn">This browser can't make direct connections. Use Backup → Export, then import the ZIP on the other device.</p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- */

const STEP = { invite: 1, reply: 2, verify: 3, sync: 4 };

function PairFlow({ role, onExit }) {
  const { store, notify, theme } = useApp();
  const [phase, setPhase] = useState(role === 'host' ? 'preparing' : 'scan-offer');
  const [code, setCode] = useState('');
  const [peer, setPeer] = useState(null);
  const [error, setError] = useState(null);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const refs = useRef({ invite: null, join: null, session: null, channel: null });

  const fail = (err) => {
    setError(err?.message || String(err));
    setPhase('error');
  };

  useEffect(() => {
    const r = refs.current;
    return () => {
      r.channel?.close();
      r.invite?.cancel();
      r.join?.cancel();
    };
  }, []);

  // Host: prepare the invitation as soon as the flow opens.
  useEffect(() => {
    if (role !== 'host') return;
    createInvite(store)
      .then((inv) => {
        refs.current.invite = inv;
        setCode(inv.code);
        setPhase('show-invite');
      })
      .catch(fail);
  }, [role, store]);

  const runSession = ({ channel, binding }) => {
    refs.current.channel = channel;
    const session = new SyncSession(store, channel, binding);
    refs.current.session = session;
    channel.dc.addEventListener('message', (e) => session.receive(e.data));
    channel.dc.addEventListener('close', () => {
      if (!['done', 'failed'].includes(session.state)) fail(new Error('The connection closed before sync finished.'));
    });
    session.addEventListener('peer', (e) => {
      setPeer(e.detail);
      setPhase(e.detail.trusted ? 'syncing' : 'verify');
    });
    session.addEventListener('progress', (e) => setProgress(e.detail));
    session.addEventListener('done', (e) => {
      setResult(e.detail);
      setPhase('done');
      notify('Sync complete', `Received ${e.detail.receivedEvents} changes, sent ${e.detail.sentEvents}.`);
      setTimeout(() => channel.close(), 1500);
    });
    session.addEventListener('error', (e) => fail(e.detail));
    session.start().catch(fail);
  };

  const onHostScan = async (answer) => {
    setPhase('connecting');
    try {
      runSession(await refs.current.invite.accept(answer));
    } catch (e) {
      fail(e);
    }
  };

  const onJoinScan = async (offer) => {
    setPhase('preparing');
    try {
      const join = await joinInvite(store, offer);
      refs.current.join = join;
      setCode(join.code);
      setPeer({ peer: { name: join.peerName } });
      setPhase('show-answer');
      runSession(await join.connected());
    } catch (e) {
      fail(e);
    }
  };

  // Which of the four labeled steps the current phase belongs to.
  const step = {
    preparing: role === 'host' ? STEP.invite : STEP.reply,
    'show-invite': STEP.invite,
    'scan-offer': STEP.invite,
    'scan-answer': STEP.reply,
    connecting: STEP.reply,
    'show-answer': STEP.reply,
    verify: STEP.verify,
    syncing: peer?.trusted || progress?.state === 'syncing' ? STEP.sync : STEP.verify,
    done: STEP.sync,
  }[phase];

  if (phase === 'error') {
    return (
      <div className="pair">
        <p className="error">{error}</p>
        <p className="callout">Keep both devices on the same Wi-Fi (or join one to the other's hotspot), keep both screens on, and avoid guest Wi-Fi or VPNs that isolate devices.</p>
        <div className="actions"><button className="btn btn--primary" onClick={onExit}>Back to devices</button></div>
      </div>
    );
  }

  const peerName = peer?.peer?.name || 'the other device';

  return (
    <div className="pair">
      <Stepper
        step={step}
        showFooter={false}
        disableStepIndicators
        theme={theme === 'dark' ? 'dark' : 'light'}
        accentColor="#8c7bff"
        frame={false}
        width={520}
        transition="slide"
      >
        <Step>
          <StepHead n={1} title={role === 'host' ? 'Show this to your other device' : 'Scan the code on your other device'} />
          {role === 'host' ? (
            phase === 'preparing' ? <Spinner label="Preparing a secure invitation…" /> : (
              <>
                <Code code={code} />
                <p className="muted small center">On the other device: <b>Sync → Scan a code</b>. Expires in 10 minutes and contains no memories.</p>
                <button className="btn btn--primary btn--block" onClick={() => setPhase('scan-answer')}>It's showing a code now →</button>
              </>
            )
          ) : (
            <Scanner onCode={onJoinScan} />
          )}
        </Step>
        <Step>
          <StepHead n={2} title={role === 'host' ? 'Scan the reply' : `Let ${peerName} scan this`} />
          {role === 'host' ? (
            phase === 'connecting' ? <Spinner label="Connecting directly over your network…" /> : <Scanner onCode={onHostScan} />
          ) : phase === 'preparing' ? <Spinner label="Preparing reply…" /> : (
            <>
              <Code code={code} />
              <Spinner label="Waiting for the connection…" small />
            </>
          )}
        </Step>
        <Step>
          <StepHead n={3} title="Check the safety code" />
          {peer?.code ? (
            <>
              <p className="center">Connect to <b>{peerName}</b>? Both screens should show:</p>
              <div className="safety" aria-label={`Safety code ${peer.code}`}>{peer.code}</div>
              {phase === 'verify' ? (
                <div className="actions">
                  <button className="btn btn--danger" onClick={() => refs.current.session?.reject()}>Codes differ</button>
                  <button className="btn btn--primary" onClick={() => { refs.current.session?.approve(); setPhase('syncing'); }}>They match</button>
                </div>
              ) : <Spinner label={`Waiting for ${peerName} to confirm…`} small />}
            </>
          ) : <Spinner label="Verifying identities…" />}
        </Step>
        <Step>
          <StepHead n={4} title={phase === 'done' ? 'All synced' : `Syncing with ${peerName}`} />
          {phase === 'done' ? (
            <div className="done">
              <span className="done__badge"><Icon icon={Tick02Icon} size={34} strokeWidth={2.4} /></span>
              <p>Received <b>{result.receivedEvents}</b> changes and <b>{result.receivedMedia}</b> photos.<br />Sent <b>{result.sentEvents}</b> changes and <b>{result.sentMedia}</b> photos.</p>
              <p className="muted small">No cloud upload. No account. No relay server.</p>
              <button className="btn btn--primary btn--block" onClick={onExit}>Done</button>
            </div>
          ) : (
            <Spinner label={progress ? `↓ ${progress.receivedEvents} changes · ${progress.receivedMedia} photos   ↑ ${progress.sentEvents} changes · ${progress.sentMedia} photos` : 'Exchanging changes…'} />
          )}
        </Step>
      </Stepper>
      {phase !== 'done' && <button className="btn btn--ghost btn--block" onClick={onExit}>Cancel</button>}
    </div>
  );
}

function StepHead({ n, title }) {
  const labels = ['Invite', 'Reply', 'Verify', 'Sync'];
  return (
    <div className="step-head">
      <span className="eyebrow">Step {n} of 4 · {labels[n - 1]}</span>
      <h3 className="display">{title}</h3>
    </div>
  );
}

function Spinner({ label, small }) {
  return (
    <div className={`spinner-wrap${small ? ' spinner-wrap--small' : ''}`}>
      <span className="spinner" aria-hidden="true" />
      <p className="muted small center" role="status">{label}</p>
    </div>
  );
}

function Code({ code }) {
  const { notify } = useApp();
  return (
    <>
      <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg(code) }} />
      <details className="paste">
        <summary>Can't scan? Copy the code</summary>
        <textarea className="input code-box" readOnly rows={4} value={code} />
        <button
          type="button"
          className="btn btn--sm btn--block"
          onClick={() => navigator.clipboard.writeText(code).then(() => notify('Code copied'), () => notify('Select the text and copy it'))}
        >
          Copy
        </button>
      </details>
    </>
  );
}

function Scanner({ onCode }) {
  const videoRef = useRef(null);
  const [message, setMessage] = useState('Point the camera at the other screen');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [paste, setPaste] = useState('');
  const handled = useRef(false);
  const handle = (text) => {
    if (handled.current) return;
    handled.current = true;
    onCode(text);
  };

  useEffect(() => {
    let stop = () => {};
    let live = true;
    startScanner(videoRef.current, handle, (err) => {
      setMessage(err.message);
      setPasteOpen(true);
    }).then((s) => (live ? (stop = s) : s()));
    return () => {
      live = false;
      stop();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="scanner"><video ref={videoRef} playsInline muted /></div>
      <p className="muted small center">{message}</p>
      <details className="paste" open={pasteOpen} onToggle={(e) => setPasteOpen(e.currentTarget.open)}>
        <summary>Paste the code instead</summary>
        <textarea className="input code-box" rows={4} placeholder="MJ1.…" value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="Pairing code" />
        <button type="button" className="btn btn--sm btn--block" onClick={() => paste.trim() && handle(paste.trim())}>Use this code</button>
      </details>
    </>
  );
}
