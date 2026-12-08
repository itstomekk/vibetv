/**
 * AuthContext.tsx — session state for the control room.
 *
 * Login (see LoginPanel): an emailed one-time link, or the admin password while no email
 * provider is configured. The session is an HttpOnly cookie set by /api/auth/*; this context
 * only asks /api/auth/me who is signed in. (The Lovable version auto-signed every visitor in
 * with a hard-coded dev account; that is gone.)
 */
import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { supabase, type AuthUser, type AuthSession } from '@/integrations/supabase/client';

interface AuthContextType {
  user: AuthUser | null;
  session: AuthSession | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      setLoading(false);
    });
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      setLoading(false);
    });
    return () => { subscription.unsubscribe(); };
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ user: session?.user ?? null, session, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
