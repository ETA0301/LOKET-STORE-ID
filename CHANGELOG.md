# CHANGELOG — LOKET STORE Premium Final Updated

**Versi:** Premium Final Updated (10 Desember 2026 — audit independen kedua)

---

## Ringkasan

Rilis ini melanjutkan audit Premium Final sebelumnya dengan lapisan pertahanan tambahan:
1. Helper `safeExternalUrl` baru untuk URL pembelian eksternal.
2. Routing `<img src>` di dashboard admin & organizer melalui `safeImageUrl` (defence in depth).
3. `rel="noopener noreferrer"` pada link eksternal.
4. Migration 015: CHECK constraint URL https-only + index operasional + komentar skema.
5. Validasi sintaks SQL seluruh migration (001 → 015) via SQLFluff (PostgreSQL dialect).

Semua perubahan bersifat **additive** — tidak ada fitur lama yang dihapus, tidak ada tabel/kolom yang di-rename, dan tidak ada perilaku UI yang diubah.

---

## Breaking Changes

### Database
- **Migration 013 wajib dijalankan** pada semua environment (staging + production) yang sudah menjalankan migration 001-012.
- **Migration 015 direkomendasikan** segera setelah 014. Tidak destruktif: data lama yang non-https di-null-kan (bukan dihapus). Namun, setelah migration ini, INSERT/UPDATE dengan URL non-https ke `cover_image_url`, `logo_url`, atau `image_url` akan ditolak oleh CHECK constraint baru.
- Migration ini mengubah `etx_mark_order_paid()` dan `etx_admin_remove_event()` — kedua fungsi sekarang memiliki perilaku yang lebih aman (race-condition tolerant + explicit archived status).
- Data lama: event yang sebelumnya di-archived sebagai `cancelled` akan di-backfill ke `archived` berdasarkan audit log.

### Frontend
- `globals.css` dirombak total — design system baru dengan tokens berbeda. Custom inline styles di halaman detail event telah diganti dengan class CSS.
- Header sekarang auth-aware: menampilkan tombol "Masuk" untuk guest, chip akun + dropdown dengan "Keluar" untuk user login.
- Bottom nav mobile: label "Masuk" untuk guest, "Profil" untuk user login.

---

## Bug Fixes

### Kritis
- **BUG-001:** Race-condition settlement dihapus oleh migration 011 → dikembalikan di migration 013. Sebelumnya, customer yang membayar tepat waktu bisa kehilangan tiket jika webhook Midtrans tiba beberapa detik setelah job expiry melepas stok. Sekarang, stok di-re-reserve atomik per item, dan `ORDER_NOT_PAYABLE` hanya muncul jika stok benar-benar habis.
- **BUG-002:** Event archived menggunakan status `cancelled` (semantik salah) → status `archived` eksplisit ditambahkan ke CHECK constraint. Backfill data lama berdasarkan audit log.

### Fungsional
- **BUG-003:** Admin `load()` useCallback dependency `[eventForm.organizer]` menyebabkan re-fetch seluruh data setiap kali dropdown organizer berubah → dependency dihapus, organizer default di-set hanya saat inisialisasi.
- **BUG-004:** Admin `createEvent` tidak validasi tanggal sebelum `toISOString()` → throw `RangeError` jika field kosong → validasi eksplisit ditambahkan.
- **BUG-005:** `URL.createObjectURL` tidak di-revoke → memory leak → `useRef` + cleanup di `useEffect`.
- **BUG-006:** `slugify` tidak konsisten antara organizer dan admin → NFD normalization diseragamkan.
- **BUG-007:** `etx-checkin` dan `etx-my-tickets` Edge Function menggunakan non-null assertion `!` pada env var → throw `TypeError` jika env tidak set → validasi eksplisit dengan error 503.
- **BUG-008:** `QRCodeSVG` prop `includeMargin` deprecated di qrcode.react v4 → diganti dengan `marginSize={2}`.

