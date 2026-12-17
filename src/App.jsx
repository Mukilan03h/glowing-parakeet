import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  JarIcon, Calendar03Icon, Add01Icon, Cards02Icon, SmartPhone01Icon, Archive02Icon, Moon02Icon, Sun03Icon,
} from '@hugeicons/core-free-icons';
import { MemoryStore, MOODS } from './data/store.js';
import { AppContext, useMedia, useStoreVersion } from './app/hooks.js';
import JarStage from './components/JarStage.jsx';
import Sheet from './components/Sheet.jsx';
import Icon from './components/Icon.jsx';
import Hero from './components/Hero.jsx';
import Dock from './components/reactbits/Dock.jsx';
import ClickSpark from './components/reactbits/ClickSpark.jsx';
import RubberSegment from './components/reactbits/RubberSegment.jsx';
import SwipeToast from './components/reactbits/SwipeToast.jsx';
import Composer from './views/Composer.jsx';
import MemoryView from './views/MemoryView.jsx';
// Heavier sheets (sync, backup, charts) load on first open so the jar paints sooner.
const YearView = lazy(() => import('./views/YearView.jsx'));
const Relive = lazy(() => import('./views/Relive.jsx'));
const Devices = lazy(() => import('./views/Devices.jsx'));
const Backup = lazy(() => import('./views/Backup.jsx'));
import { formatDate } from './ui/dom.js';

const THIS_YEAR = new Date().getFullYear();
const BACKUP_DUE_MS = 30 * 864e5;

export default function App() {
  const [store, setStore] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    MemoryStore.open()
      .then((s) => {
        window.__memoryJar = { store: s }; // handy for debugging and end-to-end tests; data never leaves the device
        setStore(s);
      })
      .catch((e) => setError(e));
    if (navigator.storage?.persist) navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});
  }, []);

  if (error) {
    return (
      <div className="boot-error">
        <h1 className="display">Memory Jar</h1>
        <p>Local storage is unavailable in this browser mode ({error.message}). Private windows may block it.</p>
      </div>
    );
  }
  if (!store) return <div className="boot" aria-busy="true"><span className="boot__orb" /></div>;
  return <Shell store={store} />;
}

