import Link from 'next/link';
import { createClient } from '@/lib/supabase-server';
import { safeImageUrl } from '@/lib/safe-image-url';

type PublicEvent = {
  id: string;
  title: string;
  slug: string;
  city: string | null;
  category: string | null;
  start_at: string;
  end_at: string | null;
  cover_image_url: string | null;
};
type PublicBanner = { id: string; title: string; image_url: string; target_url: string | null };
type PublicTicket = { event_id: string; price: number; currency: string; quantity_total: number; quantity_reserved: number; quantity_sold: number; is_active: boolean };

const categories = [
  { label: 'Musik', icon: '♫', query: 'Musik' },
  { label: 'Pameran', icon: '▦', query: 'Pameran' },
  { label: 'Teater', icon: '▣', query: 'Teater' },
  { label: 'Olahraga', icon: '⚽', query: 'Olahraga' },
  { label: 'Wahana', icon: '◈', query: 'Wahana' },
  { label: 'Wisata', icon: '⌁', query: 'Wisata' },
  { label: 'Talkshow', icon: '◉', query: 'Talkshow' },
  { label: 'Workshop', icon: '✎', query: 'Workshop' },
  { label: 'Kompetisi', icon: '♜', query: 'Kompetisi' },
  { label: 'Festival', icon: '✦', query: 'Festival' },
];
const regions = ['Jawa Timur', 'Kalimantan', 'Sulawesi', 'Indonesia Timur', 'Sumatera', 'Jabodetabek', 'Jawa Barat', 'DIY–Jateng'];

function formatDate(value: string) {
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date(value));
}
function formatPrice(value: number | null) {
  if (value === null) return 'Harga belum tersedia';
  if (value <= 0) return 'Gratis';
  return `Mulai ${new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value)}`;
}