---

## New Features

### Frontend
- **Header auth-aware:** Chip akun dengan avatar inisial, dropdown menu dengan tombol "Keluar", link "Dashboard EO" dan "Super Admin" muncul kondisional berdasarkan role.
- **Organizer: edit event & edit ticket type:** Modal edit event (nama, kategori, kota, venue, alamat, deskripsi) dan modal edit ticket type (nama, harga, kuota) ditambahkan ke `/organizer`. Sebelumnya organizer hanya bisa create + submit review.
- **Admin: unarchive event:** Tombol "Buka dari arsip" untuk mengembalikan event archived ke status draft.
- **Loading skeletons:** Shimmer animation untuk admin dashboard, my-tickets, organizer dashboard.
- **Empty states:** Ikon + judul + deskripsi + CTA untuk state kosong di semua halaman.
- **Confirmation dialogs:** `confirm()` untuk hapus event, hapus ticket type, hapus banner, publish event, unarchive event.
- **Status pills:** Badge berwarna untuk status event, order, ticket (success/warning/danger/info).

### SEO
- **Per-page metadata:** `generateMetadata` di event detail page (dynamic OG image, title, description). Metadata terpisah di events page.
- **Sitemap.xml dinamis:** `app/sitemap.ts` — static routes + published events, refresh hourly.
- **Robots.txt dinamis:** `app/robots.ts` — allow all, disallow admin/dashboard/organizer/payment.
- **Open Graph & Twitter Card:** Root layout + event detail page.
- **Theme color:** `#12337d` untuk mobile browser address bar.

### Performance
- **Image optimization config:** `next.config.ts` dengan `images.remotePatterns` untuk Supabase Storage, format AVIF/WebP.
- **Security headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self)`.
- **Cache headers:** `/events/:slug*` → `Cache-Control: public, max-age=60, stale-while-revalidate=300`.
- **Compression:** `compress: true` di next.config.
- **PoweredByHeader:** disabled.

### Database
- **Migration 013:** 4 hal baru:
  1. Status `archived` eksplisit + backfill data lama.
  2. `etx_admin_remove_event()` menggunakan `archived`.
  3. `etx_mark_order_paid()` race-condition tolerant (restored from migration 006, dropped by 011).
  4. 4 index tambahan untuk query storefront/admin.
- **RLS guard:** Policy baru `etx_ticket_type_archived_guard` — ticket types dari event non-published tidak bisa di-enumerate oleh anon.
- **Organizer update guard:** `etx_event_member_update` policy diperbarui — organizer tidak bisa flip event archived kembali ke published (hanya admin).

---

## UI/UX Redesign

### Design System
- **Font:** Plus Jakarta Sans (headings + body) + Inter (fallback).
- **Color palette:** Light surface (`#f4f7fe`), deep navy (`#12337d`), warm amber CTA (`#ff8a00`).
- **Spacing:** 8px grid, generous whitespace.
- **Radius:** 8/12/18/24px + pill 999px.
- **Shadows:** 4 levels (sm/default/lg/xl) dengan navy-tinted.
- **Transitions:** 180ms cubic-bezier(0.4, 0, 0.2, 1).

### Komponen Baru
- `.btn` (primary/secondary/amber/danger/block)
- `.field` (input/select/textarea dengan focus ring)
- `.event-panel` (card dengan border + radius)
- `.admin-modal` + `.admin-modal-backdrop` (dialog dengan blur)
- `.admin-tabs` (tab navigation horizontal scrollable)
- `.admin-table` (responsive table dengan hover)
- `.admin-status-pill` (badge berwarna berdasarkan status)
- `.skeleton-line` / `.skeleton-card` (shimmer loading)
- `.ls-empty-state` (empty state dengan ikon)
- `.ls-alert` (info/error/success alert)
- `.ls-spinner` (CSS spinner)
- `.ticket-card` / `.ticket-qr-wrap` (my-tickets)
- `.payment-result-card` (payment status dengan ikon kontekstual)
- `.checkout-*` (checkout component scoped styles)

