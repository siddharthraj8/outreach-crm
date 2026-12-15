import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

export function Layout() {
  const { session, logout } = useAuth();

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-brand">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-title">Outreach CRM</span>
        </div>
        <nav className="header-nav" aria-label="Primary">
          <NavLink
            to="/leads"
            className={({ isActive }) => (isActive ? 'nav-link nav-link-active' : 'nav-link')}
          >
            Leads
          </NavLink>
          <NavLink
            to="/board"
            className={({ isActive }) => (isActive ? 'nav-link nav-link-active' : 'nav-link')}
          >
            Pipeline
          </NavLink>
        </nav>
        <div className="header-user">
          <span className="user-email">{session?.email}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={logout}>
            Log out
          </button>
        </div>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
