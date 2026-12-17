import { $, $$, html, download, formatBytes, formatDate } from './dom.js';
import { exportArchive, readArchive, applyArchive } from '../backup/archive.js';

export async function openBackup(ctx) {
  const { store, openSheet, toast } = ctx;
  const years = store.years().filter((y) => store.memories().some((m) => m.date?.startsWith(String(y))));
  const last = await store.getSetting('lastBackup', 0);
  const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted().catch(() => false) : false;
  const selected = new Set(years);

  const el = openSheet('Backup & restore', html`
    <p class="note ${persisted ? '' : 'warn'}">
      ${persisted ? 'This browser has agreed to keep your jar safe from automatic clean-up.' : 'Browsers may clear site data when storage runs low. Keep a ZIP backup somewhere safe.'}
      ${est ? html`<br>Using ${formatBytes(est.usage)}${est.quota ? ` of ${formatBytes(est.quota)} available` : ''}.` : ''}
      <br>Last backup: <b>${last ? formatDate(new Date(last).toISOString().slice(0, 10)) : 'never'}</b>
    </p>

    <h3 class="group-title">Export</h3>
    ${years.length ? html`
      <div class="field"><span class="label">Years</span>
        <div class="chips">${years.map((y) => html`<button class="chip chip-toggle" data-year="${y}" aria-pressed="true">${y}</button>`)}</div>
      </div>` : html`<p class="muted">No memories to export yet.</p>`}
    <label class="toggle">Include photos <input type="checkbox" id="incMedia" checked></label>
    <label class="toggle">Encrypt with a password <input type="checkbox" id="encrypt"></label>
    <div class="field" id="pwField" hidden>
      <label for="pw">Password</label>
      <input class="input" type="password" id="pw" autocomplete="new-password" minlength="8" placeholder="At least 8 characters">
      <p class="muted" style="font-size:12px;margin:0">AES-256-GCM. If you forget this password the backup cannot be opened.</p>
    </div>
    <button class="btn primary block" id="exportBtn" ${years.length ? '' : 'disabled'} style="margin-top:14px">Export ZIP</button>

    <h3 class="group-title">Import</h3>
    <p class="muted">Restore a Memory Jar ZIP from this or another device. You'll see a preview first.</p>
    <label class="btn block" for="importFile">Choose backup file…</label>
    <input type="file" id="importFile" class="visually-hidden" accept=".zip,application/zip">
    <div id="importArea"></div>
  `);

  $$('[data-year]', el).forEach((b) => b.addEventListener('click', () => {
    const y = Number(b.dataset.year);
    if (selected.has(y)) selected.delete(y);
    else selected.add(y);
    b.setAttribute('aria-pressed', String(selected.has(y)));
    $('#exportBtn', el).disabled = selected.size === 0;
  }));
  $('#encrypt', el).addEventListener('change', (e) => {
    $('#pwField', el).hidden = !e.target.checked;
    if (e.target.checked) $('#pw', el).focus();
  });

  $('#exportBtn', el).addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const encrypt = $('#encrypt', el).checked;
    const password = $('#pw', el).value;
    if (encrypt && password.length < 8) return toast('Use a password of at least 8 characters');
    btn.disabled = true;
    btn.textContent = 'Packing your jar…';
    try {
      const all = selected.size === years.length;
      const { bytes, manifest } = await exportArchive(store, {
        years: all ? undefined : [...selected],
        includeMedia: $('#incMedia', el).checked,
        password: encrypt ? password : undefined,
      });
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `memory-jar-${all ? 'backup' : [...selected].sort().join('-')}-${stamp}${encrypt ? '-encrypted' : ''}.zip`;
      const file = new File([bytes], name, { type: 'application/zip' });
      // On phones, the share sheet is the friendliest way to save to Files/Drive/AirDrop.
      if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ files: [file], title: 'Memory Jar backup' }).catch((err) => {
          if (err?.name !== 'AbortError') download(bytes, name);
        });
      } else download(bytes, name);
      if (all) await store.setSetting('lastBackup', Date.now());
      toast(`Exported ${manifest.counts.memories} memories (${formatBytes(bytes.length)})`);
    } catch (err) {
      toast(`Export failed: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Export ZIP';
    }
  });

  $('#importFile', el).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    preview(el, ctx, bytes, file.name);
  });
}

async function preview(el, ctx, bytes, name, password) {
  const area = $('#importArea', el);
  area.innerHTML = html`<div class="spinner"></div><p class="muted center">Checking ${name}…</p>`.value;
  let parsed;
  try {
    parsed = await readArchive(bytes, password);
  } catch (err) {
    if (err.needsPassword) {
      area.innerHTML = html`
        <div class="field"><label for="impPw">Backup password</label>
        <input class="input" type="password" id="impPw" autocomplete="current-password"></div>
        ${password ? html`<p class="error">${err.message}</p>` : ''}
        <button class="btn primary block" id="unlockBtn">Unlock</button>`.value;
      $('#impPw', el).focus();
      const go = () => preview(el, ctx, bytes, name, $('#impPw', el).value);
      $('#unlockBtn', el).addEventListener('click', go);
      $('#impPw', el).addEventListener('keydown', (k) => k.key === 'Enter' && go());
      return;
    }
    area.innerHTML = html`<p class="error">${err.message}</p>`.value;
    return;
  }
  const { manifest } = parsed;
  const years = Object.entries(manifest.counts?.years || {}).sort();
  area.innerHTML = html`
    <div class="stats" style="margin-top:12px">
      <div class="stat"><b>${manifest.counts?.memories ?? '?'}</b><span>memories</span></div>
      <div class="stat"><b>${years.length}</b><span>years</span></div>
      <div class="stat"><b>${parsed.media.length}</b><span>photos</span></div>
    </div>
    <p class="muted">From <b>${manifest.device?.name || 'unknown device'}</b>, ${formatDate(manifest.createdAt?.slice(0, 10))}${years.length ? ` · ${years.map(([y, n]) => `${y}: ${n}`).join(', ')}` : ''}. Checksums verified.</p>
    ${parsed.invalid ? html`<p class="note warn">${parsed.invalid} malformed entries will be skipped.</p>` : ''}
    <div class="actions">
      <button class="btn" id="restoreBtn">Replace everything</button>
      <button class="btn primary" id="mergeBtn">Merge</button>
    </div>
    <p class="muted" style="font-size:12px">Merge keeps what's on this device and adds the backup; edits and deletions are reconciled. Replace wipes this device first.</p>`.value;

  const run = async (mode) => {
    if (mode === 'restore' && !confirm('Replace all memories on this device with this backup?')) return;
    area.innerHTML = html`<div class="spinner"></div><p class="muted center">Importing…</p>`.value;
    try {
      const { added, media } = await applyArchive(ctx.store, parsed, mode);
      ctx.toast(`Imported ${added} changes and ${media} photos`);
      ctx.closeSheet();
    } catch (err) {
      area.innerHTML = html`<p class="error">${err.message}</p>`.value;
    }
  };
  $('#mergeBtn', el).addEventListener('click', () => run('merge'));
  $('#restoreBtn', el).addEventListener('click', () => run('restore'));
}
