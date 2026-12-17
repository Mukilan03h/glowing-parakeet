import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

/** Re-render whenever the store reports a change; returns a version number. */
export function useStoreVersion(store, types = ['change']) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!store) return undefined;
    const bump = () => setV((x) => x + 1);
    types.forEach((t) => store.addEventListener(t, bump));
    return () => types.forEach((t) => store.removeEventListener(t, bump));
  }, [store, types.join()]);
  return v;
}

const mq = (q) => (typeof matchMedia === 'undefined' ? null : matchMedia(q));
export function useMedia(query) {
  return useSyncExternalStore(
    (cb) => {
      const m = mq(query);
      m?.addEventListener('change', cb);
      return () => m?.removeEventListener('change', cb);
    },
    () => !!mq(query)?.matches,
  );
}

const urlCache = new Map();
/** Object URL for a content-addressed photo, cached for the session. */
export function useMediaUrl(store, hash) {
  const [url, setUrl] = useState(() => urlCache.get(hash) || null);
  const version = useStoreVersion(store);
  useEffect(() => {
    let live = true;
    if (!hash) return setUrl(null);
    if (urlCache.has(hash)) return setUrl(urlCache.get(hash));
    store.getMedia(hash).then((rec) => {
      if (!rec || !live) return;
      const u = URL.createObjectURL(rec.blob);
      urlCache.set(hash, u);
      setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [store, hash, version]);
  return url;
}