function Shell({ store }) {
  const version = useStoreVersion(store, ['change', 'identity', 'devices']);
  const wide = useMedia('(min-width: 900px)');
  const reducedMotion = useMedia('(prefers-reduced-motion: reduce)');
  const prefersDark = useMedia('(prefers-color-scheme: dark)');
  const [theme, setTheme] = useState(() => localStorage.getItem('mj-theme') || (prefersDark ? 'dark' : 'light'));
  const [year, setYear] = useState(() => {
    const ys = store.years();
    return store.memories().some((m) => m.date?.startsWith(String(THIS_YEAR))) || !ys.length ? THIS_YEAR : ys[0];
  });
  const [sheet, setSheet] = useState(null); // { kind, ...props }
  const [toast, setToast] = useState(null);
  const [hover, setHover] = useState(null);
  const [lastBackup, setLastBackup] = useState(Date.now());
  const sceneRef = useRef(null);
  const expectDrop = useRef(false);
  const prevIds = useRef(new Set());
  const freshRef = useRef(true);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', theme === 'dark' ? '#151233' : '#f6e9ff'));
  }, [theme]);

  useEffect(() => {
    store.getSetting('lastBackup', 0).then(setLastBackup);
  }, [store, version]);

  const memories = useMemo(() => store.memories(), [store, version]);
  const yearMemories = useMemo(() => memories.filter((m) => Number(m.date?.slice(0, 4)) === year), [memories, year]);
  const years = useMemo(() => {
    const ys = store.years();
    return ys.includes(year) ? ys : [year, ...ys].sort((a, b) => b - a);
  }, [store, version, year]); // eslint-disable-line react-hooks/exhaustive-deps

  // Items for the 3D jar. A new array identity tells the scene to update.
  // When the user just saved a memory, the ids that newly appear fall in through the lid.
  const { jarItems, dropIds, fresh } = useMemo(() => {
    const items = yearMemories.map((m) => ({ id: m.id, color: (MOODS[m.mood] || MOODS.joy).color }));
    const added = items.filter((i) => !prevIds.current.has(i.id));
    const drop = expectDrop.current && !freshRef.current && added.length > 0 && added.length <= 3 ? new Set(added.map((i) => i.id)) : undefined;
    if (drop) expectDrop.current = false;
    const wasFresh = freshRef.current;
    freshRef.current = false;
    prevIds.current = new Set(items.map((i) => i.id));
    return { jarItems: items, dropIds: drop, fresh: wasFresh };
  }, [yearMemories]);

  const notify = useCallback((title, description = '') => setToast({ title, description, key: Date.now() }), []);
  const open = useCallback((kind, props = {}) => {
    setHover(null);
    setSheet({ kind, ...props });
  }, []);
  const close = useCallback(() => setSheet(null), []);
  const changeYear = useCallback((y) => {
    freshRef.current = true;
    setYear(Number(y));
  }, []);

  const backupDue = memories.length >= 3 && Date.now() - lastBackup > BACKUP_DUE_MS;

  const ctx = useMemo(() => ({
    store, year, setYear: changeYear, memories, yearMemories, theme, open, close, notify,
    /** Call before saving a new memory so it drops into the jar instead of appearing. */
    expectDrop: (y) => {
      expectDrop.current = true;
      if (y !== year) changeYear(y);
    },
    scene: sceneRef,
  }), [store, year, changeYear, memories, yearMemories, theme, open, close, notify]);

  const dockItems = [
    { label: 'Jar', icon: <Icon icon={JarIcon} />, onClick: close, active: !sheet },
    { label: 'Year in review', icon: <Icon icon={Calendar03Icon} />, onClick: () => open('year'), active: sheet?.kind === 'year' },
    { separator: true },
    { label: 'Add a memory', icon: <Icon icon={Add01Icon} size={26} strokeWidth={2.2} />, onClick: () => open('compose'), className: 'dock-item--add' },
    { separator: true },
    { label: 'Relive', icon: <Icon icon={Cards02Icon} />, onClick: () => open('relive'), active: sheet?.kind === 'relive' },
    { label: 'Devices & sync', icon: <Icon icon={SmartPhone01Icon} />, onClick: () => open('devices'), active: sheet?.kind === 'devices' },
    { label: 'Backup', icon: <Icon icon={Archive02Icon} />, onClick: () => open('backup'), active: sheet?.kind === 'backup', badge: backupDue ? true : undefined },
  ];

  const sheetConfig = sheet && {
    compose: { title: sheet.memory ? 'Edit memory' : 'A new memory', eyebrow: sheet.memory ? formatDate(sheet.memory.date) : 'Write it down', body: <Composer memory={sheet.memory} /> },
    memory: { title: formatDate(sheet.id && store.get(sheet.id)?.date), eyebrow: 'Memory', body: <MemoryView id={sheet.id} /> },
    year: { title: `${year}, in review`, eyebrow: 'Year view', wide: true, body: <YearView /> },
    relive: { title: 'Relive', eyebrow: `${year} · swipe through`, body: <Relive /> },
    devices: { title: 'Devices & sync', eyebrow: 'Direct, no cloud', body: <Devices /> },
    backup: { title: 'Backup & restore', eyebrow: 'Your data, portable', body: <Backup /> },
  }[sheet.kind];

  const hovered = hover && store.get(hover.id);

  return (
    <AppContext.Provider value={ctx}>
      <JarStage
        items={jarItems}
        dropIds={dropIds}
        fresh={fresh}
        theme={theme}
        framing={wide ? { x: 0.17, y: 0.02 } : { x: 0, y: 0.13 }}
        reducedMotion={reducedMotion}
        focusId={sheet?.kind === 'memory' ? sheet.id : null}
        onSelect={(id) => open('memory', { id })}
        onHover={setHover}
        sceneRef={sceneRef}
      />
      <div className="grain" aria-hidden="true" />

      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true" />
          <span className="brand__name">Memory&nbsp;Jar</span>
        </div>
        <div className="topbar__right">
          <RubberSegment
            aria-label="Choose a year"
            items={years.slice(0, wide ? 5 : 3).map((y) => ({ value: String(y), label: String(y) }))}
            value={String(year)}
            onChange={changeYear}
            size="sm"
            trackColor="var(--seg-track)"
            thumbColor="var(--seg-thumb)"
            textColor="var(--ink-2)"
            activeTextColor="var(--seg-thumb-ink)"
            radius={999}
          />
          <button
            className="icon-btn icon-btn--glass"
            onClick={() => {
              const next = theme === 'dark' ? 'light' : 'dark';
              localStorage.setItem('mj-theme', next);
              setTheme(next);
            }}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            <Icon icon={theme === 'dark' ? Sun03Icon : Moon02Icon} />
          </button>
        </div>
      </header>

      <Hero wide={wide} onAdd={() => open('compose')} onRelive={() => open('relive')} />

      {hovered && !sheet && (
        <div className="tooltip" style={{ left: hover.x, top: hover.y }} role="tooltip">
          <span className="tooltip__date">{formatDate(hovered.date)}</span>
          <span>{hovered.text.length > 90 ? `${hovered.text.slice(0, 90)}…` : hovered.text}</span>
        </div>
      )}

      <div className="dock-host">
        <ClickSpark sparkColor={theme === 'dark' ? '#d9ccff' : '#8c7bff'} sparkCount={10} sparkRadius={34} disabled={reducedMotion}>
          <Dock
            items={dockItems}
            theme={theme}
            baseItemSize={wide ? 50 : 44}
            magnification={wide ? 72 : 44}
            panelHeight={wide ? 66 : 58}
            accentColor="#8c7bff"
            badgeColor="#ff7aa8"
            showLabels={wide}
          />
        </ClickSpark>
      </div>

      <Sheet open={!!sheet} title={sheetConfig?.title} eyebrow={sheetConfig?.eyebrow} wide={sheetConfig?.wide} onClose={close}>
        <Suspense fallback={<div className="spinner-wrap"><span className="spinner" /></div>}>{sheetConfig?.body}</Suspense>
      </Sheet>

      {toast && (
        <SwipeToast
          key={toast.key}
          title={toast.title}
          description={toast.description}
          background={theme === 'dark' ? '#2a2150' : '#1d1536'}
          color="#fbf7ff"
          fuseColor="#ff7aa8"
          radius={18}
          width={340}
          duration={3200}
          onClose={() => setToast(null)}
        />
      )}
    </AppContext.Provider>
  );
}
