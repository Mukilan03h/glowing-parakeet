import { useEffect, useRef, useState } from 'react';
import { detectTier, webglAvailable } from '../scene/quality.js';

/**
 * Hosts the Three.js scene. The scene module is loaded lazily so the UI paints first;
 * without WebGL it renders a lightweight 2D jar instead.
 */
export default function JarStage({ items, dropIds, fresh, theme, framing, reducedMotion, focusId, onSelect, onHover, sceneRef }) {
  const hostRef = useRef(null);
  const [scene, setScene] = useState(null);
  const [fallback, setFallback] = useState(false);
  const handlers = useRef({ onSelect, onHover });
  handlers.current = { onSelect, onHover };

  useEffect(() => {
    if (!webglAvailable()) {
      setFallback(true);
      return undefined;
    }
    let disposed = false;
    let instance = null;
    import('../scene/JarScene.js')
      .then(({ JarScene }) => {
        if (disposed) return;
        instance = new JarScene(hostRef.current, { tier: detectTier(), reducedMotion, theme });
        instance.addEventListener('select', (e) => handlers.current.onSelect?.(e.detail.id));
        instance.addEventListener('hover', (e) => handlers.current.onHover?.(e.detail));
        if (sceneRef) sceneRef.current = instance;
        setScene(instance);
      })
      .catch((err) => {
        console.warn('3D unavailable, using simple view', err);
        setFallback(true);
      });
    return () => {
      disposed = true;
      instance?.dispose();
      if (sceneRef) sceneRef.current = null;
    };
    // Created once; later prop changes are pushed through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scene?.setMemories(items, { dropIds, fresh });
    // items identity changes whenever memories change
  }, [scene, items]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => scene?.setTheme(theme), [scene, theme]);
  useEffect(() => scene?.setFraming(framing), [scene, framing.x, framing.y]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => scene?.focus(focusId), [scene, focusId]);

  if (fallback) {
    return (
      <div className="stage stage--fallback">
        <div className="fallback-jar" role="img" aria-label={`${items.length} memories in the jar`}>
          {items.slice(0, 80).map((m) => (
            <button key={m.id} className="orb" style={{ '--c': m.color }} aria-label="Open memory" onClick={() => onSelect?.(m.id)} />
          ))}
        </div>
      </div>
    );
  }
  return <div className="stage" ref={hostRef} />;
}
