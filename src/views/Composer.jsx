import { useEffect, useRef, useState } from 'react';
import { Image02Icon, Delete02Icon, Calendar03Icon } from '@hugeicons/core-free-icons';
import { MOODS } from '../data/store.js';
import { useApp, useMediaUrl } from '../app/hooks.js';
import { compressImage, todayIso } from '../ui/dom.js';
import ClickSpark from '../components/reactbits/ClickSpark.jsx';
import Icon from '../components/Icon.jsx';

export default function Composer({ memory }) {
  const { store, year, close, notify, expectDrop } = useApp();
  const [text, setText] = useState(memory?.text || '');
  const [date, setDate] = useState(memory?.date || (year === new Date().getFullYear() ? todayIso() : `${year}-01-01`));
  const [mood, setMood] = useState(memory?.mood || 'joy');
  const [tags, setTags] = useState(memory?.tags || []);
  const [tagDraft, setTagDraft] = useState('');
  const [photoHash, setPhotoHash] = useState(memory?.photo || null);
  const [photoBlob, setPhotoBlob] = useState(null);
  const [blobUrl, setBlobUrl] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const storedUrl = useMediaUrl(store, photoBlob ? null : photoHash);
  const textRef = useRef(null);

  useEffect(() => textRef.current?.focus(), []);
  useEffect(() => () => blobUrl && URL.revokeObjectURL(blobUrl), [blobUrl]);

  const takePhoto = async (file) => {
    if (!file?.type.startsWith('image/')) return;
    const blob = await compressImage(file);
    setPhotoBlob(blob);
    setPhotoHash(null);
    setBlobUrl(URL.createObjectURL(blob));
  };

  const addTag = (raw) => {
    const t = raw.trim().replace(/^#/, '').toLowerCase();
    if (t && !tags.includes(t) && tags.length < 12) setTags([...tags, t]);
    setTagDraft('');
  };

  const save = async (e) => {
    e.preventDefault();
    if (!text.trim()) return setError('Write a few words about the moment.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Pick a date.');
    setBusy(true);
    try {
      const hash = photoBlob ? await store.putMedia(photoBlob) : photoHash;
      const allTags = tagDraft.trim() ? [...new Set([...tags, tagDraft.trim().toLowerCase()])] : tags;
      const data = { text: text.trim(), date, mood, tags: allTags, photo: hash };
      if (memory) {
        await store.updateMemory(memory.id, data);
        notify('Saved', 'Your changes will sync to paired devices.');
      } else {
        expectDrop(Number(date.slice(0, 4)));
        await store.createMemory(data);
        notify('Dropped into your jar', `${MOODS[mood].label} · ${date}`);
      }
      close();
    } catch (err) {
      setError(/quota/i.test(err.message) ? 'This device is out of storage space.' : err.message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm('Delete this memory on all synced devices?')) return;
    await store.deleteMemory(memory.id);
    notify('Memory deleted');
    close();
  };

  const preview = blobUrl || storedUrl;

  return (
    <form className="composer" onSubmit={save} noValidate>
      <div className="paper" style={{ '--c': MOODS[mood].color }}>
        <label className="visually-hidden" htmlFor="memText">What happened?</label>
        <textarea
          id="memText"
          ref={textRef}
          className="paper__text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={5000}
          placeholder="What happened today that you want to remember?"
          rows={5}
        />
        <div className="paper__meta">
          <label className="pill-input">
            <Icon icon={Calendar03Icon} size={16} />
            <span className="visually-hidden">Date</span>
            <input type="date" value={date} max="9999-12-31" onChange={(e) => setDate(e.target.value)} required />
          </label>
          <span className="paper__count">{text.length ? `${text.length} chars` : ''}</span>
        </div>
      </div>

      <fieldset className="moods">
        <legend className="label">How did it feel?</legend>
        <div className="moods__row">
          {Object.entries(MOODS).map(([key, m]) => (
            <button
              key={key}
              type="button"
              className="mood"
              style={{ '--c': m.color }}
              aria-pressed={mood === key}
              onClick={() => setMood(key)}
            >
              <span className="mood__orb" aria-hidden="true" />
              <span className="mood__label">{m.label}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="field">
        <label className="label" htmlFor="tagInput">Tags</label>
        <div className="tags-input">
          {tags.map((t) => (
            <button type="button" key={t} className="chip chip--removable" onClick={() => setTags(tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`}>
              #{t} <span aria-hidden="true">×</span>
            </button>
          ))}
          <input
            id="tagInput"
            value={tagDraft}
            placeholder={tags.length ? 'Add…' : 'family, travel, firsts'}
            onChange={(e) => (e.target.value.endsWith(',') ? addTag(e.target.value.slice(0, -1)) : setTagDraft(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTag(tagDraft);
              } else if (e.key === 'Backspace' && !tagDraft && tags.length) setTags(tags.slice(0, -1));
            }}
            autoComplete="off"
          />
        </div>
      </div>

      <div className="field">
        <span className="label">Photo</span>
        {preview ? (
          <div className="photo-preview">
            <img src={preview} alt="Selected" />
            <button type="button" className="icon-btn icon-btn--float" onClick={() => { setPhotoBlob(null); setPhotoHash(null); setBlobUrl(null); }} aria-label="Remove photo">
              <Icon icon={Delete02Icon} size={18} />
            </button>
          </div>
        ) : (
          <label
            className={`dropzone${dragOver ? ' dropzone--over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); takePhoto(e.dataTransfer.files?.[0]); }}
          >
            <Icon icon={Image02Icon} size={26} />
            <span><b>Add a photo</b><br /><small>Drop it here, or tap to choose. It's resized and kept on this device.</small></span>
            <input type="file" accept="image/*" className="visually-hidden" onChange={(e) => takePhoto(e.target.files?.[0])} />
          </label>
        )}
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="actions">
        {memory && <button type="button" className="btn btn--danger" onClick={remove}>Delete</button>}
        <ClickSpark sparkColor={MOODS[mood].color} sparkCount={12} sparkRadius={40} style={{ height: 'auto', flex: 2 }}>
          <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
            {busy ? 'Saving…' : memory ? 'Save changes' : 'Drop into the jar'}
          </button>
        </ClickSpark>
      </div>
    </form>
  );
}