### Responsive
- Mobile-first: bottom nav fixed, header compact.
- Breakpoints: 920px (hide desktop nav), 760px (single column), 480px (compact spacing).
- `prefers-reduced-motion`: disable all animations.

---

## Files Changed

### Modified
- `app/globals.css` — full rewrite (premium design system)
- `app/layout.tsx` — metadata + viewport + Open Graph
- `app/page.tsx` — homepage (uses new design tokens)
- `app/events/page.tsx` — events listing + metadata
- `app/events/[slug]/page.tsx` — event detail + `generateMetadata`
- `app/events/[slug]/tickets/page.tsx` — ticket selection
- `app/events/[slug]/checkout.tsx` — checkout component (scoped styles)
- `app/login/page.tsx` — login form
- `app/register/page.tsx` — register form
- `app/dashboard/page.tsx` — dashboard cards
- `app/my-tickets/page.tsx` — ticket wallet + skeleton + empty state
- `app/payment/result/page.tsx` — payment status + QR
- `app/organizer/page.tsx` — organizer dashboard + edit event/ticket
- `app/organizer/apply/page.tsx` — apply form
- `app/organizer/scanner/page.tsx` — QR scanner
- `app/admin/page.tsx` — admin dashboard (full rewrite)
- `components/site-header.tsx` — auth-aware header + logout
- `middleware.ts` — CookieOptions type fix
- `next.config.ts` — images + headers + compression
- `eslint.config.mjs` — ignore patterns
- `README.md` — updated docs
- `.env.example` — new env vars documented
- `supabase/migrations/202612100012_safe_event_removal.sql` — note about migration 013
- `supabase/functions/etx-checkin/index.ts` — env validation
- `supabase/functions/etx-my-tickets/index.ts` — env validation

### Added
- `supabase/migrations/202612100013_premium_hardening.sql` — critical fixes
- `app/robots.ts` — robots.txt
- `app/sitemap.ts` — sitemap.xml
- `AUDIT-REPORT.md` — full audit report
- `CHANGELOG.md` — this file
- `DEPLOYMENT-GUIDE.md` — deployment guide

### Removed
- `legacy-reference/` (dead HTML files)
- 20+ old documentation MD files (consolidated to 3)
- `tsconfig.tsbuildinfo` (build artifact)
- `SHA256SUMS.txt` (stale)

---

## Migration Guide

### Untuk project yang sudah production:
1. **Backup database** terlebih dahulu.
2. Jalankan `supabase/migrations/202612100013_premium_hardening.sql` di SQL Editor.
3. Verifikasi: `select status, count(*) from etx_events group by status;` — harus ada row `archived`.
4. Jalankan `supabase/migrations/202612100014_event_purchase_destination.sql` (jika belum).
5. Jalankan `supabase/migrations/202612100015_url_hardening_and_indexes.sql`.
6. Verifikasi: `select conname from pg_constraint where conrelid='public.etx_events'::regclass and conname='etx_events_cover_image_url_check';` — harus mengembalikan 1 baris.
7. Deploy Edge Functions yang diperbarui (`etx-checkin`, `etx-my-tickets`).
8. Deploy Next.js app ke Vercel.
9. Set env var baru: `NEXT_PUBLIC_SITE_URL` (canonical URL untuk SEO).

### Untuk project baru:
1. Jalankan migration 001 → 015 berurutan.
2. Ikuti `DEPLOYMENT-GUIDE.md`.

---

## Audit Independen Kedua (Premium Final Updated)

Audit mendalam kedua terhadap seluruh source code dilakukan untuk memverifikasi perbaikan Premium Final sebelumnya dan menambah lapisan pertahanan. Hasil:

