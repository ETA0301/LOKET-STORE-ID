'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { createClient } from '@/lib/supabase-browser';

type Ticket = {
  id: string;
  ticket_code: string;
  status: string;
  created_at: string;
  event: { title: string; start_at: string; venue_name: string | null; city: string | null } | null;
  ticket_type: { name: string } | null;
};

export default function MyTickets() {
  const [rows, setRows] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const sb = createClient();
        const { data: { user } } = await sb.auth.getUser();
        if (!user) throw new Error('Silakan login untuk melihat tiket.');
        const { data, error } = await sb
          .from('etx_issued_tickets')
          .select('id,ticket_code,status,created_at,event:etx_events(title,start_at,venue_name,city),ticket_type:etx_ticket_types(name)')
          .order('created_at', { ascending: false });
        if (error) throw error;
        if (active) setRows((data || []) as unknown as Ticket[]);
      } catch (e) {
        if (active) setMessage(e instanceof Error ? e.message : 'Gagal memuat tiket.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  return (
    <main className="wrap section my-tickets-page">
      <p className="eyebrow" style={{ marginTop: 30 }}>TICKET WALLET</p>
      <h1>Tiket Saya</h1>
      <p className="muted">Semua tiket yang diterbitkan untuk akunmu.</p>

      {loading ? (
        <div className="skeleton-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', marginTop: 24 }}>
          {Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton-card" style={{ height: 320 }} />)}
        </div>
      ) : message ? (
        <div className="ls-alert ls-alert-info" role="alert">
          <p>{message}</p>
          {message.toLowerCase().includes('login') && (
            <Link href="/login?next=/my-tickets" className="btn">Masuk ke akun</Link>
          )}
        </div>
      ) : rows.length === 0 ? (
        <section className="ls-empty-state">
          <div className="ls-empty-icon">🎟️</div>
          <h2>Belum ada tiket</h2>
          <p className="muted">Tiket akan muncul di sini setelah pesanan berhasil dibayar dan tiket diterbitkan.</p>
          <Link className="btn" href="/events">Jelajahi event</Link>
        </section>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', marginTop: 24 }}>
          {rows.map((t) => {
            const checkedIn = t.status === 'checked_in';
            return (
              <article className="ticket-card" key={t.id}>
                <div className="ticket-card-head">
                  <span className={`ticket-status-pill ${checkedIn ? 'is-checked-in' : ''}`}>
                    {checkedIn ? '✓ Check-in selesai' : t.status.toUpperCase()}
                  </span>
                  <h2>{t.event?.title || 'Event LOKET STORE'}</h2>
                  <p className="muted">{t.ticket_type?.name || 'Tiket'} · {t.event?.city || t.event?.venue_name || 'Lokasi menyusul'}</p>
                  <p className="muted">
                    {t.event?.start_at
                      ? new Date(t.event.start_at).toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jakarta' })
                      : 'Tanggal menyusul'}
                  </p>
                </div>
                <div className="ticket-qr-wrap">
                  <QRCodeSVG value={t.ticket_code} size={176} level="M" marginSize={2} />
                  <small className="ticket-code">{t.ticket_code}</small>
                </div>
                <p className="muted ticket-help">
                  Tunjukkan QR ini kepada petugas check-in. Jangan bagikan kode tiket kepada orang lain.
                </p>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
