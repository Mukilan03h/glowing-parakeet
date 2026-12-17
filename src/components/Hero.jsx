import { Add01Icon, Cards02Icon } from '@hugeicons/core-free-icons';
import { useApp } from '../app/hooks.js';
import BlurText from './reactbits/BlurText.jsx';
import CountUp from './reactbits/CountUp.jsx';
import ShinyText from './reactbits/ShinyText.jsx';
import Icon from './Icon.jsx';

/** Off-centre editorial headline that sits beside the jar (top of screen on phones). */
export default function Hero({ wide, onAdd, onRelive }) {
  const { year, yearMemories, store, theme } = useApp();
  const n = yearMemories.length;
  const months = new Set(yearMemories.map((m) => m.date.slice(0, 7))).size;
  const photos = yearMemories.filter((m) => m.photo).length;
  const thisYear = year === new Date().getFullYear();
  const accent = n ? 'kept.' : thisYear ? 'waiting.' : 'empty.';

  return (
    <section className={`hero${wide ? ' hero--wide' : ''}`} aria-label={`${year} summary`}>
      <p className="hero__status">
        <span className="dot" aria-hidden="true" />
        <ShinyText
          text={`Private · stored only on ${store.identity.name}`}
          color={theme === 'dark' ? '#a99fd0' : '#8f86a8'}
          shineColor={theme === 'dark' ? '#ffffff' : '#23193d'}
          speed={3.2}
          delay={2}
        />
      </p>

      <h1 className="visually-hidden">Your {year}, {accent}</h1>
      <div className="hero__title display" key={year} aria-hidden="true">
        <BlurText text={`Your ${year},`} animateBy="words" delay={90} className="hero__line" />
        <BlurText text={accent} animateBy="letters" delay={60} className="hero__line hero__line--accent" />
      </div>

      {wide && (
        <p className="hero__lede">
          {n
            ? 'Every orb is a moment you chose to keep. Tap one to open it, or drag to turn the jar.'
            : 'Drop in the small things: a laugh, a view, a win. At the end of the year, the jar tells the story.'}
        </p>
      )}

      <dl className="hero__stats">
        <div><dt>Memories</dt><dd><CountUp key={`n${year}`} to={n} duration={1.2} /></dd></div>
        <div><dt>Months</dt><dd><CountUp key={`m${year}`} to={months} duration={1.2} /></dd></div>
        <div><dt>Photos</dt><dd><CountUp key={`p${year}`} to={photos} duration={1.2} /></dd></div>
      </dl>

      {wide && (
        <div className="hero__cta">
          <button className="btn btn--primary btn--lg" onClick={onAdd}>
            <Icon icon={Add01Icon} size={20} strokeWidth={2.2} /> Add a memory
          </button>
          <button className="btn btn--ghost btn--lg" onClick={onRelive} disabled={!n}>
            <Icon icon={Cards02Icon} size={20} /> Relive {year}
          </button>
        </div>
      )}
    </section>
  );
}
