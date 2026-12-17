import './styles.css';
import { MemoryStore, MOODS } from './data/store.js';
import { detectTier, webglAvailable } from './scene/quality.js';
import { $, $$, html, raw, escape, formatDate, todayIso, relativeTime, compressImage, formatBytes } from './ui/dom.js';
import { openDevices } from './ui/devices.js';
import { openBackup } from './ui/backup.js';

const state = {
  store: null,
  scene: null,
  year: new Date().getFullYear(),
  theme: localStorage.getItem('mj-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  urls: new Map(), // media hash -> object URL
};

// ---------------- sheet (dialog) ----------------

const sheet = $('#sheet');
let onSheetClose = null;

/** Show a sheet. If one is already open its content is swapped in place (flows step forward without closing). */
export function openSheet(title, body, { onClose } = {}) {
  $('#sheetTitle').textContent = title;
  const el = $('#sheetBody');
  el.innerHTML = body?.__raw ? body.value : '';
  onSheetClose = onClose || null;
  if (!sheet.open) sheet.showModal();
  $('#tooltip').hidden = true;
  el.scrollTop = 0;
  return el;
}

export function closeSheet() {
  if (sheet.open) sheet.close();
}

sheet.addEventListener('close', () => {
  const fn = onSheetClose;
  onSheetClose = null;
  fn?.();
});
sheet.addEventListener('click', (e) => {
  if (e.target === sheet) closeSheet(); // backdrop click
  if (e.target.closest('[data-close]')) closeSheet();
});

let toastTimer;
export function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ---------------- media ----------------

export async function mediaUrl(hash) {
  if (!hash) return null;
  if (state.urls.has(hash)) return state.urls.get(hash);
  const rec = await state.store.getMedia(hash);
  if (!rec) return null;
  const url = URL.createObjectURL(rec.blob);
  state.urls.set(hash, url);
  return url;
}

// ---------------- rendering ----------------

function yearMemories() {
  return state.store.memories().filter((m) => Number(m.date?.slice(0, 4)) === state.year);
}

function renderYears() {
  const years = state.store.years();
  if (!years.includes(state.year)) years.unshift(state.year);
  $('#years').innerHTML = years
    .map((y) => `<button class="year" aria-pressed="${y === state.year}" data-year="${y}">${y}</button>`)
    .join('');
}

function renderCount() {
  const n = yearMemories().length;
  $('#countBadge').innerHTML = n
    ? html`<strong>${n}</strong> ${n === 1 ? 'memory' : 'memories'} in ${state.year}`.value
    : html`Your ${state.year} jar is empty, tap <strong>+</strong> to add a moment`.value;
}

function renderJar(opts = {}) {
  const items = yearMemories().map((m) => ({ id: m.id, color: (MOODS[m.mood] || MOODS.joy).color }));
  if (state.scene) state.scene.setMemories(items, opts);
  else renderFallbackJar(items);
}

function renderFallbackJar(items) {
  const stage = $('#stage');
  stage.innerHTML = `<div class="fallback-jar" role="img" aria-label="${items.length} memories in the jar">${items
    .slice(0, 60)
    .map((m) => `<span class="orb" style="--c:${m.color}"></span>`)
    .join('')}</div>`;
}

function refresh(opts) {
  renderYears();
  renderCount();
  renderJar(opts);
}

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  $('#themeBtn').innerHTML = state.theme === 'dark'
    ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', state.theme === 'dark' ? '#151233' : '#f6e9ff'));
  state.scene?.setTheme(state.theme);
}

// ---------------- memory editor ----------------