export default async function Home() {
  let events: PublicEvent[] = [];
  let catalogUnavailable = false;
  let banners: PublicBanner[] = [];
  const prices = new Map<string, number>();
  const sales = new Map<string, number>();
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('etx_events')
      .select('id,title,slug,city,category,start_at,end_at,cover_image_url')
      .eq('status', 'published')
      .order('start_at', { ascending: true })
      .limit(24);
    if (error) throw error;
    events = (data || []) as PublicEvent[];

    if (events.length) {
      const { data: ticketData } = await supabase
        .from('etx_ticket_types')
        .select('event_id,price,currency,quantity_total,quantity_reserved,quantity_sold,is_active')
        .in('event_id', events.map((event) => event.id))
        .eq('is_active', true);
      const tickets = (ticketData || []) as PublicTicket[];
      for (const ticket of tickets) {
        sales.set(ticket.event_id, (sales.get(ticket.event_id) || 0) + Number(ticket.quantity_sold || 0));
        const available = ticket.quantity_total - ticket.quantity_reserved - ticket.quantity_sold;
        if (available < 1) continue;
        const price = Number(ticket.price);
        const current = prices.get(ticket.event_id);
        if (Number.isFinite(price) && (current === undefined || price < current)) prices.set(ticket.event_id, price);
      }
    }

    const { data: bannerData } = await supabase.from('etx_site_banners').select('id,title,image_url,target_url').eq('is_active', true).order('sort_order').order('created_at', { ascending: false }).limit(5);
    banners = (bannerData || []) as PublicBanner[];
  } catch {
    catalogUnavailable = true;
  }

  const featured = events.slice(0, 8);
  const popular = [...events].sort((a, b) => (sales.get(b.id) || 0) - (sales.get(a.id) || 0)).slice(0, 4);
  const nearby = events.slice(0, 8);
  const heroStyle = banners[0] && safeImageUrl(banners[0].image_url)
    ? { backgroundImage: `linear-gradient(90deg,rgba(10,28,76,.94),rgba(10,28,76,.72) 55%,rgba(10,28,76,.18)),url("${safeImageUrl(banners[0].image_url)}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : undefined;

  return (
    <main className="home-page">
      <div className="home-container">
        <section className="home-hero-banner" aria-label="Temukan dan beli tiket event" style={heroStyle}>
          <div className="hero-banner-copy">
            <span className="home-kicker">TEMUKAN MOMEN TERBAIKMU</span>
            <h1>Temukan event seru.<br /><span>Amankan tiketmu.</span></h1>
            <p>Jelajahi konser, festival, pameran, olahraga, dan pengalaman menarik di berbagai kota. Pilih event dan pesan tiket dengan mudah bersama LOKET STORE.</p>
            <Link href="/events" className="home-primary-button">Jelajahi Event <span aria-hidden="true">→</span></Link>
          </div>
          <div className="hero-banner-art" aria-hidden="true">
            <span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" />
            <div className="art-ticket"><span>LOKET STORE</span><strong>YOUR<br />NEXT<br />MOMENT</strong><small>DISCOVER · BOOK · EXPERIENCE</small></div>
            <span className="art-spark spark-one">✦</span><span className="art-spark spark-two">✧</span>
          </div>
        </section>

        <section className="home-section" aria-labelledby="recommend-title">
          <div className="home-section-heading"><div><span className="home-kicker">PILIHAN UNTUKMU</span><h2 id="recommend-title">Rekomendasi Event</h2></div><Link href="/events" className="home-see-all">Lihat semua <span>→</span></Link></div>
          {featured.length ? <div className="home-event-row">
            {featured.map((event) => {
              const image = safeImageUrl(event.cover_image_url);
              return <Link className="home-event-card" href={`/events/${event.slug}`} key={event.id}>
                <div className="home-event-image" style={image ? { backgroundImage: `linear-gradient(0deg,rgba(10,28,76,.22),rgba(10,28,76,0)),url("${image}")` } : undefined}>
                  {!image && <span className="home-image-placeholder">{event.title}</span>}
                  <span className="event-image-category">{event.category || 'EVENT'}</span>
                </div>
                <div className="home-event-info"><h3>{event.title}</h3><p><span aria-hidden="true">▦</span> {formatDate(event.start_at)}</p><p className="event-location">⌖ {event.city || 'Indonesia'}</p><div className="event-card-bottom"><strong>{formatPrice(prices.get(event.id) ?? null)}</strong><small>Lihat tiket →</small></div></div>
              </Link>;
            })}
          </div> : <div className="home-empty-state"><strong>{catalogUnavailable ? 'Katalog event belum terhubung' : 'Event segera hadir!'}</strong><span>{catalogUnavailable ? 'Periksa konfigurasi Supabase untuk menampilkan event.' : 'Belum ada event yang dipublikasikan. Event baru akan tampil di sini.'}</span>{!catalogUnavailable && <Link href="/events">Jelajahi katalog event →</Link>}</div>}
        </section>

        <section className="home-section home-trending" aria-labelledby="trending-title">
          <div className="home-centered-heading"><span className="home-kicker">JANGAN LEWATKAN</span><h2 id="trending-title">Laris Manis</h2><p>Event pilihan yang bisa menjadi agenda seru berikutnya.</p></div>
          <div className="trending-strip">
            {popular.map((event, index) => {
              const image = safeImageUrl(event.cover_image_url);
              return <Link href={`/events/${event.slug}`} className={`trending-tile tile-${index + 1}`} key={event.id} style={image ? { backgroundImage: `linear-gradient(0deg,rgba(8,20,55,.88),rgba(8,20,55,.12)),url("${image}")` } : undefined}>
                <span className="trending-label">{event.city || 'EVENT PILIHAN'}</span><strong>{event.title}</strong><small>{formatDate(event.start_at)}</small>
              </Link>;
            })}
            {!popular.length && <div className="trending-placeholder"><strong>Temukan event favoritmu</strong><span>Konser, festival, komunitas, dan banyak pengalaman menarik.</span></div>}
          </div>
        </section>

        <section className="home-section" aria-labelledby="category-title">
          <div className="home-section-heading"><div><span className="home-kicker">JELAJAHI MINATMU</span><h2 id="category-title">Kategori Event</h2></div><Link href="/events" className="home-see-all">Semua kategori →</Link></div>
          <div className="home-categories">{categories.map(category => <Link href={`/events?search=${encodeURIComponent(category.query)}`} className="home-category" key={category.label}><span>{category.icon}</span><strong>{category.label}</strong></Link>)}</div>
        </section>

        <section className="home-section home-nearby" aria-labelledby="nearby-title">
          <div className="home-section-heading"><div><span className="home-kicker">CARI PENGALAMAN DI SEKITARMU</span><h2 id="nearby-title">Event Terdekat</h2></div><Link href="/events" className="home-see-all">Lihat semua →</Link></div>
          {nearby.length ? <div className="nearby-event-grid">{nearby.map(event => {
            const image = safeImageUrl(event.cover_image_url);
            return <Link href={`/events/${event.slug}`} key={event.id} className="nearby-event-card">
              <div className="nearby-event-image" style={image ? { backgroundImage: `url("${image}")` } : undefined}>{!image && <span>{event.title}</span>}</div>
              <div className="nearby-event-copy"><strong>{event.title}</strong><small>{formatDate(event.start_at)} · {event.city || 'Indonesia'}</small><b>{formatPrice(prices.get(event.id) ?? null)}</b></div>
            </Link>;
          })}</div> : <div className="home-empty-state compact">Belum ada event terdekat yang dipublikasikan.</div>}
        </section>

        <section className="home-section home-regions" aria-labelledby="regions-title">
          <div className="home-centered-heading"><span className="home-kicker">JELAJAHI BERBAGAI KOTA</span><h2 id="regions-title">Temukan Event Menarik di Kotamu!</h2><p>Pilih wilayah dan temukan pengalaman menarik di sekitarmu.</p></div>
          <div className="region-grid">{regions.map((region, index) => <Link href={`/events?search=${encodeURIComponent(region)}`} key={region} className={`region-card region-${index + 1}`}><span>{region}</span><small>Jelajahi event →</small></Link>)}</div>
        </section>
      </div>
      <footer className="home-footer"><div className="home-container footer-layout"><div><strong>LOKET <span>STORE</span></strong><p>Temukan event. Beli tiket. Ciptakan pengalaman.</p></div><div className="footer-links"><Link href="/events">Jelajah Event</Link><Link href="/my-tickets">Tiket Saya</Link><Link href="/organizer/apply">Jadi Organizer</Link><Link href="/login">Masuk</Link></div><small>© {new Date().getFullYear()} LOKET STORE. Seluruh hak cipta dilindungi.</small></div></footer>
    </main>
  );
}
