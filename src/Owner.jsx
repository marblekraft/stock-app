import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import { Top } from './ui';

const ROLES = ['sales', 'owner', 'admin'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const when = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// ---------- Menu: who is signed in, owner tools, sign out ----------
export function Menu({ user, logout, go }) {
  const until = new Date(api.sessionExpiry()).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const rows = [
    api.can.editModels(user) && ['manage', 'Manage models', 'Find a model, update its details, and manage its photos'],
    api.can.viewLog(user) && ['log', 'Activity log', 'Who did what, and when'],
    api.can.createModel(user) && ['new', 'New model', 'Add a model with photos'],
    api.can.manageUsers(user) && ['users', 'Users and roles', 'Logins, roles and PINs'],
  ].filter(Boolean);
  return (
    <>
      <Top user={user} title="Menu" />
      <div className="scroll">
        <section className="panel account" style={{ marginTop: 0 }}>
          <div className="avatar" aria-hidden="true">{user.name[0].toUpperCase()}</div>
          <div>
            <p className="name">{user.name}</p>
            <p className="sub">@{user.username} · {api.roleText(user)}</p>
            <p className="sub">Signed in until {until}</p>
          </div>
        </section>
        {rows.length > 0 && (
          <>
            <h2 className="sec">Owner and Admin tools</h2>
            <ul className="menu">
              {rows.map(([k, t, s]) => (
                <li key={k}>
                  <button onClick={() => go(k)}>
                    <span><span className="name">{t}</span><span className="sub">{s}</span></span>
                    <span aria-hidden="true">›</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <button className="btn" style={{ width: '100%', marginTop: 24 }} onClick={logout}>Sign out</button>
      </div>
    </>
  );
}

export function ManageModels({ user, back, open }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const searchRequest = useRef(0);

  const load = (cursor = 0, append = false) => {
    const requestId = ++searchRequest.current;
    setLoading(true);
    setErr('');
    api.listModels({ q, cat: 'All', avail: 'any', cursor, limit: 40, showHidden: true }).then(
      (result) => {
        if (requestId !== searchRequest.current) return;
        setItems((current) => append ? [...current, ...result.items] : result.items);
        setNext(result.next);
      },
      (error) => { if (requestId === searchRequest.current) setErr(error.message); }
    ).finally(() => { if (requestId === searchRequest.current) setLoading(false); });
  };
  useEffect(() => { load(); }, [q]);

  return (
    <>
      <Top user={user} title="Manage models" back={back} />
      <div className="scroll">
        <label className="sub" htmlFor="manage-model-search">Search existing models</label>
        <input id="manage-model-search" className="field" placeholder="Search models" value={q} onChange={(e) => setQ(e.target.value)} />
        {err && <p className="err" role="alert">{err}</p>}
        {!items.length && !loading && <p className="empty">No models match your search.</p>}
        {items.map((model) => (
          <section className="panel" key={model.id}>
            <div className="row" style={{ marginTop: 0 }}>
              <div>
                <p className="name">{model.name}</p>
                <p className="sub">{model.category}{model.size && ` · ${model.size}`} · {model.photos?.length || 0} photos</p>
              </div>
              {model.hidden && <span className="tag grey">Hidden</span>}
            </div>
            <button className="btn primary" style={{ width: '100%', marginTop: 12 }} onClick={() => open(model.id)}>
              Select model
            </button>
          </section>
        ))}
        {loading && <p className="hint" role="status">Loading models…</p>}
        {next !== null && <button className="btn" style={{ width: '100%' }} disabled={loading} onClick={() => load(next, true)}>Show more models</button>}
      </div>
    </>
  );
}

// ---------- Activity log (Owner and Admin) ----------
const GROUPS = {
  All: null,
  Stock: ['add_stock', 'status', 'made_to_order'],
  Shares: ['share'],
  Models: ['create_model', 'update_model', 'delete_model', 'undo_model_action'],
  Users: ['login', 'user_add', 'user_active', 'user_roles', 'user_pin'],
};
const LABEL = {
  login: 'Signed in', add_stock: 'Added stock', status: 'Changed status', made_to_order: 'Made-to-order switch',
  share: 'Tapped Share', create_model: 'Created model', update_model: 'Edited model',
  delete_model: 'Deleted model', undo_model_action: 'Undid model change',
  user_add: 'Added user', user_active: 'Changed access', user_roles: 'Changed roles', user_pin: 'Reset PIN',
};
const detail = (e) => {
  const d = e.detail || {};
  switch (e.action) {
    case 'add_stock': return d.count + ' × ' + d.model;
    case 'status': return d.model + ': ' + d.from.replace('_', ' ') + ' → ' + d.to.replace('_', ' ') + (d.to === 'sold' ? ' at ₹ ' + d.soldPrice : d.oldSoldPrice ? ' (was sold at ₹ ' + d.oldSoldPrice + ')' : '');
    case 'made_to_order': return d.model + ': ' + (d.to ? 'on' : 'off');
    case 'share': return d.models.length + (d.models.length === 1 ? ' model' : ' models');
    case 'create_model': return d.model;
    case 'update_model': return d.model + ': ' + d.field + ' ' + d.from + ' → ' + d.to;
    case 'delete_model':
    case 'undo_model_action': return d.model;
    case 'user_add': return '@' + d.user + ' (' + d.roles.join(', ') + ')';
    case 'user_active': return '@' + d.user + ': ' + (d.active ? 'enabled' : 'disabled');
    case 'user_roles': return '@' + d.user + ': ' + d.roles.join(', ');
    case 'user_pin': return '@' + d.user;
    default: return '';
  }
};

export function LogScreen({ user, back }) {
  const [g, setG] = useState('All');
  const [all, setAll] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.getLog().then((items) => setAll([...items].reverse()), (e) => setErr(e.message));
  }, []);
  const rows = all.filter((e) => !GROUPS[g] || GROUPS[g].includes(e.action));
  return (
    <>
      <Top user={user} title="Activity log" back={back} />
      <div className="scroll">
        <div className="chips" style={{ paddingTop: 0 }}>
          {Object.keys(GROUPS).filter((k) => api.SHOW_STOCK || k !== 'Stock').map((k) => (
            <button key={k} className={'chip' + (k === g ? ' on' : '')} aria-pressed={k === g} onClick={() => setG(k)}>{k}</button>
          ))}
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        {rows.length === 0 ? (
          <p className="empty">Nothing here yet. Actions taken in the app appear in this list.</p>
        ) : (
          <section className="panel flush">
            {rows.map((e, i) => (
              <div className="entry" key={e.id || i}>
                <p className="name">{LABEL[e.action] || e.action}</p>
                <p className="sub">{detail(e)}</p>
                <p className="sub">{e.by} · {when(e.at)}</p>
              </div>
            ))}
          </section>
        )}
        <p className="hint" style={{ marginTop: 16 }}>Saved in PostgreSQL — append-only activity log.</p>
      </div>
    </>
  );
}

// ---------- Users and roles (Admin) ----------
const blank = { name: '', username: '', pin: '', roles: ['sales'] };

export function UsersScreen({ user, back, flash }) {
  const [list, setList] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState(blank);
  const [open, setOpen] = useState(false);
  const load = () => api.listUsers(user).then(setList, (e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const run = (p, doneMsg) => {
    setErr('');
    setBusy(true);
    p.then(() => load().then(() => { if (doneMsg && flash) flash(doneMsg); }), (e) => setErr(e.message)).finally(() => setBusy(false));
  };
  const flip = (roles, r) => (roles.includes(r) ? roles.filter((y) => y !== r) : [...roles, r]);
  const add = () => {
    setErr('');
    setBusy(true);
    api.addUser(user, f).then(
      () => { setF(blank); setOpen(false); load(); if (flash) flash('User added'); },
      (e) => setErr(e.message)
    ).finally(() => setBusy(false));
  };
  const reset = (x) => {
    const pin = window.prompt('New 6-digit PIN for ' + x.name); // replace with a proper sheet later
    if (pin) run(api.resetPin(user, x.username, pin), 'PIN reset');
  };
  return (
    <>
      <Top user={user} title="Users and roles" back={back} right={<button className="btn" onClick={() => setOpen(!open)}>{open ? 'Close' : '+ Add user'}</button>} />
      <div className="scroll">
        {err && <p className="err" role="alert">{err}</p>}
        {open && (
          <section className="panel" style={{ marginTop: 0 }}>
            <label className="lab" style={{ marginTop: 0 }}>Name<input className="field" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="lab">Username<input className="field" value={f.username} autoCapitalize="none" onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
            <label className="lab">6-digit PIN<input className="field" inputMode="numeric" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></label>
            <div className="roles">
              {ROLES.map((r) => (
                <label key={r} className="chk"><input type="checkbox" checked={f.roles.includes(r)} onChange={() => setF({ ...f, roles: flip(f.roles, r) })} />{cap(r)}</label>
              ))}
            </div>
            <button className="btn primary" style={{ width: '100%' }} disabled={busy} onClick={add}>{busy ? 'Saving…' : 'Save user'}</button>
          </section>
        )}
        {list.map((x) => (
          <section className="panel" key={x.username}>
            <div className="row" style={{ marginTop: 0 }}>
              <div><p className="name">{x.name}</p><p className="sub">@{x.username}</p></div>
              <span className={'tag ' + (x.active === false ? 'grey' : 'green')}>{x.active === false ? 'Disabled' : 'Active'}</span>
            </div>
            <div className="roles">
              {ROLES.map((r) => (
                <label key={r} className="chk"><input type="checkbox" disabled={busy} checked={x.roles.includes(r)} onChange={() => run(api.setRoles(user, x.username, flip(x.roles, r)), 'Roles updated')} />{cap(r)}</label>
              ))}
            </div>
            <span className="two">
              <button className="btn" disabled={busy} onClick={() => reset(x)}>Reset PIN</button>
              <button className="btn" disabled={busy} onClick={() => run(api.setActive(user, x.username, x.active === false), x.active === false ? 'User enabled' : 'User disabled')}>{x.active === false ? 'Enable' : 'Disable'}</button>
            </span>
          </section>
        ))}
      </div>
    </>
  );
}
