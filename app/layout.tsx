import type { Metadata, Viewport } from 'next';
import './globals.css';
import { SiteHeader } from '@/components/site-header';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://loket.store';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'LOKET STORE — Temukan Event & Beli Tiket',
    template: '%s · LOKET STORE',
  },
  description: 'Jelajahi konser, festival, pameran, olahraga, dan event menarik. Pesan tiket online dengan mudah, aman, dan cepat di LOKET STORE.',
  keywords: ['tiket event', 'tiket konser', 'tiket festival', 'beli tiket online', 'loket store', 'event indonesia'],
  authors: [{ name: 'LOKET STORE' }],
  creator: 'LOKET STORE',
  icons: { icon: '/logo.svg' },
  referrer: 'no-referrer',
  openGraph: {
    type: 'website',
    locale: 'id_ID',
    url: SITE_URL,
    siteName: 'LOKET STORE',
    title: 'LOKET STORE — Temukan Event & Beli Tiket',
    description: 'Jelajahi konser, festival, pameran, olahraga, dan event menarik. Pesan tiket online dengan mudah, aman, dan cepat.',
    images: [{ url: '/logo.svg', width: 1200, height: 630, alt: 'LOKET STORE' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'LOKET STORE — Temukan Event & Beli Tiket',
    description: 'Jelajahi konser, festival, pameran, olahraga, dan event menarik. Pesan tiket online dengan mudah.',
    images: ['/logo.svg'],
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } },
};

export const viewport: Viewport = {
  themeColor: '#12337d',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
