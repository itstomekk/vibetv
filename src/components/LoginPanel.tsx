/**
 * LoginPanel.tsx — sign-in screen shown on control-room routes when nobody is logged in.
 *
 * Two ways in:
 *  - Email link: the server emails a one-time link to addresses on the admin allowlist (needs RESEND_API_KEY).
 *  - Admin password: the ADMIN_PASSWORD Pages secret, for the owner while email is not set up.
 */
import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tv } from 'lucide-react';

export default function LoginPanel() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailEnabled = supabase.auth.emailLoginEnabled();

  const requestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const { error: err } = await supabase.auth.signInWithOtp({ email: email.trim() });
    setBusy(false);
    if (err) setError(err.message); else setSent(true);
  };

  const passwordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ password });
    setBusy(false);
    if (err) setError(err.message);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-6 rounded-xl border border-border bg-card p-6">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center border-glow">
            <Tv className="w-4 h-4 text-primary" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">VibeTV control room</h1>
            <p className="text-xs text-muted-foreground">Sign in to manage screens</p>
          </div>
        </div>

        {sent ? (
          <p className="text-sm text-muted-foreground">
            If this email is on the VibeTV admin allowlist, a sign-in link is on its way. It works once, for 20 minutes.
          </p>
        ) : (
          <form onSubmit={requestLink} className="space-y-2">
            <Label htmlFor="login-email" className="text-xs">Email</Label>
            <Input id="login-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            <Button type="submit" className="w-full" disabled={busy || !email.trim()}>Email me a sign-in link</Button>
            {!emailEnabled && (
              <p className="text-[11px] text-muted-foreground">Email sending is not configured yet; use the admin password below.</p>
            )}
          </form>
        )}

        <form onSubmit={passwordLogin} className="space-y-2 border-t border-border pt-4">
          <Label htmlFor="login-password" className="text-xs">Admin password</Label>
          <Input id="login-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          <Button type="submit" variant="outline" className="w-full" disabled={busy || !password}>Sign in</Button>
        </form>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}
