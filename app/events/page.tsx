import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@/lib/supabase-server';
import { safeImageUrl } from '@/lib/safe-image-url';

type PublicEvent = { id: string; title: string; slug: string; city: string | null; category: string | null; start_at: string; cover_image_url: string | null };
type PublicTicket = { event_id: string; price: number; quantity_total: number; quantity_reserved: number; quantity_sold: number; is_active: boolean };

const categories = ['Semua', 'Musik', 'Pameran', 'Wahana', 'Teater', 'Olahraga', 'Wisata', 'Talkshow', 'Workshop', 'Kompetisi', 'Festival'];
const regionCities: Record<string, string[]> = {
  'Jawa Timur': ['Surabaya', 'Malang', 'Kediri', 'Jember', 'Banyuwangi', 'Madiun'],
  'Kalimantan': ['Pontianak', 'Banjarmasin', 'Balikpapan', 'Samarinda', 'Palangkaraya', 'Tarakan'],
  'Sulawesi': ['Makassar', 'Manado', 'Palu', 'Kendari', 'Gorontalo', 'Mamuju'],
  'Indonesia Timur': ['Denpasar', 'Mataram', 'Kupang', 'Ambon', 'Jayapura', 'Sorong'],
  'Sumatera': ['Medan', 'Pekanbaru', 'Padang', 'Palembang', 'Lampung', 'Banda Aceh', 'Jambi', 'Bengkulu'],
  'Jabodetabek': ['Jakarta', 'Bogor', 'Depok', 'Tangerang', 'Bekasi'],
  'Jawa Barat': ['Bandung', 'Cirebon', 'Sukabumi', 'Garut', 'Tasikmalaya', 'Purwakarta'],
  'DIY–Jateng': ['Yogyakarta', 'Jogja', 'Semarang', 'Solo', 'Surakarta', 'Magelang', 'Purwokerto'],
};
const money = (value: number | null) => value === null ? 'Harga belum tersedia' : value <= 0 ? 'Gratis' : `Mulai ${new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value)}`;

export const metadata: Metadata = {
  title: 'Jelajahi Event',
  description: 'Temukan acara favorit dan pesan tiketmu dengan mudah. Konser, festival, pameran, olahraga, dan banyak lagi.',
  openGraph: {
    title: 'Jelajahi Event · LOKET STORE',
    description: 'Temukan acara favorit dan pesan tiketmu dengan mudah.',
  },
};

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ search?: string }> }) {
  const params = await searchParams;
  const search = (params.search || '').trim().slice(0, 80);
  const safeSearch = search.replace(/[^\p{L}\p{N}\s_-]/gu, ' ').replace(/\s+/g, ' ').trim();
  let events: PublicEvent[] = [];
  const prices = new Map<string, number>();
  let error = '';
  try {
    const supabase = await createClient();
    let eventQuery = supabase.from('etx_events').select('id,title,slug,city,category,start_at,cover_image_url').eq('status', 'published');
    if (safeSearch) {
      const region = Object.keys(regionCities).find((name) => name.toLowerCase() === safeSearch.toLowerCase());
      const filters = [`title.ilike.%${safeSearch}%`, `category.ilike.%${safeSearch}%`, `city.ilike.%${safeSearch}%`];
      if (region) filters.push(...regionCities[region].map((city) => `city.ilike.%${city}%`));
      eventQuery = eventQuery.or(filters.join(','));
    }
    const result = await eventQuery.order('start_at', { ascending: true }).limit(60);
    if (result.error) throw result.error;
    events = (result.data || []) as PublicEvent[];
    if (events.length) {
      const { data: ticketData } = await supabase.from('etx_ticket_types')
        .select('event_id,price,quantity_total,quantity_reserved,quantity_sold,is_active')
        .in('event_id', events.map(event => event.id)).eq('is_active', true);
      for (const ticket of (ticketData || []) as PublicTicket[]) {
        if (ticket.quantity_total - ticket.quantity_reserved - ticket.quantity_sold < 1) continue;
        const price = Number(ticket.price);
        const previous = prices.get(ticket.event_id);
        if (Number.isFinite(price) && (previous === undefined || price < previous)) prices.set(ticket.event_id, price);
      }
    }
  } catch {
    error = 'Katalog belum terhubung. Pastikan konfigurasi Supabase dan akses publik sudah benar.';
  }

  return (
    <main className="events-page">
      <div className="events-container">
        <div className="events-heading">
          <div>
            <span className="home-kicker">LOKET STORE DISCOVERY</span>
            <h1>Jelajahi Event</h1>
            <p className="muted">Temukan acara favorit dan pesan tiketmu dengan mudah.</p>
          </div>
          <span className="events-count">{events.length} event</span>
        </div>
        <nav className="events-category-filter" aria-label="Kategori event">
          {categories.map(category => (
            <Link
              key={category}
              href={category === 'Semua' ? '/events' : `/events?search=${encodeURIComponent(category)}`}
              className={search.toLowerCase() === category.toLowerCase() || (!search && category === 'Semua') ? 'selected' : ''}
            >
              {category}
            </Link>
          ))}
        </nav>
        {search && (
          <div className="events-search-summary">
            Hasil pencarian untuk <strong>&ldquo;{search}&rdquo;</strong>
            <Link href="/events">Hapus filter</Link>
          </div>
        )}
        {error && <p className="events-error" role="alert">{error}</p>}
        {!events.length ? (
          <div className="events-empty">
            <div style={{ fontSize: 42 }}>🎫</div>
            <strong>{search ? 'Event tidak ditemukan' : 'Belum ada event yang tersedia'}</strong>
            <span>{search ? 'Coba kata kunci, kategori, atau kota lainnya.' : 'Event yang sudah dipublikasikan akan muncul di halaman ini.'}</span>
            <Link href="/events" className="btn secondary">Lihat semua event</Link>
          </div>
        ) : (
          <div className="events-grid">
            {events.map(event => {
              const image = safeImageUrl(event.cover_image_url);
              return (
                <Link className="catalog-event-card" href={`/events/${event.slug}`} key={event.id}>
                  <div className="catalog-event-image" style={image ? { backgroundImage: `linear-gradient(0deg,rgba(10,28,76,.12),transparent),url("${image}")` } : undefined}>
                    {!image && <span>{event.title}</span>}
                    {event.category && <small>{event.category}</small>}
                  </div>
                  <div className="catalog-event-body">
                    <h2>{event.title}</h2>
                    <p>▦ {new Date(event.start_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })}</p>
                    <p>⌖ {event.city || 'Indonesia'}</p>
                    <div>
                      <strong>{money(prices.get(event.id) ?? null)}</strong>
                      <span>Lihat tiket →</span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
