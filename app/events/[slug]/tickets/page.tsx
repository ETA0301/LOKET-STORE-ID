import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase-server';
import { EventCheckout } from '../checkout';

export default async function EventTicketsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await createClient();
  const { data: event, error } = await supabase.from('etx_events')
    .select('id,title,slug,start_at,venue_name,city').eq('slug', slug).eq('status', 'published').maybeSingle();
  if (error || !event) notFound();
  const { data, error: ticketError } = await supabase.from('etx_ticket_types')
    .select('id,name,description,price,currency,quantity_total,quantity_reserved,quantity_sold,sales_start_at,sales_end_at')
    .eq('event_id', event.id).eq('is_active', true).order('price', { ascending: true });
  if (ticketError) throw new Error('Kategori tiket belum dapat dimuat. Silakan coba kembali.');
  const tickets = (data || []).map((t) => ({
    id: t.id, name: t.name, description: t.description, price: Number(t.price), currency: t.currency,
    available: Math.max(0, t.quantity_total - t.quantity_reserved - t.quantity_sold),
    salesStartAt: t.sales_start_at, salesEndAt: t.sales_end_at,
  }));
  return (
    <main className="wrap section" style={{ maxWidth: 760 }}>
      <Link href={`/events/${event.slug}`} className="back-link">← Kembali ke detail event</Link>
      <section className="event-panel" style={{ marginTop: 18 }}>
        <span className="eyebrow">PEMESANAN TIKET</span>
        <h1 style={{ marginTop: 8 }}>{event.title}</h1>
        <p className="muted">
          {new Intl.DateTimeFormat('id-ID', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(event.start_at))} WIB · {event.venue_name || 'Lokasi menyusul'}{event.city ? `, ${event.city}` : ''}
        </p>
        <p style={{ color: 'var(--text-muted)', lineHeight: 1.7, fontSize: 14 }}>
          Pilih kategori dan jumlah tiket. Anda dapat menyelesaikan pembelian tanpa mendaftar akun atau login.
        </p>
        {tickets.length ? <EventCheckout tickets={tickets} /> : <p className="muted">Tiket belum tersedia untuk event ini.</p>}
      </section>
    </main>
  );
}
