import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from '../api/client';
import type { User } from '../api/types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  /** False when the person must confirm their email before the first login. */
  register: (name: string, email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  /** Forgets the login in this browser, when the server has already ended it. */
  endSession: () => void;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  const dropSession = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(dropSession);
    if (!tokenStore.get()) return;
    api<User>('/auth/me')
      .then(setUser)
      .catch(dropSession)
      .finally(() => setLoading(false));
  }, [dropSession]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ accessToken: string; user: User }>('/auth/login', { method: 'POST', body: { email, password } });
    tokenStore.set(res.accessToken);
    const me = await api<User>('/auth/me');
    setUser(me);
    return me;
  }, []);

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      const made = await api<{ needsConfirmation: boolean }>('/auth/register', { method: 'POST', body: { name, email, password } });
      if (!made.needsConfirmation) await login(email, password);
      return !made.needsConfirmation;
    },
    [login],
  );

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      dropSession();
    }
  }, [dropSession]);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, endSession: dropSession, isAdmin: user?.role === 'ADMIN' }),
    [user, loading, login, register, logout, dropSession],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
