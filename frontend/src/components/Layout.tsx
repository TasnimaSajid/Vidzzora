import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import type { AppSettings } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLimelight } from '../hooks/useLimelight';
import { useSpotlight } from '../hooks/useSpotlight';
import { useStudioLook } from '../hooks/useStudioLook';
import { initialsOf } from './Bits';
import { CommandPalette, type Command } from './CommandPalette';
import { Icon } from './Icon';
import { Logo } from './Logo';

const MAIN = [
  { to: '/dashboard', label: 'Home', icon: 'home' },
  { to: '/projects', label: 'Projects', icon: 'film' },
  { to: '/channels', label: 'Channels', icon: 'channel' },
  { to: '/schedules', label: 'Schedules', icon: 'repeat' },
  { to: '/uploads', label: 'Uploads', icon: 'calendar' },
];
/** The admin runs the product and makes no videos, so these take the place of the sections above. */
const ADMIN = [
  { to: '/admin', label: 'Overview', icon: 'home' },
  { to: '/admin/users', label: 'Users', icon: 'users' },
  { to: '/admin/presets', label: 'Styles', icon: 'image' },
  { to: '/admin/plans', label: 'Plans', icon: 'grid' },
  { to: '/admin/settings', label: 'Settings', icon: 'edit' },
  { to: '/admin/audit', label: 'Activity', icon: 'rows' },
];


/**
 * The app frame. One bar: the wordmark, the sections with a light over the current one, quick search, the one action,
 * and the account. On phones the sections move to a tab bar under the thumb.
 */
