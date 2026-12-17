import { useEffect, useMemo, useRef, useState } from 'react';
import { Download04Icon, Upload04Icon, LockIcon, Shield01Icon } from '@hugeicons/core-free-icons';
import { useApp } from '../app/hooks.js';
import { download, formatBytes, formatDate } from '../ui/dom.js';
import { exportArchive, readArchive, applyArchive } from '../backup/archive.js';
import SquishSwitch from '../components/reactbits/SquishSwitch.jsx';
import Icon from '../components/Icon.jsx';

function Toggle({ label, hint, checked, onChange, theme }) {
  return (
    <div className="toggle-row">
      <div>
        <span className="toggle-row__label">{label}</span>
        {hint && <span className="toggle-row__hint">{hint}</span>}
      </div>
      <SquishSwitch
        checked={checked}
        onChange={onChange}
        ariaLabel={label}
        width={52}
        height={30}
        radius={15}
        trackColor={theme === 'dark' ? '#3b3166' : '#e6ddf5'}
        trackOnColor="#8c7bff"
        thumbColor="#ffffff"
        thumbOnColor="#ffffff"
      />
    </div>
  );
}

export default function Backup() {
  const { store, memories, theme, notify, close } = useApp();
  const years = useMemo(() => [...new Set(memories.map((m) => Number(m.date.slice(0, 4))))].sort((a, b) => b - a), [memories]);
  const [selected, setSelected] = useState(() => new Set(years));
  const [media, setMedia] = useState(true);
  const [encrypt, setEncrypt] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState({ last: 0, est: null, persisted: false });
  const [imp, setImp] = useState(null); // { bytes, name, parsed?, error?, needsPassword?, busy? }
  const fileRef = useRef(null);

  useEffect(() => {
    Promise.all([
      store.getSetting('lastBackup', 0),
      navigator.storage?.estimate?.().catch(() => null),
      navigator.storage?.persisted?.().catch(() => false),
    ]).then(([last, est, persisted]) => setInfo({ last, est, persisted }));
  }, [store]);

  const doExport = async () => {
    if (encrypt && password.length < 8) return notify('Password too short', 'Use at least 8 characters.');
    setBusy(true);
    try {
      const all = selected.size === years.length;
      const { bytes, manifest } = await exportArchive(store, {
        years: all ? undefined : [...selected],
        includeMedia: media,
        password: encrypt ? password : undefined,
      });
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `memory-jar-${all ? 'backup' : [...selected].sort().join('-')}-${stamp}${encrypt ? '-encrypted' : ''}.zip`;
      const file = new File([bytes], name, { type: 'application/zip' });
      if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ files: [file], title: 'Memory Jar backup' }).catch((err) => err?.name !== 'AbortError' && download(bytes, name));
      } else download(bytes, name);
      if (all) {
        await store.setSetting('lastBackup', Date.now());
        setInfo((i) => ({ ...i, last: Date.now() }));
        store.dispatchEvent(new CustomEvent('change', { detail: { local: true, media: 'backup' } }));
      }
      notify('Backup exported', `${manifest.counts.memories} memories · ${formatBytes(bytes.length)}`);
    } catch (err) {
      notify('Export failed', err.message);
    } finally {
      setBusy(false);
    }
  };

  const inspect = async (bytes, name, pw) => {
    setImp({ bytes, name, busy: true });
    try {
      setImp({ bytes, name, parsed: await readArchive(bytes, pw) });
    } catch (err) {
      setImp({ bytes, name, error: err.message, needsPassword: !!err.needsPassword, triedPassword: !!pw });
    }
  };

  const apply = async (mode) => {
    if (mode === 'restore' && !confirm('Replace all memories on this device with this backup?')) return;
    setImp((s) => ({ ...s, busy: true }));
    try {
      const { added, media: m } = await applyArchive(store, imp.parsed, mode);
      notify('Import complete', `${added} changes and ${m} photos added.`);
      close();
    } catch (err) {
      setImp((s) => ({ ...s, busy: false, error: err.message }));
    }
  };

  const pm = imp?.parsed?.manifest;

  return (
    <div className="backup">
      <div className={`callout${info.persisted ? '' : ' callout--warn'}`}>
        <Icon icon={Shield01Icon} size={20} />
        <p>
          {info.persisted ? 'This browser has agreed to keep your jar safe from automatic clean-up.' : 'Browsers can clear site data when storage runs low. Keep a backup somewhere safe.'}
          {info.est ? ` Using ${formatBytes(info.est.usage)}.` : ''} Last full backup: <b>{info.last ? formatDate(new Date(info.last).toISOString().slice(0, 10)) : 'never'}</b>.
        </p>
      </div>

      <section className="panel">
        <h3 className="panel__title"><Icon icon={Download04Icon} size={20} /> Export</h3>
        {years.length ? (
          <div className="year-chips" role="group" aria-label="Years to export">
            {years.map((y) => (
              <button
                key={y}
                className="chip chip--toggle"
                aria-pressed={selected.has(y)}
                onClick={() => {
                  const next = new Set(selected);
                  next.has(y) ? next.delete(y) : next.add(y);
                  setSelected(next);
                }}
              >
                {y}
              </button>
            ))}
          </div>
        ) : <p className="muted">No memories to export yet.</p>}
        <Toggle label="Include photos" hint="Turn off for a small, text-only archive" checked={media} onChange={setMedia} theme={theme} />
        <Toggle label="Encrypt with a password" hint="AES-256-GCM · can't be recovered if forgotten" checked={encrypt} onChange={setEncrypt} theme={theme} />
        {encrypt && (
          <label className="pw">
            <Icon icon={LockIcon} size={18} />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (8+ characters)" autoComplete="new-password" autoFocus />
          </label>
        )}
        <button className="btn btn--primary btn--block" onClick={doExport} disabled={busy || !selected.size}>
          {busy ? 'Packing your jar…' : 'Export ZIP'}
        </button>
      </section>

      <section className="panel">
        <h3 className="panel__title"><Icon icon={Upload04Icon} size={20} /> Import</h3>
        <button
          className="dropzone dropzone--button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={async (e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) inspect(new Uint8Array(await f.arrayBuffer()), f.name);
          }}
        >
          <Icon icon={Upload04Icon} size={24} />
          <span><b>Choose a Memory Jar ZIP</b><br /><small>You'll see what's inside before anything changes.</small></span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,application/zip"
          className="visually-hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) inspect(new Uint8Array(await f.arrayBuffer()), f.name);
          }}
        />

        {imp?.busy && <div className="spinner-wrap"><span className="spinner" /></div>}
        {imp?.needsPassword && !imp.busy && (
          <form className="pw-form" onSubmit={(e) => { e.preventDefault(); inspect(imp.bytes, imp.name, new FormData(e.currentTarget).get('pw')); }}>
            <label className="pw">
              <Icon icon={LockIcon} size={18} />
              <input name="pw" type="password" placeholder="Backup password" autoComplete="current-password" autoFocus />
            </label>
            {imp.triedPassword && <p className="error">{imp.error}</p>}
            <button className="btn btn--primary btn--block">Unlock</button>
          </form>
        )}
        {imp?.error && !imp.needsPassword && !imp.busy && <p className="error">{imp.error}</p>}
        {pm && !imp.busy && (
          <div className="import-preview">
            <div className="mini-stats">
              <div><b>{pm.counts?.memories ?? '?'}</b><span>memories</span></div>
              <div><b>{Object.keys(pm.counts?.years || {}).length}</b><span>years</span></div>
              <div><b>{imp.parsed.media.length}</b><span>photos</span></div>
            </div>
            <p className="muted small">From <b>{pm.device?.name || 'unknown device'}</b> · {formatDate(pm.createdAt?.slice(0, 10))} · checksums verified{imp.parsed.invalid ? ` · ${imp.parsed.invalid} malformed entries skipped` : ''}</p>
            <div className="actions">
              <button className="btn btn--ghost" onClick={() => apply('restore')}>Replace everything</button>
              <button className="btn btn--primary" onClick={() => apply('merge')}>Merge</button>
            </div>
            <p className="muted small">Merge keeps this device's memories and reconciles edits and deletions. Replace wipes this device first.</p>
          </div>
        )}
      </section>
    </div>
  );
}
