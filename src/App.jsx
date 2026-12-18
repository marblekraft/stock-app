import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import { shrink } from './photos';
import { Top } from './ui';
import { Menu, ManageModels, LogScreen, UsersScreen } from './Owner';

const CATS = ['All', 'Murti', 'Mandir', 'Tulsi Pot', 'Other'];
const MODEL_CATEGORIES = ['Murti', 'Mandir', 'Tulsi Pot'];
const OTHER_CATEGORY = '__other__';
const sizeIsOptional = (category) => category !== 'Murti';
const AVAIL = [['in_stock', 'In stock'], ['past', 'Past work']];
const MAX_IMAGES = 10;
const rupees = (n) => (n > 0 ? '₹ ' + n.toLocaleString('en-IN') : '');
const Tag = ({ tone, children }) => <span className={'tag ' + tone}>{children}</span>;
function Photo({ photo, preview = false, width, height, className, loading = 'lazy', fetchPriority = 'auto' }) {
  const src = preview ? api.photoPreviewUrl(photo) : api.photoUrl(photo);
  if (!src) return null;
  return (
    <img
      className={className}
      src={src}
      width={width || photo.w || 600}
      height={height || photo.h || 400}
      alt=""
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
    />
  );
}
const stateTag = (c) => (c.in_stock ? ['green', c.in_stock + ' in stock'] : c.reserved ? ['blue', c.reserved + ' reserved'] : ['grey', 'Past work']);

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function Viewer({ v, close }) {
  const [rw, rh] = v.ratio;
  const k = Math.min(366 / rw, 600 / rh);
  const d = gcd(rw, rh);
  const text = rw / d <= 20 ? rw / d + ':' + rh / d : (rw / rh).toFixed(2) + ':1';
  return (
    <div className="viewer" role="dialog" aria-label={v.title + ' photo'}>
      <div className="vtop"><span>{v.title}</span><button aria-label="Close photo" onClick={close}>✕</button></div>
      <div className="vbody">
        <div style={{ width: rw * k, height: rh * k, borderRadius: 8, backgroundColor: '#eceae6', backgroundImage: v.photo ? 'none' : v.image }}>
          {v.photo && <Photo photo={v.photo} className="viewer-photo" loading="eager" fetchPriority="high" />}
        </div>
      </div>
      <div className="vcap">Original ratio {text}</div>
    </div>
  );
}

function Login({ onDone }) {
  const setup = api.needsSetup();
  const [name, setName] = useState('');
  const [u, setU] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    const call = setup ? api.setupOwner({ name, username: u, pin }) : api.login(u, pin);
    call.then(
      (user) => onDone(user, setup),
      (x) => { setErr(x.message); setBusy(false); }
    );
  };
  return (
    <form className="login" onSubmit={submit}>
      <h1>{setup ? 'Create Owner Account' : 'Sign in'}</h1>
      {setup && (
        <label>Name
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" disabled={busy} />
        </label>
      )}
      <label>Username
        <input className="field" value={u} onChange={(e) => setU(e.target.value)} autoCapitalize="none" autoComplete="username" disabled={busy} />
      </label>
      <label>6-digit PIN
        <input className="field" type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete={setup ? 'new-password' : 'current-password'} disabled={busy} />
      </label>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn primary" disabled={busy || (setup && !name.trim()) || !u.trim() || pin.length !== 6}>
        {busy ? (setup ? 'Creating account…' : 'Signing in…') : (setup ? 'Create Owner Account' : 'Sign in')}
      </button>
    </form>
  );
}

