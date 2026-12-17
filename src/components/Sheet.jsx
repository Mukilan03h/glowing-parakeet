import { useEffect, useRef } from 'react';
import { Cancel01Icon } from '@hugeicons/core-free-icons';
import Icon from './Icon.jsx';

/**
 * Modal sheet on a native <dialog>: focus trap, Esc to close and top-layer stacking for free.
 * Bottom sheet on phones, centred card on larger screens.
 */
export default function Sheet({ open, title, eyebrow, wide = false, onClose, children }) {
  const ref = useRef(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`sheet${wide ? ' sheet--wide' : ''}`}
      aria-label={title}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      {open && (
        <>
          <div className="sheet__grip" aria-hidden="true" />
          <header className="sheet__head">
            <div>
              {eyebrow && <p className="eyebrow">{eyebrow}</p>}
              <h2 className="sheet__title">{title}</h2>
            </div>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon icon={Cancel01Icon} />
            </button>
          </header>
          <div className="sheet__body">{children}</div>
        </>
      )}
    </dialog>
  );
}
