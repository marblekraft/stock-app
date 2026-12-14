import * as api from './api';

// Top bar used on every screen: title, who is signed in, optional back button and action.
export function Top({ user, title, back, right }) {
  return (
    <header className="top">
      {back && (
        <button className="icon" onClick={back} aria-label="Back">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
      )}
      <div className="ttl">
        <h1>{title}</h1>
        <p className="who">{user.name} · {api.roleText(user)}</p>
      </div>
      {right}
    </header>
  );
}