function AddStock({ user, close, openNew, done }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [m, setM] = useState(null);
  const [n, setN] = useState(1);
  const [err, setErr] = useState('');
  useEffect(() => { api.listModels({ q, limit: 6 }).then((r) => setRes(r.items)); }, [q]);
  const add = () =>
    api.addStock(user, m.id, n).then(
      () => done(n + (n === 1 ? ' piece' : ' pieces') + ' added to ' + m.name + (m.size ? ' ' + m.size : '') + '.'),
      (e) => setErr(e.message)
    );
  return (
    <div className="sheet" role="dialog" aria-label="Add stock">
      <div className="stop"><h1>Add stock</h1><button className="x" aria-label="Close" onClick={close}>✕</button></div>
      <div className="scroll">
        {!m ? (
          <>
            <label className="label" htmlFor="sq" style={{ marginTop: 0 }}>Which model?</label>
            <input id="sq" className="field" placeholder="Search models" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="pick">
              {res.map((x) => (
                <li key={x.id}>
                  <button onClick={() => setM(x)}>
                    <span className="mini" style={{ backgroundImage: api.coverPhoto(x) ? undefined : api.cover(x) }}>
                      <Photo photo={api.coverPhoto(x)} preview width={56} height={56} />
                    </span>
                    <span><span className="name">{x.name}</span><span className="sub">{x.category}{x.size && ` · ${x.size}`} · {x.material}</span></span>
                  </button>
                </li>
              ))}
            </ul>
            {res.length === 0 && <p className="empty">No models match.</p>}
            {api.can.createModel(user) && <button className="btn" onClick={openNew}>+ New model</button>}
          </>
        ) : (
          <>
            <div className="brow">
              <div className="mini" style={{ backgroundImage: api.coverPhoto(m) ? undefined : api.cover(m) }}>
                <Photo photo={api.coverPhoto(m)} preview width={56} height={56} />
              </div>
              <div><div className="name">{m.name}</div><p className="sub">{m.category}{m.size && ` · ${m.size}`} · {m.material}</p></div>
              <button className="btn" style={{ width: 'auto', fontSize: 14, fontWeight: 500, padding: '0 14px', color: 'var(--text)' }} onClick={() => { setM(null); setErr(''); }}>Change</button>
            </div>
            <span className="label">How many pieces?</span>
            <span className="two" style={{ marginTop: 8 }}>
              <button className="btn" aria-label="Fewer pieces" onClick={() => setN(Math.max(1, n - 1))}>−</button>
              <strong className="count">{n}</strong>
              <button className="btn" aria-label="More pieces" onClick={() => setN(Math.min(50, n + 1))}>+</button>
            </span>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn primary" style={{ width: '100%', marginTop: 24 }} onClick={add}>Add {n} {n === 1 ? 'piece' : 'pieces'}</button>
          </>
        )}
      </div>
    </div>
  );
}

const BATCH = 40;
const memo = { q: '', cat: 'All', avail: 'any', top: 0 }; // remembered while a model is open