### Verifikasi (PASS)
- TypeScript `tsc --noEmit` → 0 error.
- ESLint `eslint .` → 0 error, 8 warning (`@next/next/no-img-element` — acceptable per audit sebelumnya).
- Next.js build `next build` → PASS, 16 routes, middleware 95.4 kB.
- SQLFluff parse `supabase/migrations/*.sql` (dialect postgres) → 0 violation di 15 migration.
- Tidak ada perubahan pada Edge Functions; typecheck Deno tidak dijalankan karena Deno CLI tidak tersedia di environment audit.

### Bug Baru yang Ditemukan dan Diperbaiki
- **SEC-004**: `app/admin/page.tsx` dan `app/organizer/page.tsx` merender `<img src={row.cover_image_url}>` dan `<img src={row.image_url}>` langsung dari database tanpa `safeImageUrl()`. Walaupun DB CHECK constraint migration 014 sudah melindungi `purchase_url`, kolom `cover_image_url`/`image_url`/`logo_url` sebelumnya tidak punya CHECK serupa. **Diperbaiki**: semua `<img src>` dari DB kini melalui `safeImageUrl()`. Tambahan: migration 015 menambah CHECK constraint di DB layer.
- **SEC-005**: `app/events/[slug]/page.tsx` merender `event.purchase_url` langsung sebagai `href`. DB CHECK migration 014 membatasi `^https?://`, tetapi render-side tidak re-validasi. **Diperbaiki**: gunakan `safeExternalUrl()` dan tambah `rel="noopener noreferrer"`.
- **SEC-006**: Link "Lihat event" di admin dashboard (`target="_blank"`) hanya punya `rel="noreferrer"`. **Diperbaiki**: tambah `noopener` → `rel="noopener noreferrer"` untuk kompatibilitas browser lama.
- **PERF-001**: Tidak ada index pada `etx_organizer_members(user_id)`, `etx_organizer_applications(user_id,status)`, `etx_payments(provider,provider_reference)`, `etx_order_items(order_id)`, `etx_issued_tickets(created_at desc)`. **Diperbaiki**: migration 015 menambahkan 5 index operasional.
- **DOC-001**: Kolom `etx_profiles.platform_role` tidak punya dokumentasi inline, rentan salah tafsir antara 'admin' (Super Admin) vs organizer (yang di-model via `etx_organizer_members`). **Diperbaiki**: migration 015 menambah `COMMENT ON COLUMN`.

### Tidak Ada Perubahan
- Edge Functions (`etx-create-order`, `etx-midtrans-webhook`, `etx-checkin`, `etx-guest-order-status`, `etx-my-tickets`) — tidak diubah.
- Migration 001 → 014 — tidak diubah (kecuali migration 002 dan 005 yang sudah diperbaiki di rilis Premium Final sebelumnya).
- Desain UI/UX, struktur folder, konfigurasi Vercel/GitHub Actions — tidak diubah.
- Tabel/kolom DB — tidak ada yang di-rename atau dihapus.

### Hal yang Belum Bisa Diverifikasi Tanpa Akses Eksternal
- Pengujian end-to-end alur pembayaran Midtrans (memerlukan kredensial Sandbox aktif dan project Supabase aktif).
- Pengujian webhook Midtrans (memerlukan project Supabase aktif + Midtrans dashboard).
- Pengujian deploy Edge Functions ke Supabase (memerlukan Supabase CLI auth + project ref).
- Typecheck Deno Edge Functions (Deno CLI tidak tersedia di environment audit).
- pg_cron aktif vs tidak di project target (bergantung konfigurasi Supabase).
- Email/WhatsApp delivery e-ticket (fitur ini memang belum diimplementasi per rilis sebelumnya).

---

## Known Limitations

- Payout/refund otomatis belum diimplementasi.
- Email/WhatsApp delivery e-ticket belum diimplementasi.
- QR BarcodeDetector API hanya Chrome/Edge (fallback manual input disediakan).
- `pg_cron` harus diaktifkan manual di beberapa project Supabase.
