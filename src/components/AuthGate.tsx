import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase, supabaseConfig } from '../lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface Props {
  children: React.ReactNode;
}

export default function AuthGate({ children }: Props) {
  const [user, setUser] = useState<User | null>(null);
  const [localMode, setLocalMode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (active) setUser(data.user);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // Deployments without Supabase are local-first: nothing to sign in to.
  if (!supabaseConfig.configured) return <>{children}</>;
  // One-click local mode on configured deployments: skip the account entirely.
  if (localMode) return <>{children}</>;
  if (user) return <>{children}</>;

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMessage(null);
    if (mode === 'signup') {
      if (password !== confirmPassword) {
        setMessage({ kind: 'error', text: 'Passwords do not match.' });
        setBusy(false);
        return;
      }
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
      if (error) setMessage({ kind: 'error', text: error.message });
      else if (!data.session) setMessage({ kind: 'success', text: 'Account created. Check your email to confirm your account, then sign in.' });
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) setMessage({ kind: 'error', text: error.message });
    }
    setBusy(false);
  };

  const switchMode = () => {
    setMode(mode === 'signin' ? 'signup' : 'signin');
    setMessage(null);
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-canvas bg-[radial-gradient(circle_at_50%_0%,var(--accent-soft),transparent_34%)] p-6 text-ink">
      <section className="w-full max-w-[420px] rounded-lg border border-hairline-strong bg-surface-1 p-7 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-2">
            <h1 className="m-0 text-2xl font-extrabold tracking-tight">{mode === 'signin' ? 'Sign in to ClipForge' : 'Create your ClipForge account'}</h1>
            <p className="m-0 text-[13px] leading-relaxed text-ink-muted">{mode === 'signin' ? 'Sign in to access cloud projects. Your local editor data remains on this device.' : 'Create an account to save and access projects across devices.'}</p>
          </div>
          <span className="shrink-0 whitespace-nowrap rounded-full border border-accent/30 px-2 py-1 text-[10px] font-bold text-accent">Secure cloud access</span>
        </div>
        <form className="mt-5 grid gap-3.5" onSubmit={submit}>
          <Label className="grid gap-1.5">Email<Input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></Label>
          <Label className="grid gap-1.5">Password<Input type="password" required minLength={6} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} /></Label>
          {mode === 'signup' && <Label className="grid gap-1.5">Confirm password<Input type="password" required minLength={6} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></Label>}
          {message && <p className={message.kind === 'error' ? 'm-0 text-[12px] text-destructive' : 'm-0 text-[12px] text-success'} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
          <Button className="mt-0.5 min-h-10" type="submit" disabled={busy}>{busy ? (mode === 'signin' ? 'Signing in…' : 'Creating account…') : mode === 'signin' ? 'Sign in' : 'Create account'}</Button>
        </form>
        <p className="mt-[18px] text-center text-xs text-ink-muted">
          {mode === 'signin' ? 'New to ClipForge?' : 'Already have an account?'}
          <button type="button" className="ml-1.5 border-0 bg-transparent p-0 font-extrabold text-accent hover:text-accent-hover" onClick={switchMode}>
            {mode === 'signin' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
        <p className="mt-[18px] text-center text-xs text-ink-muted">
          Just exploring?
          <button type="button" className="ml-1.5 border-0 bg-transparent p-0 font-extrabold text-accent hover:text-accent-hover" onClick={() => setLocalMode(true)}>Continue without an account</button>
        </p>
        <p className="mt-3.5 text-center text-[11px] text-ink-subtle">Local mode keeps everything on this device. Cloud projects stay available after signing in.</p>
      </section>
    </main>
  );
}