function List({ user, sel, toggle, open, openBasket, logout, newModel }) {
  const [q, setQ] = useState(memo.q);
  const [cat, setCat] = useState(memo.cat);
  const [avail, setAvail] = useState(memo.avail);
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [total, setTotal] = useState(0);
  const [view, setView] = useState(null);
  const [sheet, setSheet] = useState(false);
  const [note, setNote] = useState('');
  const [tick, setTick] = useState(0);
  const [showTop, setShowTop] = useState(false);
  const [pct, setPct] = useState(0);
  const box = useRef(null);
  const restored = useRef(false);
  useEffect(() => { memo.q = q; memo.cat = cat; memo.avail = avail; }, [q, cat, avail]);
  useEffect(() => {
    api.listModels({ q, cat, avail: api.SHOW_STOCK ? avail : 'any', limit: BATCH, showHidden: api.can.editModels(user) }).then((r) => { setItems(r.items); setNext(r.next); setTotal(r.total); });
  }, [q, cat, avail, tick]);
  useEffect(() => {
    if (items && !restored.current && box.current) { box.current.scrollTop = memo.top; restored.current = true; }
  }, [items]);
  const toTop = () => { memo.top = 0; if (box.current) box.current.scrollTop = 0; };
  const more = () => api.listModels({ q, cat, avail: api.SHOW_STOCK ? avail : 'any', cursor: next, limit: BATCH, showHidden: api.can.editModels(user) }).then((r) => { setItems((x) => [...x, ...r.items]); setNext(r.next); });
  const full = sel.length >= MAX_IMAGES;
  return (
    <>
      <Top
        user={user}
        title={api.SHOW_STOCK ? 'Stock' : 'Gallery'}
        right={api.SHOW_STOCK ? <button className="btn" onClick={() => { setNote(''); setSheet(true); }}>+ Add stock</button> : null}
      />
      <div className="scroll list" ref={box} onScroll={(e) => {
        const el = e.currentTarget;
        memo.top = el.scrollTop;
        setShowTop(el.scrollTop > el.clientHeight);
        setPct(Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)));
      }}>
        <label className="sub" htmlFor="q" style={{ position: 'absolute', left: -9999 }}>Search models</label>
        <input id="q" className="field" style={{ marginTop: 0 }} placeholder="Search models" value={q} onChange={(e) => { setQ(e.target.value); toTop(); }} />
        <div className="chips">
          {CATS.map((c) => (
            <button key={c} className={'chip' + (c === cat ? ' on' : '')} aria-pressed={c === cat} onClick={() => { setCat(c); toTop(); }}>{c}</button>
          ))}
        </div>
        {api.SHOW_STOCK && (
          <div className="chips tight">
            {AVAIL.map(([k, label]) => (
              <button key={k} className={'chip' + (avail === k ? ' on' : '')} aria-pressed={avail === k} onClick={() => { setAvail(avail === k ? 'any' : k); toTop(); }}>{label}</button>
            ))}
          </div>
        )}
        {note && <p className="banner ok" role="status">{note}</p>}
        {!items && <div className="loading" role="status"><span className="spin" aria-hidden="true" />Loading models…</div>}
        {items && (
          <>
            <div className="grid">
              {items.map((m, index) => {
                const picked = sel.some((x) => x.modelId === m.id);
                const [tone, text] = m.hidden ? ['grey', 'Hidden'] : stateTag(api.counts(m));
                const photo = api.coverPhoto(m);
                const priority = index < 4;
                return (
                  <div className="card" key={m.id}>
                    <button
                      className="thumb"
                      aria-label={'View ' + m.name + ' photo'}
                      style={{ backgroundImage: photo ? undefined : api.cover(m) }}
                      onClick={() => setView({ title: m.name, ratio: photo ? [photo.w, photo.h] : m.ratio, photo, image: api.cover(m) })}
                    >
                      <Photo photo={photo} preview width={600} height={400} loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : 'auto'} />
                    </button>
                    <div>
                      <div className="name"><a href="#" onClick={(e) => { e.preventDefault(); open(m.id); }} style={{ color: 'inherit', textDecoration: 'none' }}>{m.name}</a></div>
                      <p className="sub">{m.category}{m.size && ` · ${m.size}`}</p>
                      <p className="sub" style={{ fontSize: 12 }}>{m.material}</p>
                    </div>
                    <div className="meta">
                      {api.SHOW_STOCK || m.hidden ? <Tag tone={tone}>{text}</Tag> : <span className="sub">{rupees(m.price)}</span>}
                      <button className={'sel' + (picked ? ' on' : '')} aria-pressed={picked} aria-label={(picked ? 'Deselect ' : 'Select ') + m.name} disabled={!picked && full} onClick={() => toggle(m.id)}><span>{picked ? '✓' : '+'}</span></button>
                    </div>
                  </div>
                );
              })}
            </div>
            {total === 0 && <p className="empty">No models match your search.</p>}
            {next !== null && <button className="btn" style={{ width: '100%', marginTop: 16 }} onClick={more}>Show more models</button>}
            <p className="sub" style={{ textAlign: 'center', marginTop: 16 }}>{total} {total === 1 ? 'model' : 'models'}</p>
          </>
        )}
      </div>
      {sel.length > 0 && (
        <div className="bar">
          <div><div className="name">{sel.length} selected</div><p className="sub" style={{ fontSize: 12 }}>{sel.length} of {MAX_IMAGES} images</p></div>
          <button className="btn primary" onClick={openBasket}>Review &amp; Share</button>
        </div>
      )}
      {showTop && (
        <button
          className="totop"
          aria-label={'Back to top, ' + Math.round(pct * 100) + '% scrolled'}
          style={{ bottom: sel.length > 0 ? 'calc(160px + env(safe-area-inset-bottom))' : 'calc(88px + env(safe-area-inset-bottom))' }}
          onClick={() => box.current.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
        >
          <svg className="ring" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
            <circle cx="24" cy="24" r="22" fill="none" stroke="#e7e5e4" strokeWidth="3" />
            <circle cx="24" cy="24" r="22" fill="none" stroke="#1c1917" strokeWidth="3" strokeLinecap="round" strokeDasharray={138.23} strokeDashoffset={138.23 * (1 - pct)} transform="rotate(-90 24 24)" />
          </svg>
          <svg className="arrow" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        </button>
      )}
      {view && <Viewer v={view} close={() => setView(null)} />}
      {sheet && <AddStock user={user} close={() => setSheet(false)} openNew={() => { setSheet(false); newModel(); }} done={(msg) => { setSheet(false); setNote(msg); setTick((x) => x + 1); }} />}
    </>
  );
}

