'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase-browser';

function LoginForm() {
  const params = useSearchParams();
  const nextPath = params.get('next');
  const safeNext = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') && !nextPath.includes('\\') && !/[\u0000-\u001f]/.test(nextPath) ? nextPath : '/dashboard';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState<'info' | 'error'>('info');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const sb = createClient();
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      window.location.assign(safeNext);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Login gagal. Periksa email dan password Anda.');
      setMessageKind('error');
      setBusy(false);
    }
  }

  return (
    <main className="wrap section auth-page">
      <p className="eyebrow" style={{ marginTop: 32 }}>WELCOME BACK</p>
      <h1>Masuk ke LOKET STORE</h1>
      <p className="muted">Gunakan akun Anda untuk mengakses tiket, dashboard organizer, atau panel Super Admin.</p>
      <form onSubmit={submit} className="auth-form">
        <label>Email<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="nama@email.com" /></label>
        <label>Password<input type="password" required minLength={6} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" /></label>
        <button className="btn block" disabled={busy}>{busy ? 'Memproses…' : 'Masuk'}</button>
      </form>
      {message && <p role="alert" className={messageKind === 'error' ? 'ls-alert ls-alert-error' : 'muted'} style={{ marginTop: 14 }}>{message}</p>}
      <p className="muted" style={{ marginTop: 18 }}>Belum punya akun? <Link href={`/register?next=${encodeURIComponent(safeNext)}`} style={{ color: 'var(--navy-500)', fontWeight: 700 }}>Daftar sekarang →</Link></p>
    </main>
  );
}

export default function Login() {
  return <Suspense fallback={<main className="wrap section auth-page">Memuat…</main>}><LoginForm /></Suspense>;
}
