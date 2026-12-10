'use client';
import Link from 'next/link';
import { useState } from 'react';
import { createClient } from '@/lib/supabase-browser';

export default function OrganizerApplyPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [description, setDescription] = useState('');
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const sb = createClient();
      const { data: { user }, error: authError } = await sb.auth.getUser();
      if (authError || !user) throw new Error('Silakan login terlebih dahulu.');
      if (!name.trim() || !email.trim()) throw new Error('Nama organisasi dan email kontak wajib diisi.');
      const { error } = await sb.from('etx_organizer_applications').insert({
        user_id: user.id,
        organization_name: name.trim(),
        contact_email: email.trim(),
        description: description.trim() || null,
        status: 'pending',
      });
      if (error) {
        if (error.code === '23505') throw new Error('Anda masih memiliki pengajuan organizer yang menunggu peninjauan.');
        throw error;
      }
      setMessage('Pengajuan berhasil dikirim. Tim LOKET STORE akan meninjau pengajuan ini.');
      setMessageKind('success');
      setName(''); setEmail(''); setDescription('');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Pengajuan gagal dikirim.');
      setMessageKind('error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="wrap section auth-page">
      <p className="eyebrow" style={{ marginTop: 38 }}>LOKET STORE ORGANIZER</p>
      <h1>Daftarkan penyelenggara</h1>
      <p className="muted">Ajukan akun organizer untuk mulai membuat dan mengelola event di LOKET STORE. Pengajuan akan ditinjau admin.</p>
      <form onSubmit={submit} className="stack" style={{ marginTop: 24 }}>
        <label className="checkout-field" style={{ display: 'grid', gap: 7, fontSize: 13, fontWeight: 700 }}>Nama organisasi / EO
          <input required maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="Contoh: Maju Bersama Event" />
        </label>
        <label className="checkout-field" style={{ display: 'grid', gap: 7, fontSize: 13, fontWeight: 700 }}>Email kontak
          <input required type="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="nama@organisasi.id" />
        </label>
        <label className="checkout-field" style={{ display: 'grid', gap: 7, fontSize: 13, fontWeight: 700 }}>Deskripsi organisasi
          <textarea maxLength={2000} rows={5} value={description} onChange={e => setDescription(e.target.value)} placeholder="Ceritakan organisasi dan jenis event yang diselenggarakan..." />
        </label>
        <button className="btn block" disabled={busy}>{busy ? 'Mengirim…' : 'Kirim pengajuan'}</button>
      </form>
      {message && (
        <p role="status" className={messageKind === 'error' ? 'ls-alert ls-alert-error' : messageKind === 'success' ? 'ls-alert ls-alert-success' : 'muted'} style={{ marginTop: 18 }}>
          {message}
          {message.toLowerCase().includes('login') && <><br /><Link href="/login?next=/organizer/apply" style={{ color: 'var(--navy-500)', fontWeight: 700 }}>Masuk ke akun →</Link></>}
        </p>
      )}
      <p className="muted" style={{ marginTop: 22, fontSize: 13 }}>
        Sudah menjadi organizer? <Link href="/organizer" style={{ color: 'var(--navy-500)', fontWeight: 700 }}>Buka dashboard organizer →</Link>
      </p>
    </main>
  );
}