export function Layout() {
  const { user, isAdmin, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [scrolled, setScrolled] = useState(false);
  // Home opens on a full-width picture. The bar rests on it in white only at the top of the page, and turns solid as soon as it is scrolled.
  const home = pathname === '/dashboard';
  const [overHero, setOverHero] = useState(home);
  const [menu, setMenu] = useState(false);
  const menuBox = useRef<HTMLDivElement>(null);
  const topNav = useRef<HTMLElement>(null);
  const tabBar = useRef<HTMLElement>(null);
  const [palette, setPalette] = useState(false);
  useStudioLook();
  useSpotlight();
  useLimelight(topNav, pathname);
  useLimelight(tabBar, pathname);

  // Quick search opens with Ctrl+K or Cmd+K from anywhere in the studio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 4);
      const hero = home ? document.querySelector('.hh') : null;
      setOverHero(hero ? window.scrollY <= 4 : false);
    };
    onScroll();
    // Home shows its hero only once its numbers are in, so look again when the page changes size.
    const ro = new ResizeObserver(onScroll);
    ro.observe(document.body);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [home]);

  // The menu closes on a click outside it, on Escape, and whenever the page changes.
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuBox.current?.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenu(false);
      menuBox.current?.querySelector<HTMLElement>('.avatar')?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const doLogout = async () => {
    await logout();
    navigate('/login');
  };
  const role = user?.role === 'ADMIN' ? 'Admin' : 'Creator';
  const sections = isAdmin ? ADMIN : MAIN;
  const start = sections[0].to;
  const commands = useMemo<Command[]>(
    () => {
      const themeCommand: Command = { id: 'theme', group: 'Actions', label: theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme', icon: theme === 'light' ? 'moon' : 'sun', words: 'appearance colour color mode', run: toggle };
      if (isAdmin) return [themeCommand, ...ADMIN.map((l) => ({ id: l.to, group: 'Pages', label: l.label, icon: l.icon, words: 'admin', run: () => navigate(l.to) }))];
      return [
      { id: 'new', group: 'Actions', label: 'New video', icon: 'plus', words: 'create make start project', run: () => navigate('/projects/new') },
      { id: 'review', group: 'Actions', label: 'Scripts to approve', icon: 'check', words: 'review scripted needs', run: () => navigate('/projects?status=SCRIPTED') },
      { id: 'pictures', group: 'Actions', label: 'Pictures to check', icon: 'image', words: 'review images needs', run: () => navigate('/projects?status=IMAGES_REVIEW') },
      themeCommand,
      { id: 'guide', group: 'Pages', label: 'How to use Vidzzora', icon: 'play', words: 'help guide instructions how start learn', run: () => navigate('/guide') },
      { id: 'voice', group: 'Pages', label: 'Voice', icon: 'mic', words: 'narration narrator clone copy record', run: () => navigate('/voice') },
      { id: 'images', group: 'Pages', label: 'Images', icon: 'image', words: 'pictures cloudflare account limit allowance connect', run: () => navigate('/images') },
      { id: 'account', group: 'Pages', label: 'Account', icon: 'users', words: 'password delete privacy', run: () => navigate('/account') },
      ...MAIN.map((l) => ({ id: l.to, group: 'Pages', label: l.label, icon: l.icon, words: l.to === '/dashboard' ? 'dashboard start' : '', run: () => navigate(l.to) })),
      ];
    },
    [navigate, theme, toggle, isAdmin],
  );

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className={`top ${scrolled ? 'is-scrolled' : ''} ${overHero ? 'is-over' : ''}`}>
        <Link to={start} className="top-logo" aria-label="Vidzzora home">
          <Logo size={22} />
        </Link>
        <nav className="top-nav limelight is-thumb" aria-label="Main" ref={topNav}>
          {sections.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === start} className="top-link">
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="top-end">
          <button className="top-search" onClick={() => setPalette(true)} aria-label="Quick search" aria-keyshortcuts="Control+K Meta+K">
            <Icon name="search" size={16} />
            <span className="top-search-label">Search</span>
          </button>
          {/* Not beside Home's own "Start a video", nor on the page it opens. */}
          {!isAdmin && !overHero && pathname !== '/projects/new' && (
            <Link to="/projects/new" className="btn btn-primary btn-sm" aria-label="New video">
              <Icon name="plus" size={16} />
              <span className="new-label">New video</span>
            </Link>
          )}
          <div className="menu-wrap" ref={menuBox}>
            <button className="avatar" aria-haspopup="menu" aria-expanded={menu} aria-label={`${initialsOf(user?.name)}, account: ${user?.name}, ${role}`} onClick={() => setMenu(!menu)}>
              {initialsOf(user?.name)}
            </button>
            {menu && (
              <div className="menu" role="menu">
                <div className="menu-head">
                  <strong>{user?.name}</strong>
                  <span>
                    {user?.email}
                  </span>
                </div>
                {!isAdmin && (
                  <>
                    <NavLink to="/guide" className="menu-item" role="menuitem">
                      <Icon name="play" size={16} />
                      How to use Vidzzora
                    </NavLink>
                    <NavLink to="/voice" className="menu-item" role="menuitem">
                      <Icon name="mic" size={16} />
                      Voice
                    </NavLink>
                    <NavLink to="/images" className="menu-item" role="menuitem">
                      <Icon name="image" size={16} />
                      Images
                    </NavLink>
                    <NavLink to="/account" className="menu-item" role="menuitem">
                      <Icon name="users" size={16} />
                      Account
                    </NavLink>
                  </>
                )}
                <button className="menu-item" role="menuitem" onClick={toggle}>
                  <Icon name={theme === 'light' ? 'moon' : 'sun'} size={16} />
                  {theme === 'light' ? 'Dark theme' : 'Light theme'}
                </button>
                <button className="menu-item" role="menuitem" onClick={doLogout}>
                  <Icon name="logout" size={16} />
                  Log out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="main" id="main" tabIndex={-1}>
        {!isAdmin && <Announcement floating={home} />}
        <div className={`page ${home ? 'is-home' : 'wrap'}`} key={pathname}>
          <Outlet />
        </div>
      </main>

      <nav className="tabs limelight" aria-label="Sections" ref={tabBar}>
        {sections.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.to === start} className="tab">
            <Icon name={l.icon} size={20} />
            {l.label}
          </NavLink>
        ))}
      </nav>
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
    </div>
  );
}

const CLOSED = 'vidzzora.announcement';

/** The owner's message to every creator, until they close it. A new message shows again. Home's picture fills the top, so there it floats at the bottom. */
function Announcement({ floating }: { floating: boolean }) {
  const [text, setText] = useState('');
  useEffect(() => {
    api<Pick<AppSettings, 'announcement'>>('/settings')
      .then((s) => setText(localStorage.getItem(CLOSED) === s.announcement ? '' : s.announcement))
      .catch(() => undefined);
  }, []);
  if (!text) return null;
  const close = () => {
    localStorage.setItem(CLOSED, text);
    setText('');
  };
  return (
    <div className="wrap">
      <div className={`announce ${floating ? 'is-floating' : ''}`} role="status">
        <span>{text}</span>
        <button className="icon-btn" onClick={close} aria-label="Close this message">
          <Icon name="x" size={16} />
        </button>
      </div>
    </div>
  );
}
