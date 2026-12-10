import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="wrap section" style={{ maxWidth: 560, textAlign: 'center', marginTop: 80 }}>
      <div style={{ fontSize: 72, marginBottom: 16 }} aria-hidden="true">🔍</div>
      <p className="eyebrow">404 — PAGE NOT FOUND</p>
      <h1 style={{ margin: '12px 0' }}>Halaman tidak ditemukan</h1>
      <p className="muted" style={{ marginBottom: 24 }}>
        Maaf, halaman yang Anda cari tidak ada atau sudah dipindahkan. Mari kita kembali ke jalur yang benar.
      </p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link href="/" className="btn">Kembali ke beranda</Link>
        <Link href="/events" className="btn secondary">Jelajahi event</Link>
      </div>
    </main>
  );
}