function openEditor(existing = null) {
  const m = existing || { text: '', date: state.year === new Date().getFullYear() ? todayIso() : `${state.year}-01-01`, mood: 'joy', tags: [], photo: null };
  let mood = m.mood || 'joy';
  let photoBlob = null;
  let photoHash = m.photo || null;

  const el = openSheet(existing ? 'Edit memory' : 'New memory', html`
    <form id="memForm" novalidate>
      <div class="field">
        <label for="memText">What happened?</label>
        <textarea class="input" id="memText" maxlength="5000" placeholder="A moment you want to keep…" required>${m.text}</textarea>
      </div>
      <div class="row">
        <div class="field"><label for="memDate">Date</label><input class="input" type="date" id="memDate" value="${m.date}" max="9999-12-31" required></div>
      </div>
      <div class="field">
        <span class="label" id="moodLabel">Feeling</span>
        <div class="moods" role="group" aria-labelledby="moodLabel">
          ${Object.entries(MOODS).map(([k, v]) => html`<button type="button" class="mood" data-mood="${k}" style="--c:${v.color}" aria-pressed="${k === mood}"><i></i>${v.label}</button>`)}
        </div>
      </div>
      <div class="field">
        <label for="memTags">Tags</label>
        <input class="input" id="memTags" value="${(m.tags || []).join(', ')}" placeholder="family, travel" autocomplete="off">
      </div>
      <div class="field">
        <span class="label">Photo</span>
        <div class="photo-pick">
          <img id="photoPreview" alt="" hidden>
          <label class="btn small" for="memPhoto">${raw('<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/></svg>')} Choose</label>
          <input id="memPhoto" class="visually-hidden" type="file" accept="image/*">
          <button type="button" class="btn small" id="photoRemove" hidden>Remove</button>
        </div>
      </div>
      <p class="error" id="memError" role="alert"></p>
      <div class="actions">
        ${existing ? html`<button type="button" class="btn danger" id="memDelete">Delete</button>` : ''}
        <button type="submit" class="btn primary">${existing ? 'Save' : 'Drop into jar'}</button>
      </div>
    </form>`);

  const preview = $('#photoPreview', el);
  const removeBtn = $('#photoRemove', el);
  const showPhoto = (url) => {
    preview.hidden = !url;
    removeBtn.hidden = !url;
    if (url) preview.src = url;
  };
  if (photoHash) mediaUrl(photoHash).then(showPhoto);

  $$('.mood', el).forEach((b) => b.addEventListener('click', () => {
    mood = b.dataset.mood;
    $$('.mood', el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  $('#memPhoto', el).addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    photoBlob = await compressImage(f);
    photoHash = null;
    showPhoto(URL.createObjectURL(photoBlob));
  });
  removeBtn.addEventListener('click', () => {
    photoBlob = null;
    photoHash = null;
    showPhoto(null);
  });
  $('#memDelete', el)?.addEventListener('click', async () => {
    if (!confirm('Delete this memory on all synced devices?')) return;
    await state.store.deleteMemory(existing.id);
    closeSheet();
    toast('Memory deleted');
  });
  $('#memText', el).focus();

  $('#memForm', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('#memText', el).value.trim();
    const date = $('#memDate', el).value;
    if (!text) return ($('#memError', el).textContent = 'Write a few words about the moment.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ($('#memError', el).textContent = 'Pick a date.');
    const tags = [...new Set($('#memTags', el).value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 12);
    try {
      if (photoBlob) photoHash = await state.store.putMedia(photoBlob);
      const data = { text, date, mood, tags, photo: photoHash };
      if (existing) {
        await state.store.updateMemory(existing.id, data);
        toast('Saved');
      } else {
        const year = Number(date.slice(0, 4));
        if (year !== state.year) state.year = year;
        pendingDrop = await state.store.createMemory(data);
        toast('Dropped into your jar ✨');
      }
      closeSheet();
    } catch (err) {
      $('#memError', el).textContent = err.message.includes('Quota') ? 'This device is out of storage space.' : err.message;
    }
  });
}

let pendingDrop = null;

// ---------------- memory card ----------------

async function openMemory(id) {
  const m = state.store.get(id);
  if (!m) return;
  state.scene?.focus(id);
  const mood = MOODS[m.mood] || MOODS.joy;
  const url = await mediaUrl(m.photo);
  const el = openSheet(formatDate(m.date), html`
    ${url ? html`<img class="card-photo" src="${url}" alt="Photo for this memory">` : ''}
    ${m.photo && !url ? html`<p class="note">The photo for this memory is on another device. Sync to bring it here.</p>` : ''}
    <div class="card-head"><span class="orb" style="--c:${mood.color}"></span><div><strong>${mood.label}</strong><div class="mem-meta">${formatDate(m.date, { weekday: 'long' })}</div></div></div>
    <p class="card-text">${m.text}</p>
    ${m.tags?.length ? html`<div class="chips">${m.tags.map((t) => html`<span class="chip">#${t}</span>`)}</div>` : ''}
    <div class="actions"><button class="btn" id="cardEdit">Edit</button><button class="btn primary" data-close>Close</button></div>
  `, { onClose: () => state.scene?.focus(null) });
  $('#cardEdit', el).addEventListener('click', () => openEditor(m));
}

// ---------------- list view ----------------

function openList() {
  const el = openSheet(`${state.year} memories`, html`
    <div class="search"><input class="input" type="search" id="listSearch" placeholder="Search all years…" aria-label="Search memories"></div>
    <div id="listStats"></div>
    <div id="listBody"></div>`);
  const draw = (q = '') => {
    const query = q.trim().toLowerCase();
    const all = query
      ? state.store.memories().filter((m) => m.text.toLowerCase().includes(query) || m.tags?.some((t) => t.includes(query)))
      : yearMemories();
    const moods = {};
    for (const m of all) moods[m.mood] = (moods[m.mood] || 0) + 1;
    const top = Object.entries(moods).sort((a, b) => b[1] - a[1])[0];
    $('#listStats', el).innerHTML = query || !all.length ? '' : html`<div class="stats">
      <div class="stat"><b>${all.length}</b><span>memories</span></div>
      <div class="stat"><b>${new Set(all.map((m) => m.date.slice(0, 7))).size}</b><span>months</span></div>
      <div class="stat"><b>${all.filter((m) => m.photo).length}</b><span>photos</span></div>
      ${top ? html`<div class="stat"><b style="color:${MOODS[top[0]]?.color}">${MOODS[top[0]]?.label}</b><span>top feeling</span></div>` : ''}
    </div>`.value;
    if (!all.length) {
      $('#listBody', el).innerHTML = html`<div class="empty muted">${query ? 'No memories match.' : 'No memories yet this year.'}</div>`.value;
      return;
    }
    const groups = new Map();
    for (const m of all) {
      const k = m.date.slice(0, 7);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(m);
    }
    $('#listBody', el).innerHTML = [...groups].map(([k, ms]) => html`
      <h3 class="group-title">${formatDate(k + '-01', { month: 'long', year: 'numeric' })}</h3>
      <ul class="mem-list">${ms.map((m) => html`<li><button class="mem-item" data-id="${m.id}">
        <span class="orb" style="--c:${(MOODS[m.mood] || MOODS.joy).color}"></span>
        <span><span class="mem-text">${m.text}</span><span class="mem-meta">${formatDate(m.date, { day: 'numeric', month: 'short' })}${m.tags?.length ? ' · #' + m.tags.join(' #') : ''}</span></span>
        ${m.photo ? html`<img class="mem-thumb" data-photo="${m.photo}" alt="" hidden>` : ''}
      </button></li>`)}</ul>`.value).join('');
    $$('img[data-photo]', el).forEach(async (img) => {
      const u = await mediaUrl(img.dataset.photo);
      if (u) {
        img.src = u;
        img.hidden = false;
      }
    });
  };
  draw();
  $('#listSearch', el).addEventListener('input', (e) => draw(e.target.value));
  $('#listBody', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) openMemory(b.dataset.id);
  });
}

// ---------------- boot ----------------

async function boot() {
  applyTheme();
  try {
    state.store = await MemoryStore.open();
  } catch (e) {
    document.body.insertAdjacentHTML('beforeend', `<div class="toast">Storage is unavailable in this browser mode (${escape(e.message)}). Private windows may block local storage.</div>`);
    return;
  }
  const { store } = state;
  const years = store.years();
  if (!store.memories().some((m) => Number(m.date?.slice(0, 4)) === state.year) && years.length) state.year = years[0];
  $('#subtitle').textContent = `On ${store.identity.name} · no cloud`;

  if (webglAvailable()) {
    try {
      const { JarScene } = await import('./scene/JarScene.js');
      state.scene = new JarScene($('#stage'), { tier: detectTier(), reducedMotion: state.reducedMotion, theme: state.theme });
      state.scene.addEventListener('select', (e) => openMemory(e.detail.id));
      state.scene.addEventListener('hover', (e) => showTooltip(e.detail));
      state.scene.addEventListener('quality', (e) => console.info('[memory-jar] quality →', e.detail));
      state.scene.addEventListener('contextlost', () => toast('Graphics paused — reload if the jar stays blank.'));
    } catch (err) {
      console.warn('3D unavailable, using simple view', err);
      state.scene = null;
      $('#stage').classList.add('fallback');
    }
  } else $('#stage').classList.add('fallback');

  renderYears();
  renderCount();
  renderJar({ fresh: true });

  store.addEventListener('change', (e) => {
    if (e.detail.media) return;
    const drop = pendingDrop ? new Set([pendingDrop]) : undefined;
    pendingDrop = null;
    refresh({ dropIds: drop });
  });

  $('#years').addEventListener('click', (e) => {
    const b = e.target.closest('[data-year]');
    if (!b) return;
    state.year = Number(b.dataset.year);
    refresh({ fresh: true });
  });
  $('#themeBtn').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('mj-theme', state.theme);
    applyTheme();
  });
  document.querySelector('.dock').addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'add') openEditor();
    if (action === 'list') openList();
    if (action === 'shake') state.scene ? state.scene.shake(1) : openList();
    if (action === 'devices') openDevices({ store, openSheet, closeSheet, toast });
    if (action === 'backup') openBackup({ store, openSheet, closeSheet, toast, year: state.year });
  });
  document.addEventListener('keydown', (e) => {
    if (sheet.open || e.target.matches('input, textarea')) return;
    if (e.key === 'n' || e.key === '+') openEditor();
    if (e.key === 'l') openList();
    if (e.key === 's') state.scene?.shake(1);
  });

  // Ask the browser not to evict our data under storage pressure.
  if (navigator.storage?.persist && !(await navigator.storage.persisted())) navigator.storage.persist().catch(() => {});

  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js').catch(() => {});

  // Gentle backup reminder for browser storage.
  const last = await store.getSetting('lastBackup', 0);
  if (store.memories().length >= 5 && Date.now() - last > 30 * 864e5) {
    setTimeout(() => toast('Tip: browsers can clear site data. Export a backup from the Backup tab.', 5000), 2500);
  }
  window.__memoryJar = { store, scene: state.scene, formatBytes, relativeTime };
}

function showTooltip(detail) {
  const t = $('#tooltip');
  if (!detail || sheet.open) {
    t.hidden = true;
    return;
  }
  const m = state.store.get(detail.id);
  if (!m) return;
  t.innerHTML = html`<div class="t-date">${formatDate(m.date)}</div><div>${m.text.length > 90 ? m.text.slice(0, 90) + '…' : m.text}</div>`.value;
  t.style.left = `${detail.x}px`;
  t.style.top = `${detail.y}px`;
  t.hidden = false;
}

boot();
