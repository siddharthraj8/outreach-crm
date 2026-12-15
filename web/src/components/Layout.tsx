import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/leads', label: 'Leads' },
  { to: '/board', label: 'Pipeline' },
  { to: '/templates', label: 'Templates' },
  { to: '/tasks', label: 'Tasks' },
  { to: '/suppressions', label: 'Suppressions' },
  { to: '/settings', label: 'Settings' },
] as const;

export function Layout() {
  const { session, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-top-row">
          <div className="header-brand">
            <span className="brand-dot" aria-hidden="true" />
            <span className="brand-title">Outreach CRM</span>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm menu-toggle"
            aria-expanded={menuOpen}
            aria-label="Toggle navigation"
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            Menu
          </button>
        </div>

        <nav
          className={menuOpen ? 'header-nav header-nav-open' : 'header-nav'}
          aria-label="Primary"
        >
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => (isActive ? 'nav-link nav-link-active' : 'nav-link')}
              onClick={() => setMenuOpen(false)}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className={menuOpen ? 'header-user header-user-open' : 'header-user'}>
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
