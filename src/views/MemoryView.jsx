import { Edit02Icon } from '@hugeicons/core-free-icons';
import { MOODS } from '../data/store.js';
import { useApp, useMediaUrl } from '../app/hooks.js';
import { formatDate } from '../ui/dom.js';
import Icon from '../components/Icon.jsx';

/** Polaroid-style card for one memory. */
export function MemoryCardFace({ memory, compact = false }) {
  const { store } = useApp();
  const url = useMediaUrl(store, memory.photo);
  const mood = MOODS[memory.mood] || MOODS.joy;
  return (
    <article className={`polaroid${compact ? ' polaroid--compact' : ''}`} style={{ '--c': mood.color }}>
      <div className="polaroid__photo">
        {url ? <img src={url} alt="" draggable={false} /> : <div className="polaroid__wash"><span className="mood__orb mood__orb--xl" /></div>}
        {memory.photo && !url && <span className="polaroid__missing">Photo is on another device</span>}
      </div>
      <div className="polaroid__body">
        <p className="polaroid__date">{formatDate(memory.date, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <p className={`polaroid__text${compact ? ' clamp-4' : ''}`}>{memory.text}</p>
        <div className="polaroid__foot">
          <span className="mood-tag"><span className="mood__orb mood__orb--sm" />{mood.label}</span>
          {memory.tags?.map((t) => <span key={t} className="chip">#{t}</span>)}
        </div>
      </div>
    </article>
  );
}

export default function MemoryView({ id }) {
  const { store, open } = useApp();
  const memory = store.get(id);
  if (!memory) return <p className="muted">This memory was deleted.</p>;
  return (
    <>
      <MemoryCardFace memory={memory} />
      <div className="actions">
        <button className="btn btn--ghost" onClick={() => open('compose', { memory })}>
          <Icon icon={Edit02Icon} size={18} /> Edit
        </button>
      </div>
    </>
  );
}
