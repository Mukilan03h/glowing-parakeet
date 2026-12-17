import { useMemo, useState } from 'react';
import { Search01Icon } from '@hugeicons/core-free-icons';
import { MOODS } from '../data/store.js';
import { useApp, useMediaUrl } from '../app/hooks.js';
import { formatDate } from '../ui/dom.js';
import SpotlightCard from '../components/reactbits/SpotlightCard.jsx';
import CountUp from '../components/reactbits/CountUp.jsx';
import Icon from '../components/Icon.jsx';

const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

function longestStreak(dates) {
  const days = [...new Set(dates)].sort().map((d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i && days[i] - days[i - 1] === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

function Thumb({ hash }) {
  const { store } = useApp();
  const url = useMediaUrl(store, hash);
  return url ? <img src={url} alt="" /> : <span className="thumb-empty" />;
}

export default function YearView() {
  const { yearMemories, memories, year, theme, open } = useApp();
  const [query, setQuery] = useState('');
  const spot = theme === 'dark' ? 'rgba(167, 150, 255, 0.22)' : 'rgba(140, 123, 255, 0.18)';
  const cardTheme = theme === 'dark' ? 'dark' : 'light';

  const stats = useMemo(() => {
    const byMonth = Array(12).fill(0);
    const moods = {};
    for (const m of yearMemories) {
      byMonth[Number(m.date.slice(5, 7)) - 1]++;
      moods[m.mood] = (moods[m.mood] || 0) + 1;
    }
    const top = Object.entries(moods).sort((a, b) => b[1] - a[1])[0];
    const maxMonth = Math.max(1, ...byMonth);
    const best = byMonth.indexOf(Math.max(...byMonth));
    return {
      byMonth, maxMonth, moods, top, best,
      photos: yearMemories.filter((m) => m.photo),
      streak: longestStreak(yearMemories.map((m) => m.date)),
      tags: Object.entries(yearMemories.flatMap((m) => m.tags || []).reduce((a, t) => ((a[t] = (a[t] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).slice(0, 5),
    };
  }, [yearMemories]);

  const q = query.trim().toLowerCase();
  const list = q ? memories.filter((m) => m.text.toLowerCase().includes(q) || m.tags?.some((t) => t.includes(q))) : yearMemories;
  const groups = useMemo(() => {
    const g = new Map();
    for (const m of list) {
      const k = m.date.slice(0, 7);
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(m);
    }
    return [...g];
  }, [list]);

  const topMood = stats.top && MOODS[stats.top[0]];

  return (
    <div className="year-view">
      {yearMemories.length > 0 && !q && (
        <div className="bento">
          <SpotlightCard className="tile tile--hero" spotlightColor={spot} theme={cardTheme}>
            <span className="tile__label">Memories kept</span>
            <span className="tile__big display"><CountUp to={yearMemories.length} duration={1.4} /></span>
            <span className="tile__sub">across {stats.byMonth.filter(Boolean).length} months of {year}</span>
          </SpotlightCard>

          <SpotlightCard className="tile tile--mood" spotlightColor={spot} theme={cardTheme} style={{ '--c': topMood?.color }}>
            <span className="tile__label">Top feeling</span>
            <span className="mood__orb mood__orb--xl" aria-hidden="true" />
            <span className="tile__mid display">{topMood?.label}</span>
            <span className="tile__sub">{stats.top?.[1]} of {yearMemories.length}</span>
          </SpotlightCard>

          <SpotlightCard className="tile tile--months" spotlightColor={spot} theme={cardTheme}>
            <span className="tile__label">Busiest month · {formatDate(`${year}-${String(stats.best + 1).padStart(2, '0')}-01`, { month: 'long' })}</span>
            <div className="bars" role="img" aria-label="Memories per month">
              {stats.byMonth.map((c, i) => (
                <div key={i} className="bars__col">
                  <span className="bars__bar" style={{ height: `${8 + (c / stats.maxMonth) * 92}%`, opacity: c ? 1 : 0.25 }} title={`${c}`} />
                  <span className="bars__m">{MONTHS[i]}</span>
                </div>
              ))}
            </div>
          </SpotlightCard>

          <SpotlightCard className="tile tile--photos" spotlightColor={spot} theme={cardTheme}>
            <span className="tile__label">Photos</span>
            {stats.photos.length ? (
              <div className="mosaic">{stats.photos.slice(0, 4).map((m) => <Thumb key={m.id} hash={m.photo} />)}</div>
            ) : <span className="tile__sub">No photos yet</span>}
            <span className="tile__mid display"><CountUp to={stats.photos.length} duration={1.2} /></span>
          </SpotlightCard>

          <SpotlightCard className="tile tile--streak" spotlightColor={spot} theme={cardTheme}>
            <span className="tile__label">Longest streak</span>
            <span className="tile__mid display"><CountUp to={stats.streak} duration={1} /> {stats.streak === 1 ? 'day' : 'days'}</span>
            <div className="chips">{stats.tags.map(([t, c]) => <span className="chip" key={t}>#{t} · {c}</span>)}</div>
          </SpotlightCard>

          <SpotlightCard className="tile tile--spectrum" spotlightColor={spot} theme={cardTheme}>
            <span className="tile__label">Mood spectrum</span>
            <div className="spectrum" role="img" aria-label="Share of each feeling">
              {Object.entries(MOODS).map(([k, m]) => stats.moods[k] ? <span key={k} style={{ flex: stats.moods[k], background: m.color }} title={`${m.label}: ${stats.moods[k]}`} /> : null)}
            </div>
            <div className="legend">{Object.entries(MOODS).filter(([k]) => stats.moods[k]).map(([k, m]) => <span key={k}><i style={{ background: m.color }} />{m.label}</span>)}</div>
          </SpotlightCard>
        </div>
      )}

      <div className="search">
        <Icon icon={Search01Icon} size={18} />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search every year…" aria-label="Search memories" />
      </div>

      {!list.length && <p className="empty muted">{q ? 'Nothing matches that.' : `No memories in ${year} yet. Tap + to drop in the first one.`}</p>}

      <div className="timeline">
        {groups.map(([month, items]) => (
          <section key={month} className="timeline__group">
            <h3 className="timeline__month display">{formatDate(`${month}-01`, { month: 'long', ...(q ? { year: 'numeric' } : {}) })}</h3>
            <ul>
              {items.map((m) => (
                <li key={m.id}>
                  <button className="entry" onClick={() => open('memory', { id: m.id })} style={{ '--c': (MOODS[m.mood] || MOODS.joy).color }}>
                    <span className="entry__day"><b>{Number(m.date.slice(8, 10))}</b>{formatDate(m.date, { weekday: 'short' })}</span>
                    <span className="entry__text">{m.text}</span>
                    {m.photo ? <span className="entry__thumb"><Thumb hash={m.photo} /></span> : <span className="mood__orb mood__orb--sm" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
