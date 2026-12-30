import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { ImageAccount } from '../api/types';
import { setWelcomed, wasWelcomed } from '../api/welcome';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../context/AuthContext';
import { Loading } from './States';

/** Sends visitors who are not logged in to the login page. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading text="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

/** Video-making pages. The admin account runs the product and does not make videos, so it goes to its panel. */
export function RequireCreator({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useAuth();
  if (isAdmin || !user) return <Navigate to="/admin" replace />;
  return <Welcome userId={user.id}>{children}</Welcome>;
}

/** Pages a new user may open before the Cloudflare step: the step itself, help, and their own account. */
const OPEN = ['/images', '/guide', '/account'];

/**
 * Takes a new user to the Cloudflare step once, right after they sign up, and then back to where they were
 * going. They can leave it for later; the render step asks again when a video needs it.
 */
function Welcome({ userId, children }: { userId: string; children: ReactNode }) {
  const { pathname, search } = useLocation();
  const open = OPEN.includes(pathname) || wasWelcomed(userId);
  const [state, setState] = useState<'checking' | 'ask' | 'done'>('checking');
  useEffect(() => {
    if (open) return;
    let gone = false;
    api<ImageAccount>('/images/account')
      .then((a) => {
        if (a.connected || !a.required) setWelcomed(userId);
        if (!gone) setState(a.required && !a.connected ? 'ask' : 'done');
      })
      .catch(() => !gone && setState('done')); // never keep anyone out because of this check
    return () => {
      gone = true;
    };
  }, [open, userId]);
  if (open || state === 'done') return <>{children}</>;
  if (state === 'checking') return <Loading />;
  return <Navigate to="/images" replace state={{ from: pathname + search, welcome: true }} />;
}

/** Admin-only pages. The API checks the role too; this only hides the page. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}
