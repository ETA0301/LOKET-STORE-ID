'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase-browser';

function RegisterForm() {
  const params = useSearchParams();
  const nextPath = params.get('next');
  const safeNext = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') && !nextPath.includes('\\') && !/[\u0000-\u001f]/.test(nextPath) ? nextPath : '/dashboard';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const sb = createClient();
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { display_name: name.trim() } } });
      if (error) throw error;
      if (data.session) {
        setMessage('Akun berhasil dibuat. Mengalihkan…');
        setMessageKind('success');
        window.location.assign(safeNext);
      } else {
        setMessage('Pendaftaran berhasil. Periksa email untuk verifikasi akun sebelum login.');
        setMessageKind('success');
        setBusy(false);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Registrasi gagal.');
      setMessageKind('error');
      setBusy(false);
    }
  }

  return (
    <main className="wrap section auth-page">
      <p className="eyebrow" style={{ marginTop: 32 }}>CREATE ACCOUNT</p>
      <h1>Daftar LOKET STORE</h1>
      <p className="muted">Buat akun untuk membeli tiket atau mengajukan akun organizer.</p>
      <form onSubmit={submit} className="auth-form">
        <label>Nama lengkap<input required maxLength={100} autoComplete="name" value={name} onChange={e => setName(e.target.value)} placeholder="Nama lengkap" /></label>
        <label>Email<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="nama@email.com" /></label>
        <label>Password<input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password minimal 8 karakter" /></label>
        <button className="btn block" disabled={busy}>{busy ? 'Membuat akun…' : 'Buat akun'}</button>
      </form>
      {message && <p role="status" className={messageKind === 'error' ? 'ls-alert ls-alert-error' : messageKind === 'success' ? 'ls-alert ls-alert-success' : 'muted'} style={{ marginTop: 14 }}>{message}</p>}
      <p className="muted" style={{ marginTop: 18 }}>Sudah punya akun? <Link href={`/login?next=${encodeURIComponent(safeNext)}`} style={{ color: 'var(--navy-500)', fontWeight: 700 }}>Masuk →</Link></p>
    </main>
  );
}

export default function Register() {
  return <Suspense fallback={<main className="wrap section auth-page">Memuat…</main>}><RegisterForm /></Suspense>;
}