function Model({ user, id, back, sel, toggle, share, flash, addUndo, onDeleted }) {
  const [m, setM] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(1);
  const [view, setView] = useState(null);
  const [edit, setEdit] = useState({ name: '', category: 'Murti', customCategory: '', size: '', material: 'Natural Marble', price: '' });
  const load = () => api.getModel(id).then((x) => {
    setM({ ...x, pieces: [...x.pieces] });
    const isCustomCategory = !MODEL_CATEGORIES.includes(x.category);
    setEdit({
      name: x.name,
      category: isCustomCategory ? OTHER_CATEGORY : x.category,
      customCategory: isCustomCategory ? x.category : '',
      size: x.size,
      material: x.material,
      price: x.price > 0 ? String(x.price) : '',
    });
  });
  useEffect(() => { load(); }, [id]);
  const run = (p, doneMsg) => {
    setErr('');
    setBusy(true);
    p.then(
      (result) => {
        if (result?.undoToken) addUndo(result.undoToken, doneMsg || 'Model updated', m.id);
        return load().then(() => { if (!result?.undoToken && doneMsg) flash(doneMsg); });
      },
      (e) => setErr(e.message)
    ).finally(() => setBusy(false));
  };
  if (!m) return (<><Top user={user} title="Loading…" back={back} /><div className="loading" role="status"><span className="spin" aria-hidden="true" />Loading model…</div></>);
  const c = api.counts(m);
  const pickedPhotos = sel.filter((x) => x.modelId === m.id);
  const picked = pickedPhotos.length > 0;
  const full = sel.length >= MAX_IMAGES;
  const tag = (p) => (p.status === 'in_stock' ? 'Customisable' : 'Can be recreated');
  const change = (p, v) => {
    if (v !== 'sold') return run(api.setStatus(user, m.id, p.id, v), 'Status updated');
    const price = Number(window.prompt('Sold price (₹)', m.price || '')); // replace with a proper sheet later
    if (price > 0) run(api.setStatus(user, m.id, p.id, 'sold', price), 'Marked as sold');
  };
  const pickMorePhotos = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    setErr('');
    setBusy(true);
    try {
      const out = await Promise.all(files.map((x) => shrink(x, 2000, !api.STATIC_MODE)));
      const result = await api.addPhotos(user, m.id, out);
      addUndo(result.undoToken, `Added ${out.length} ${out.length === 1 ? 'photo' : 'photos'}`, m.id);
      await load();
    } catch (x) {
      setErr(x.message || 'Could not add photos');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Top user={user} title={m.name} back={back} />
      <div className="scroll">
        <button
          className="hero"
          aria-label={'View ' + m.name + ' photo'}
          style={{ backgroundImage: api.coverPhoto(m) ? undefined : api.cover(m) }}
          onClick={() => setView({ title: m.name, ratio: m.ratio, photo: api.coverPhoto(m), image: api.cover(m) })}
        >
          <Photo photo={api.coverPhoto(m)} width={600} height={400} loading="eager" fetchPriority="high" />
        </button>
        {m.photos && m.photos.length > 0 && (
          <div className="strip">
            {m.photos.map((p, i) => {
              const pSel = sel.some((x) => x.modelId === m.id && x.photoId === p.id);
              return (
                <div className="strip-item" key={p.id}>
                  <button className="stripimg" aria-label={'View photo ' + (i + 1)} onClick={() => setView({ title: m.name, ratio: [p.w, p.h], photo: p, image: api.photoBg(p) })}>
                    <Photo photo={p} preview width={72} height={72} />
                  </button>
                  <button
                    type="button"
                    className={'strip-sel' + (pSel ? ' on' : '')}
                    aria-pressed={pSel}
                    aria-label={(pSel ? 'Deselect photo ' : 'Select photo ') + (i + 1)}
                    disabled={!pSel && full}
                    onClick={() => toggle(m.id, p.id)}
                  >
                    {pSel ? '✓' : '+'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <p className="sub">{m.category}{m.size && ` · ${m.size}`} <Tag tone="grey">{m.material}</Tag></p>
        {m.price > 0 && <p className="price">{rupees(m.price)}</p>}
        {api.SHOW_STOCK && (
          <>
            <div className="tags"><Tag tone="green">{c.in_stock} in stock</Tag><Tag tone="blue">{c.reserved} reserved</Tag><Tag tone="grey">{c.sold} sold</Tag></div>
            <div className="row">
              <strong>Pieces</strong>
              <span>
                <input className="num" type="number" min="1" max="50" value={n} onChange={(e) => setN(+e.target.value)} aria-label="Number of pieces to add" />{' '}
                <button className="btn" disabled={busy} onClick={() => run(api.addStock(user, m.id, n), `Added ${n} ${n === 1 ? 'piece' : 'pieces'}`)}>+ Add stock</button>
              </span>
            </div>
            {m.pieces.length === 0 && <p className="sub">No pieces yet. Use Add stock.</p>}
            {m.pieces.map((p, i) => (
              <div className="piece" key={p.id}>
                <div>
                  <div className="name">Piece {i + 1}</div>
                  {m.material === 'Natural Marble' && (api.can.setMadeToOrder(user)
                    ? <label className="sw"><input type="checkbox" role="switch" checked={p.madeToOrder} disabled={busy} onChange={(e) => run(api.setMadeToOrder(user, m.id, p.id, e.target.checked), 'Updated')} />{tag(p)}</label>
                    : p.madeToOrder && <p className="sub">{tag(p)}</p>)}
                </div>
                <select className={'status ' + p.status} aria-label={'Status of piece ' + (i + 1)} value={p.status} disabled={busy || (p.status === 'sold' && !api.can.changeSold(user))} onChange={(e) => change(p, e.target.value)}>
                  <option value="in_stock">In stock</option>
                  <option value="reserved">Reserved</option>
                  <option value="sold">Sold</option>
                </select>
              </div>
            ))}
          </>
        )}
        {err && <p className="err" role="alert">{err}</p>}
        {api.can.editModels(user) && (
          <section className="panel form">
            <p className="label" style={{ marginTop: 0 }}>Owner tools</p>
            <label>Name<input className="field" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} disabled={busy} /></label>
            <label>Category
              <select className="field" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} disabled={busy}>
                <option value="Murti">Murti</option><option value="Mandir">Mandir</option><option value="Tulsi Pot">Tulsi Pot</option><option value={OTHER_CATEGORY}>Other</option>
              </select>
            </label>
            {edit.category === OTHER_CATEGORY && <label>Category name<input className="field" required maxLength={40} value={edit.customCategory} onChange={(e) => setEdit({ ...edit, customCategory: e.target.value })} disabled={busy} /></label>}
            <label>Size{sizeIsOptional(edit.category) ? ' (optional)' : ''}<input className="field" required={!sizeIsOptional(edit.category)} value={edit.size} onChange={(e) => setEdit({ ...edit, size: e.target.value })} disabled={busy} /></label>
            <label>Material
              <select className="field" value={edit.material} onChange={(e) => setEdit({ ...edit, material: e.target.value })} disabled={busy}><option>Natural Marble</option><option>Marble Dust</option></select>
            </label>
            <label>Selling price (₹, optional)<input className="field" type="number" min="1" placeholder="Optional" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} disabled={busy} /></label>
            <span className="two" style={{ marginTop: 12 }}>
              <button
                className="btn primary"
                style={{ flex: 1 }}
                disabled={busy}
                onClick={() => run(
                  api.updateModel(user, m.id, {
                    ...edit,
                    category: edit.category === OTHER_CATEGORY ? edit.customCategory.trim() : edit.category,
                    price: edit.price.trim() === '' ? null : Number(edit.price),
                  }),
                  'Model details saved'
                )}
              >
                {busy ? 'Saving…' : 'Save details'}
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => run(
                  api.updateModel(user, m.id, { hidden: !m.hidden }),
                  m.hidden ? 'Model shown in list' : 'Model hidden from list'
                )}
              >
                {m.hidden ? 'Show in list' : 'Hide from list'}
              </button>
            </span>
            <span className="label">Photos ({m.photos?.length || 0} of 12)</span>
            {m.photos?.length > 0 && (
              <div className="shots">
                {m.photos.map((p, i) => (
                  <div className="shot" key={p.id}>
                    <Photo photo={p} preview width={72} height={72} />
                    <button
                      type="button"
                      aria-label={'Remove photo ' + (i + 1)}
                      disabled={busy}
                      onClick={() => run(api.removePhoto(user, m.id, p.id), 'Photo removed')}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            {(m.photos?.length || 0) < 12 && (
              <label className="btn addphoto" style={{ marginTop: 4 }}>
                {busy ? 'Uploading…' : '+ Add photos'}
                <input className="vh" type="file" accept="image/*,.heic,.heif" multiple disabled={busy} onChange={pickMorePhotos} />
              </label>
            )}
            <button
              className="btn danger"
              style={{ width: '100%', marginTop: 16 }}
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`Delete "${m.name}" and all its stock and photos? You can undo this for 20 seconds.`)) return;
                setBusy(true);
                api.deleteModel(user, m.id).then(
                  (result) => {
                    addUndo(result.undoToken, `Deleted ${m.name}`, m.id);
                    onDeleted();
                  },
                  (error) => setErr(error.message)
                ).finally(() => setBusy(false));
              }}
            >
              Delete whole model
            </button>
            <p className="hint">Deletion becomes permanent after the Undo period.</p>
          </section>
        )}
      </div>
      <div className="bar">
        <button className="btn primary" style={{ flex: 1 }} onClick={() => share(m.id, picked ? null : (m.photos?.[0]?.id || null))}>
          {picked ? `Share (${pickedPhotos.length})` : 'Share'}
        </button>
        <button className="btn" aria-pressed={picked} onClick={() => toggle(m.id, m.photos?.[0]?.id || null)}>
          {picked ? `Selected (${pickedPhotos.length})` : '+ Select'}
        </button>
      </div>
      {view && <Viewer v={view} close={() => setView(null)} />}
    </>
  );
}

function Basket({ user, ids, back, remove, flash }) {
  const [d, setD] = useState(null);
  const [files, setFiles] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let active = true;
    setFiles([]);
    if (!ids.length) { setD({ items: [], notReady: 0 }); setMsg(''); return; }
    api.prepareShare(ids).then((r) => {
      if (!active) return;
      setD(r);
      const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
      setMsg(
        api.SHOW_STOCK
          ? ['Hello! Pieces we discussed:', ...r.items.map((i) => `• ${i.name}${i.size ? ' ' + i.size : ''}: ${lower(i.label.text)}${i.label.tone === 'green' && i.price > 0 ? ' (' + rupees(i.price) + ')' : ''}`)].join('\n')
          : ['Hello! Models we discussed:', ...r.items.map((i) => `• ${i.name}${i.size ? ' ' + i.size : ''}${i.price > 0 ? ' (' + rupees(i.price) + ')' : ''}`)].join('\n')
      );
    }, (e) => { if (active) setErr(e.message); });
    api.shareFiles(ids).then((f) => { if (active) setFiles(f); }).catch(() => {});
    return () => { active = false; };
  }, [ids]);
  const openWa = (url) => window.open(url, '_blank', 'noopener,noreferrer');
  const send = () => {
    api.logShare(user, ids);
    const fallback = () => openWa('https://wa.me/?text=' + encodeURIComponent(msg));
    if (files.length && navigator.canShare && navigator.canShare({ files })) {
      return navigator.share({ files, text: msg }).catch((e) => { if (e?.name !== 'AbortError') fallback(); });
    }
    if (navigator.share) {
      return navigator.share({ text: msg }).catch((e) => { if (e?.name !== 'AbortError') fallback(); });
    }
    fallback();
  };
  const openWaWeb = () => {
    api.logShare(user, ids);
    openWa('https://web.whatsapp.com/send?text=' + encodeURIComponent(msg));
  };
  const copyMsg = async () => {
    try {
      await navigator.clipboard.writeText(msg);
      flash('Message copied');
    } catch {
      flash('Could not copy message', 'err');
    }
  };
  const savePhotos = () => {
    if (!files.length) return flash('No photos to save', 'err');
    for (const f of files) {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name || 'model.jpg';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    flash(`Saved ${files.length} ${files.length === 1 ? 'photo' : 'photos'}`);
  };
  const canShareFiles = Boolean(typeof navigator !== 'undefined' && navigator.canShare && files.length && navigator.canShare({ files }));
  return (
    <>
      <Top user={user} title="Share" />
      <div className="scroll">
        <p className="sub">{ids.length} items · {ids.length} of {MAX_IMAGES} images</p>
        {err && <p className="err" role="alert">{err}</p>}
        {!d && ids.length > 0 && <div className="loading" role="status"><span className="spin" aria-hidden="true" />Loading selected models…</div>}
        {api.SHOW_STOCK && d && d.notReady > 0 && <p className="banner" role="status">{d.notReady} of {d.items.length} items are not in ready stock. The message says which.</p>}
        {d && d.items.length === 0 && <p className="empty">Nothing selected yet. Tap the circle on a model in {api.SHOW_STOCK ? 'Stock' : 'Gallery'} to add it here.</p>}
        {d && d.items.map((i) => (
          <div className="brow" key={i.key}>
            <div className="mini" style={{ backgroundImage: i.imageUrl ? undefined : i.bg }}>
              {i.imageUrl && <img className="mini-image" src={i.imageUrl} width={56} height={56} alt="" loading="lazy" decoding="async" />}
            </div>
            <div><div className="name">{i.name}</div>{i.size && <p className="sub">{i.size}</p>}{api.SHOW_STOCK ? <Tag tone={i.label.tone}>{i.label.text}</Tag> : (i.price > 0 && <p className="sub">{rupees(i.price)}</p>)}</div>
            <button aria-label={'Remove ' + i.name} onClick={() => remove(i.modelId, i.photoId)}>✕</button>
          </div>
        ))}
        <label className="label" htmlFor="msg">Message</label>
        <textarea id="msg" className="msg" value={msg} onChange={(e) => setMsg(e.target.value)} />
        {d && d.items.length > 0 && (
          <>
            <span className="two" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={copyMsg}>Copy message</button>
              {files.length > 0 && <button type="button" className="btn" onClick={savePhotos}>Save photos ({files.length})</button>}
              <button type="button" className="btn" onClick={openWaWeb}>Open WhatsApp Web</button>
            </span>
            {!canShareFiles && (
              <p className="hint" style={{ marginTop: 8 }}>
                Tip: On a phone, <strong>Send via WhatsApp</strong> lets you pick <strong>WhatsApp Business</strong> with photos attached. On desktop/web, use <strong>Save photos</strong> + <strong>Copy message</strong> and paste into your open WhatsApp Business Web tab.
              </p>
            )}
          </>
        )}
      </div>
      <div className="bar"><button className="btn primary" style={{ flex: 1 }} onClick={send} disabled={!d || d.items.length === 0}>Send via WhatsApp</button></div>
    </>
  );
}

function NewModel({ user, back, done }) {
  const [f, setF] = useState({ name: '', category: 'Murti', customCategory: '', num: '', unit: 'ft', material: 'Natural Marble', price: '' });
  const [photos, setPhotos] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const optionalSize = sizeIsOptional(f.category);
  const pick = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    setBusy(true);
    setErr('');
    try {
      const out = await Promise.all(files.map((x) => shrink(x, 2000, !api.STATIC_MODE)));
      setPhotos((p) => [...p, ...out].slice(0, 12));
    } catch (x) {
      setErr(x.message || 'A photo could not be read. Try another one.');
    }
    setBusy(false);
  };
  const save = () => {
    if (!optionalSize && !(Number(f.num) > 0)) return setErr('Enter the size');
    if (f.num && !(Number(f.num) > 0)) return setErr('Enter a valid size');
    setErr('');
    setSaving(true);
    const price = f.price.trim() === '' ? null : Number(f.price);
    const size = f.num ? f.num + ' ' + f.unit : '';
    const category = f.category === OTHER_CATEGORY ? f.customCategory.trim() : f.category;
    api.createModel(user, { name: f.name, category, size, material: f.material, price, photos })
      .then((m) => done(m.id, m.name), (x) => { setErr(x.message); setSaving(false); });
  };
  return (
    <>
      <Top user={user} title="New model" back={back} />
      <div className="scroll form">
        <label>Name<input className="field" value={f.name} onChange={set('name')} disabled={saving} /></label>
        <label>Category
          <select className="field" value={f.category} onChange={set('category')} disabled={saving}>
            <option value="Murti">Murti</option><option value="Mandir">Mandir</option><option value="Tulsi Pot">Tulsi Pot</option><option value={OTHER_CATEGORY}>Other</option>
          </select>
        </label>
        {f.category === OTHER_CATEGORY && <label>Category name<input className="field" required maxLength={40} value={f.customCategory} onChange={set('customCategory')} disabled={saving} /></label>}
        <label>Size{optionalSize ? ' (optional)' : ''}
          <span className="two">
            <input className="field" type="number" min="0" step="any" inputMode="decimal" value={f.num} onChange={set('num')} required={!optionalSize} disabled={saving} />
            <select className="field" style={{ width: 96, flex: 'none' }} aria-label="Unit" value={f.unit} onChange={set('unit')} disabled={saving}><option>ft</option><option>in</option></select>
          </span>
        </label>
        <label>Material
          <select className="field" value={f.material} onChange={set('material')} disabled={saving}><option>Natural Marble</option><option>Marble Dust</option></select>
        </label>
        <label>Selling price (₹, optional)<input className="field" type="number" min="0" inputMode="numeric" placeholder="Optional" value={f.price} onChange={set('price')} disabled={saving} /></label>
        <span className="label">Photos ({photos.length}). The first one is the cover.</span>
        <div className="shots">
          {photos.map((p, i) => (
            <div className="shot" key={p.url || `${p.fileName || 'photo'}-${i}`}>
              <Photo photo={p} width={72} height={72} />
              {p.needsServerConversion && <span className="hint">HEIC — converts on upload</span>}
              <button aria-label={'Remove photo ' + (i + 1)} disabled={saving} onClick={() => setPhotos(photos.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
        <label className="btn addphoto">+ Add photos<input className="vh" type="file" accept="image/*,.heic,.heif" multiple disabled={saving} onChange={pick} /></label>
        {busy && <p className="hint">Preparing photos…</p>}
        {err && <p className="err" role="alert">{err}</p>}
      </div>
      <div className="bar"><button className="btn primary" style={{ flex: 1 }} onClick={save} disabled={busy || saving}>{saving ? 'Saving model…' : 'Save model'}</button></div>
    </>
  );
}

function Nav({ tab, go, count }) {
  const items = [
    ['list', api.SHOW_STOCK ? 'Stock' : 'Gallery', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'],
    ['basket', 'Share', 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6'],
    ['menu', 'Menu', 'M4 7h16M4 12h16M4 17h16'],
  ];
  return (
    <nav className="nav" aria-label="Main">
      {items.map(([k, label, d]) => (
        <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
          <span className="ico">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
            {k === 'basket' && count > 0 && <b className="badge">{count}</b>}
          </span>
          {label}
        </button>
      ))}
    </nav>
  );
}

export default function App() {
  const [user, setUser] = useState(api.session.get());
  const [scr, setScr] = useState({ name: 'list' });
  const [sel, setSel] = useState([]);
  const [ok, setOk] = useState(false);
  const [toast, setToast] = useState(null);
  const [undoActions, setUndoActions] = useState([]);
  const [undoingToken, setUndoingToken] = useState(null);
  const undoTimers = useRef(new Map());
  const toastTimer = useRef(null);
  const flash = (text, tone = 'ok') => {
    clearTimeout(toastTimer.current);
    setToast({ text, tone });
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  };
  useEffect(() => { api.ready.then(() => setOk(true)); }, []);
  useEffect(() => {
    const t = setInterval(() => { if (!api.session.get()) setUser(null); }, 60000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!user || !api.can.editModels(user)) return undefined;
    let active = true;
    api.listPendingModelUndo(user).then((pending) => {
      if (!active) return;
      const actions = pending.map((action) => ({
        token: action.id,
        label: {
          update: 'Model details updated',
          photo_add: 'Photos added',
          photo_remove: 'Photo removed',
          delete: `Deleted ${action.modelName || 'model'}`,
        }[action.action] || 'Model changed',
        modelId: Number(action.modelId),
        expiresAt: action.expiresAt,
      })).filter((action) => action.expiresAt > Date.now());
      setUndoActions((current) => {
        const existing = new Set(current.map((action) => action.token));
        return [...current, ...actions.filter((action) => !existing.has(action.token))];
      });
      for (const action of actions) {
        if (undoTimers.current.has(action.token)) continue;
        const timer = setTimeout(() => {
          setUndoActions((current) => current.filter((item) => item.token !== action.token));
          undoTimers.current.delete(action.token);
        }, Math.max(0, action.expiresAt - Date.now()));
        undoTimers.current.set(action.token, timer);
      }
    }).catch((error) => {
      if (active) flash(error.message, 'err');
    });
    return () => { active = false; };
  }, [user]);
  const toggle = (modelId, photoId = null) =>
    setSel((s) => {
      const match = (x) => x.modelId === modelId && (photoId === null ? true : x.photoId === photoId);
      if (s.some(match)) return s.filter((x) => !match(x));
      if (s.length >= MAX_IMAGES) return s;
      return [...s, { modelId, photoId }];
    });
  const onLogin = (u, wasSetup) => { setUser(u); flash(wasSetup ? `Owner account created for ${u.name}` : `Signed in as ${u.name}`); };
  const logout = () => {
    api.logout();
    undoTimers.current.forEach(clearTimeout);
    undoTimers.current.clear();
    setUndoActions([]);
    setUser(null);
    setSel([]);
    setScr({ name: 'list' });
    flash('Signed out');
  };
  const home = () => setScr({ name: 'list' });
  if (!ok) return <div className="app"><div className="loading" role="status"><span className="spin" aria-hidden="true" />Loading…</div></div>;
  if (!user) return (
    <div className="app">
      <Login onDone={onLogin} />
      {toast && <div className={'toast ' + toast.tone} role="status">{toast.text}</div>}
    </div>
  );
  const go = (name) => setScr({ name });
  const addUndo = (token, label, modelId) => {
    if (!token) return;
    setUndoActions((current) => [...current, { token, label, modelId }]);
    undoTimers.current.set(token, setTimeout(() => {
      setUndoActions((current) => current.filter((action) => action.token !== token));
      undoTimers.current.delete(token);
    }, 18_000));
  };
  const undo = (action) => {
    setUndoingToken(action.token);
    api.undoModelAction(user, action.token).then(
      () => {
        clearTimeout(undoTimers.current.get(action.token));
        undoTimers.current.delete(action.token);
        setUndoActions((current) => current.filter((x) => x.token !== action.token));
        setScr({ name: 'model', id: action.modelId, returnTo: 'manage' });
        flash('Action undone');
      },
      (error) => {
        flash(error.message, 'err');
      }
    ).finally(() => setUndoingToken(null));
  };
  const tab = { list: 'list', basket: 'basket', menu: 'menu' }[scr.name];
  return (
    <div className="app">
      {scr.name === 'list' && <List user={user} sel={sel} toggle={toggle} logout={logout} open={(id) => setScr({ name: 'model', id })} openBasket={() => go('basket')} newModel={() => go('new')} />}
      {scr.name === 'new' && <NewModel user={user} back={home} done={(id, name) => { setScr({ name: 'model', id }); flash(`Model "${name}" created`); }} />}
      {scr.name === 'model' && (
        <Model
          user={user}
          id={scr.id}
          back={scr.returnTo === 'manage' ? () => go('manage') : home}
          sel={sel}
          toggle={toggle}
          flash={flash}
          addUndo={addUndo}
          onDeleted={() => go('manage')}
          share={(id, photoId) => {
            if (photoId !== null) setSel([{ modelId: id, photoId }]);
            go('basket');
          }}
        />
      )}
      {scr.name === 'basket' && <Basket user={user} ids={sel} remove={toggle} flash={flash} />}
      {scr.name === 'menu' && <Menu user={user} logout={logout} go={go} />}
      {scr.name === 'manage' && <ManageModels user={user} back={() => go('menu')} open={(id) => setScr({ name: 'model', id, returnTo: 'manage' })} />}
      {scr.name === 'log' && <LogScreen user={user} back={() => go('menu')} />}
      {scr.name === 'users' && <UsersScreen user={user} back={() => go('menu')} flash={flash} />}
      {toast && <div className={'toast ' + toast.tone} role="status">{toast.text}</div>}
      {undoActions.length > 0 && (
        <div className="toast undo-toast" role="status" aria-label="Recent model changes">
          {[...undoActions].reverse().map((action) => (
            <div className="undo-row" key={action.token}>
              <span>{action.label}</span>
              <button disabled={undoingToken === action.token} onClick={() => undo(action)}>
                {undoingToken === action.token ? 'Undoing…' : 'Undo'}
              </button>
            </div>
          ))}
        </div>
      )}
      {tab && <Nav tab={tab} go={go} count={sel.length} />}
    </div>
  );
}
