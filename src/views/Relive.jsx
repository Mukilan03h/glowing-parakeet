import { useMemo, useState } from 'react';
import { ShuffleIcon } from '@hugeicons/core-free-icons';
import { useApp } from '../app/hooks.js';
import Stack from '../components/reactbits/Stack.jsx';
import Icon from '../components/Icon.jsx';
import { MemoryCardFace } from './MemoryView.jsx';

const MAX_CARDS = 30;

/** Swipe through the year's memories as a stack of polaroids. */
export default function Relive() {
  const { yearMemories, year, open } = useApp();
  const [seed, setSeed] = useState(0);

  const picks = useMemo(() => {
    const list = [...yearMemories];
    if (seed) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    } else list.reverse(); // chronological
    return list.slice(0, MAX_CARDS);
  }, [yearMemories, seed]);

  if (!picks.length) {
    return <p className="empty muted">Your {year} jar is empty. Add a memory and come back to relive it.</p>;
  }

  return (
    <div className="relive">
      <div className="relive__stage">
        <Stack
          key={seed}
          cards={picks.map((m) => <MemoryCardFace key={m.id} memory={m} compact />)}
          layout="fan"
          visible={4}
          spread={0.45}
          depth={0.5}
          radius={22}
          tilt={18}
          threshold={70}
          sendToBackOnClick
        />
      </div>
      <p className="muted center">Swipe or tap the top card for the next memory · {picks.length} {picks.length === 1 ? 'card' : 'cards'}</p>
      <div className="actions">
        <button className="btn btn--ghost" onClick={() => setSeed((s) => s + 1)}>
          <Icon icon={ShuffleIcon} size={18} /> Shuffle
        </button>
        <button className="btn btn--primary" onClick={() => open('year')}>See the whole year</button>
      </div>
    </div>
  );
}
