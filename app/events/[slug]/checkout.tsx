'use client';

import { useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase-browser';
import { readFunctionError, translateCode } from '@/lib/function-error';

type Ticket = {
  id: string; name: string; description: string | null; price: number; currency: string;
  available: number; salesStartAt: string | null; salesEndAt: string | null;
};

const money = (value: number) => new Intl.NumberFormat('id-ID', {
  style: 'currency', currency: 'IDR', maximumFractionDigits: 0,
}).format(value);

export function EventCheckout({ tickets }: { tickets: Ticket[] }) {
  const [step, setStep] = useState(0);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [identityType, setIdentityType] = useState('KTP');
  const [identityNumber, setIdentityNumber] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [address, setAddress] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const now = Date.now();
  const selected = useMemo(() => tickets.filter(t => (quantities[t.id] || 0) > 0)
    .map(t => ({ ...t, quantity: quantities[t.id] || 0 })), [tickets, quantities]);
  const totalQuantity = selected.reduce((sum, t) => sum + t.quantity, 0);
  const total = selected.reduce((sum, t) => sum + t.price * t.quantity, 0);

  const setQuantity = (ticket: Ticket, quantity: number) => {
    setError('');
    setQuantities(old => {
      const next = { ...old };
      if (quantity <= 0) delete next[ticket.id];
      else next[ticket.id] = quantity;
      return next;
    });
  };

  function chooseStep(next: number) {
    setError('');
    if (next === 1) {
      if (!selected.length) { setError('Pilih minimal satu kategori tiket.'); return; }
      if (totalQuantity > 20) { setError('Maksimal 20 tiket dalam satu transaksi.'); return; }
      const unavailable = selected.find(t => t.quantity > t.available ||
        (t.salesStartAt && new Date(t.salesStartAt).getTime() > now) ||
        (t.salesEndAt && new Date(t.salesEndAt).getTime() < now));
      if (unavailable) { setError(`Kategori ${unavailable.name} sudah tidak tersedia atau penjualannya ditutup.`); return; }
    }
    if (next === 2 && (buyerName.trim().length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail) || identityNumber.trim().length < 4 ||
      whatsapp.replace(/\D/g, '').length < 9 || address.trim().length < 8)) {
      setError('Lengkapi seluruh data pemesan dengan benar sebelum melanjutkan.'); return;
    }
    setStep(next);
  }

  async function createOrder() {
    setError('');
    if (!selected.length || totalQuantity < 1 || totalQuantity > 20 ||
      selected.some(t => t.quantity > t.available ||
        (t.salesStartAt && new Date(t.salesStartAt).getTime() > Date.now()) ||
        (t.salesEndAt && new Date(t.salesEndAt).getTime() < Date.now()))) {
      setError('Periksa kembali kategori dan jumlah tiket. Kuota mungkin berubah.'); return;
    }
    if (!agreed) { setError('Mohon setujui syarat pemesanan terlebih dahulu.'); return; }
    setBusy(true);
    try {
      const supabase = createClient();
      const { data, error: invokeError } = await supabase.functions.invoke('etx-create-order', {
        body: {
          items: selected.map(t => ({ ticket_type_id: t.id, quantity: t.quantity })),
          buyer_name: buyerName.trim(), buyer_email: buyerEmail.trim(),
          buyer_identity_type: identityType, buyer_identity_number: identityNumber.trim(),
          buyer_whatsapp: whatsapp.trim(), buyer_address: address.trim(),
        },
      });
      if (invokeError) throw new Error(await readFunctionError(invokeError, 'Tidak dapat menghubungi layanan pembayaran.'));
      if (!data?.success || !data?.payment?.redirect_url || !data?.guest_access?.token) {
        throw new Error(translateCode(String(data?.message || data?.error || 'Transaksi belum berhasil dibuat.')));
      }
      window.location.assign(data.payment.redirect_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout gagal. Silakan coba kembali.');
      setBusy(false);
    }
  }

  const steps = ['Pilih tiket', 'Data pemesan', 'Pembayaran'];

  return (
    <section className="checkout-section">
      <div className="checkout-steps" aria-label="Tahapan pemesanan">
        {steps.map((name, index) => (
          <div key={name} className={`checkout-step ${step === index ? 'is-active' : ''} ${step >= index ? 'is-done' : ''}`}>
            <span className="checkout-step-num">{index + 1}</span>
            <span className="checkout-step-name">{name}</span>
          </div>
        ))}
      </div>

      {step === 0 && (
        <div className="checkout-step-content">
          <div>
            <h3>Pilih kategori tiket</h3>
            <p className="muted checkout-help">Pilih satu atau beberapa kategori. Semua kategori akan dibayar dalam satu transaksi.</p>
          </div>
          {tickets.map(ticket => {
            const quantity = quantities[ticket.id] || 0;
            const soldOut = ticket.available < 1;
            const closed = (ticket.salesStartAt && new Date(ticket.salesStartAt).getTime() > now) ||
              (ticket.salesEndAt && new Date(ticket.salesEndAt).getTime() < now);
            return (
              <div key={ticket.id} className={`checkout-ticket-row ${quantity ? 'is-selected' : ''} ${soldOut || closed ? 'is-disabled' : ''}`}>
                <div className="checkout-ticket-info">
                  <strong className="checkout-ticket-name">{ticket.name}</strong>
                  {ticket.description && <small className="checkout-ticket-desc">{ticket.description}</small>}
                  <small className="checkout-ticket-meta">
                    {soldOut ? 'Kuota habis' : closed ? 'Penjualan belum dibuka / sudah ditutup' : `${ticket.available} tiket tersedia`}
                  </small>
                </div>
                <strong className="checkout-ticket-price">{money(ticket.price)}</strong>
                {!soldOut && !closed && (
                  <div className="checkout-qty-control">
                    <span className="checkout-qty-label">{quantity ? 'Jumlah dipilih' : 'Tambahkan tiket'}</span>
                    <div className="checkout-qty-buttons">
                      <button type="button" aria-label={`Kurangi ${ticket.name}`} onClick={() => setQuantity(ticket, quantity - 1)} disabled={quantity <= 0} className="btn secondary checkout-qty-btn">−</button>
                      <strong className="checkout-qty-value">{quantity}</strong>
                      <button type="button" aria-label={`Tambah ${ticket.name}`} onClick={() => setQuantity(ticket, quantity + 1)} disabled={quantity >= ticket.available || totalQuantity >= 20} className="btn secondary checkout-qty-btn">+</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div className="checkout-summary-bar">
            <span>Total {totalQuantity} tiket</span>
            <strong>{money(total)}</strong>
          </div>
          <button type="button" className="btn block" onClick={() => chooseStep(1)}>Lanjutkan ke data pemesan →</button>
        </div>
      )}

      {step === 1 && (
        <div className="checkout-step-content">
          <div>
            <h3>Data pemesan</h3>
            <p className="muted checkout-help">Isi data yang benar untuk kebutuhan transaksi dan penerbitan e-ticket. Anda tidak perlu membuat akun atau login.</p>
          </div>
          <label className="checkout-field">Nama lengkap
            <input required minLength={2} maxLength={100} autoComplete="name" value={buyerName} onChange={e => setBuyerName(e.target.value)} placeholder="Nama sesuai identitas" />
          </label>
          <label className="checkout-field">Email aktif
            <input required type="email" maxLength={254} autoComplete="email" value={buyerEmail} onChange={e => setBuyerEmail(e.target.value)} placeholder="nama@email.com" />
          </label>
          <label className="checkout-field">Nomor WhatsApp
            <input required type="tel" minLength={9} maxLength={20} autoComplete="tel" value={whatsapp} onChange={e => setWhatsapp(e.target.value)} placeholder="08xxxxxxxxxx" />
          </label>
          <div className="checkout-field-row">
            <label className="checkout-field">Jenis identitas
              <select value={identityType} onChange={e => setIdentityType(e.target.value)}>
                <option value="KTP">KTP</option>
                <option value="SIM">SIM</option>
                <option value="PASPOR">Paspor</option>
                <option value="KARTU_PELAJAR">Kartu Pelajar</option>
                <option value="LAINNYA">Lainnya</option>
              </select>
            </label>
            <label className="checkout-field">Nomor identitas
              <input required minLength={4} maxLength={50} value={identityNumber} onChange={e => setIdentityNumber(e.target.value)} placeholder="Nomor identitas" />
            </label>
          </div>
          <label className="checkout-field">Alamat lengkap
            <textarea required minLength={8} maxLength={500} autoComplete="street-address" value={address} onChange={e => setAddress(e.target.value)} placeholder="Alamat lengkap" style={{ minHeight: 88, resize: 'vertical' }} />
          </label>
          <div className="checkout-button-row">
            <button type="button" className="btn secondary" onClick={() => setStep(0)}>← Kembali</button>
            <button type="button" className="btn" onClick={() => chooseStep(2)}>Periksa pesanan →</button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="checkout-step-content">
          <div>
            <h3>Konfirmasi &amp; pembayaran</h3>
            <p className="muted checkout-help">Semua kategori di bawah ini dibayar sekaligus dalam satu transaksi.</p>
          </div>
          <div className="checkout-review-card">
            {selected.map(t => (
              <div key={t.id} className="checkout-review-row">
                <span>{t.name} × {t.quantity}</span>
                <strong>{money(t.price * t.quantity)}</strong>
              </div>
            ))}
            <div className="checkout-review-total">
              <strong>Total {totalQuantity} tiket</strong>
              <strong>{money(total)}</strong>
            </div>
          </div>
          <div className="checkout-buyer-card">
            <strong>Data pemesan</strong>
            <p>
              {buyerName}<br />{buyerEmail}<br />{whatsapp}<br />{identityType}: {identityNumber}<br />{address}
            </p>
          </div>
          <div className="checkout-notice">
            Setelah menekan tombol pembayaran, Anda akan diarahkan ke halaman pembayaran aman Midtrans. Satu invoice mencakup seluruh kategori tiket yang dipilih. E-ticket diterbitkan setelah pembayaran berhasil dikonfirmasi.
          </div>
          <label className="checkout-agree">
            <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
            <span>Saya telah memeriksa data pemesanan dan menyetujui ketentuan transaksi serta kebijakan penyelenggara event.</span>
          </label>
          <div className="checkout-button-row">
            <button type="button" className="btn secondary" onClick={() => setStep(1)} disabled={busy}>← Ubah data</button>
            <button type="button" className="btn" onClick={createOrder} disabled={busy || !agreed}>{busy ? 'Menyiapkan pembayaran…' : 'Bayar semua tiket'}</button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="checkout-error">{error}</p>}
      <p className="muted checkout-footnote">Pembelian dapat dilakukan tanpa membuat akun atau login. Simpan tautan status pesanan setelah pembayaran untuk mengakses e-ticket.</p>

      <style>{`
        .checkout-section { display: grid; gap: 18px; margin-top: 16px; }
        .checkout-steps { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 8px; }
        .checkout-step {
          display: flex; flex-direction: column; align-items: center; gap: 6px;
          padding: 12px 6px 14px;
          border-bottom: 3px solid var(--line);
          color: var(--text-soft);
          font-size: 12px; font-weight: 700; text-align: center;
        }
        .checkout-step.is-active { border-bottom-color: var(--navy); color: var(--navy); }
        .checkout-step-num {
          display: inline-grid; place-items: center; width: 24px; height: 24px;
          border-radius: 50%; background: var(--surface-3); color: var(--text-muted); font-size: 12px; font-weight: 800;
        }
        .checkout-step.is-active .checkout-step-num { background: var(--navy); color: #fff; }
        .checkout-step.is-done .checkout-step-num { background: var(--navy-50); color: var(--navy); }
        .checkout-step-content { display: grid; gap: 14px; }
        .checkout-step-content h3 { margin: 0; font-size: 17px; }
        .checkout-help { margin: 4px 0 0; font-size: 13px; }
        .checkout-ticket-row {
          padding: 16px; border-radius: var(--radius); border: 1px solid var(--line);
          background: var(--surface); display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: start;
        }
        .checkout-ticket-row.is-selected { border-color: var(--navy); background: var(--navy-50); }
        .checkout-ticket-row.is-disabled { opacity: 0.55; }
        .checkout-ticket-info { display: grid; gap: 4px; }
        .checkout-ticket-name { font-size: 15px; }
        .checkout-ticket-desc { color: var(--text-muted); font-size: 13px; line-height: 1.5; }
        .checkout-ticket-meta { color: var(--text-muted); font-size: 12px; }
        .checkout-ticket-price { color: var(--navy); font-weight: 700; white-space: nowrap; }
        .checkout-qty-control { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
        .checkout-qty-label { font-size: 12px; color: var(--text-muted); }
        .checkout-qty-buttons { display: flex; align-items: center; gap: 10px; }
        .checkout-qty-btn { min-width: 36px; height: 36px; padding: 0; display: grid; place-items: center; }
        .checkout-qty-value { min-width: 24px; text-align: center; }
        .checkout-summary-bar {
          display: flex; justify-content: space-between; align-items: center;
          padding: 14px 0; border-top: 1px solid var(--line); color: var(--text);
        }
        .checkout-summary-bar strong { font-size: 19px; color: var(--navy); }
        .checkout-field { display: grid; gap: 7px; color: var(--text); font-size: 13px; font-weight: 700; }
        .checkout-field input, .checkout-field select, .checkout-field textarea {
          padding: 12px 14px; border: 1px solid var(--line-strong); border-radius: var(--radius);
          background: var(--surface); color: var(--text); font: inherit; font-size: 14px;
        }
        .checkout-field input:focus, .checkout-field select:focus, .checkout-field textarea:focus {
          outline: none; border-color: var(--navy-400); box-shadow: 0 0 0 3px rgba(36,87,196,.14);
        }
        .checkout-field-row { display: grid; grid-template-columns: minmax(0,.8fr) minmax(0,1.2fr); gap: 10px; }
        .checkout-button-row { display: flex; gap: 10px; }
        .checkout-button-row .btn { flex: 1; }
        .checkout-review-card { border: 1px solid var(--line); border-radius: var(--radius); padding: 16px; background: var(--surface-2); }
        .checkout-review-row { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 10px; font-size: 13px; color: var(--text); }
        .checkout-review-total { display: flex; justify-content: space-between; gap: 12px; margin-top: 14px; padding-top: 13px; border-top: 1px solid var(--line); color: var(--navy); }
        .checkout-review-total strong:last-child { font-size: 20px; }
        .checkout-buyer-card { border: 1px solid var(--line); border-radius: var(--radius); padding: 15px; }
        .checkout-buyer-card p { margin: 8px 0 0; color: var(--text-muted); line-height: 1.7; font-size: 13px; }
        .checkout-notice { padding: 14px; background: var(--warning-bg); border: 1px solid #f1dfb4; border-radius: var(--radius); color: #74551b; font-size: 12px; line-height: 1.65; }
        .checkout-agree { display: flex; gap: 10px; align-items: start; font-size: 12px; line-height: 1.6; color: var(--text-muted); }
        .checkout-agree input { margin-top: 3px; width: 17px; height: 17px; flex: 0 0 17px; }
        .checkout-error { color: var(--danger); background: var(--danger-bg); border: 1px solid #f3c9c7; border-radius: var(--radius); padding: 12px; margin: 0; font-size: 13px; }
        .checkout-footnote { font-size: 11px; margin: 0; }
        @media (max-width: 520px) {
          .checkout-field-row { grid-template-columns: 1fr; }
          .checkout-ticket-row { grid-template-columns: 1fr; }
        }
      `}</style>
    </section>
  );
}
