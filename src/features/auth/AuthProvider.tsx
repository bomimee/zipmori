import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getInitialSession } from './auth';
import { supabase } from '@/lib/supabase';

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  configured: boolean;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    setLoading(true);
    try { setSession(await getInitialSession()); } finally { setLoading(false); }
  };

  useEffect(() => {
    let active = true;
    let authChanged = false;
    void getInitialSession().then((next) => { if (active && !authChanged) setSession(next); }).catch(() => undefined).finally(() => { if (active) setLoading(false); });
    if (!supabase) return () => { active = false; };
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => { authChanged = true; if (active) setSession(next); });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  const value = useMemo(() => ({ session, loading, configured: supabase !== null, refresh }), [loading, session]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}
