'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { createClient } from '@/lib/supabase-browser';

type PaymentState = { status: string; order_number: string; total_amount: number; currency: string; expires_at: string };
type IssuedTicket = { ticket_code: string; status: string; ticket_name: string };

function ResultContent() {
  const params = useSearchParams();
  const orderNumber = params.get('order') || '';
  const access = params.get('access') || '';
  const [order, setOrder] = useState<PaymentState | null>(null);
  const [tickets, setTickets] = useState<IssuedTicket[]>([]);
  const [message, setMessage] = useState('Memeriksa status pembayaran…');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orderNumber || !access) {
      setMessage('Tautan akses pesanan tidak lengkap. Gunakan tautan status pesanan yang diberikan setelah checkout.');
      setLoading(false);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const supabase = createClient();
    const check = async () => {
      const { data, error } = await supabase.functions.invoke('etx-guest-order-status', {
        body: { order_number: orderNumber, access_token: access },
      });
      if (!active) return;
      if (error || !data?.success) {
        setMessage('Tautan pesanan tidak valid atau tidak dapat diakses. Periksa kembali tautan yang Anda gunakan.');
        setLoading(false);
        return;
      }
      setOrder(data.order as PaymentState);
      setTickets((data.tickets || []) as IssuedTicket[]);
      setLoading(false);
      if (data.order.status === 'paid') setMessage('Pembayaran berhasil dikonfirmasi. E-ticket Anda sudah diterbitkan. Simpan QR Code berikut.');
      else if (data.order.status === 'expired') setMessage('Batas waktu pembayaran telah berakhir. Silakan lakukan pemesanan ulang.');
      else if (data.order.status === 'cancelled') setMessage('Pesanan ini dibatalkan.');
      else if (data.order.status === 'pending' && attempts < 30) {
        setMessage('Menunggu konfirmasi pembayaran dari Midtrans…');
        attempts += 1;
        timer = setTimeout(check, 3000);
      } else setMessage('Status pesanan masih menunggu. Muat ulang halaman ini beberapa saat lagi.');
    };
    void check();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [orderNumber, access]);

  const paid = order?.status === 'paid';
  const pending = loading || order?.status === 'pending';
  const failed = order?.status === 'expired' || order?.status === 'cancelled';

  return (
    <main className="wrap section payment-result-page" style={{ maxWidth: 680 }}>
      <section className={`payment-result-card ${paid ? 'is-success' : pending ? 'is-pending' : failed ? 'is-failed' : ''}`}>
        <div className="payment-result-icon" aria-hidden="true">
          {paid ? '✓' : pending ? <span className="ls-spinner" aria-label="Memuat" /> : '◷'}
        </div>
        <div className="eyebrow">STATUS PEMBAYARAN</div>
        <h1>{paid ? 'Pembayaran berhasil' : pending ? 'Menunggu pembayaran' : 'Pesanan tidak aktif'}</h1>
        <p className="muted" role="status">{message}</p>

        {order && (
          <div className="payment-summary">
            <div className="payment-summary-row"><span>Nomor pesanan</span><strong>{order.order_number}</strong></div>
            <div className="payment-summary-row">
              <span>Total</span>
              <strong>{new Intl.NumberFormat('id-ID', { style: 'currency', currency: order.currency || 'IDR', maximumFractionDigits: 0 }).format(Number(order.total_amount))}</strong>
            </div>
            <div className="payment-summary-row">
              <span>Status</span>
              <strong className={`payment-status-pill payment-status-${order.status}`}>{order.status.toUpperCase()}</strong>
            </div>
          </div>
        )}

        {paid && tickets.map((ticket, index) => (
          <div key={ticket.ticket_code} className="payment-ticket-card">
            <h2>{ticket.ticket_name} · #{index + 1}</h2>
            <div className="ticket-qr-wrap">
              <QRCodeSVG value={ticket.ticket_code} size={190} level="M" marginSize={2} />
              <strong className="ticket-code">{ticket.ticket_code}</strong>
              <small className="muted">Status tiket: {ticket.status.toUpperCase()}</small>
            </div>
          </div>
        ))}

        <p className="muted payment-help">
          Simpan halaman ini atau screenshot QR Code. Jangan bagikan tautan akses pesanan dan QR Code kepada orang lain.
        </p>
        <div className="payment-result-actions">
          <Link className="btn secondary" href="/events">Jelajahi event lain</Link>
          {paid && <Link className="btn" href="/">Kembali ke beranda</Link>}
        </div>
      </section>
    </main>
  );
}

export default function PaymentResultPage() {
  return (
    <Suspense fallback={<main className="wrap section">Memuat status pembayaran…</main>}>
      <ResultContent />
    </Suspense>
  );
}
