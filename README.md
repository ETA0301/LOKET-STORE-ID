# LOKET STORE — Platform Tiket Event Premium

Marketplace tiket multi-organizer dengan katalog event, checkout Midtrans Snap, e-ticket QR, scanner check-in, dashboard organizer, dan panel Super Admin.

**Stack:** Next.js 15 (App Router) · React 19 · TypeScript · Supabase (Auth, Postgres + RLS, Edge Functions/Deno) · Midtrans Snap.

## Struktur

| Path | Fungsi |
|---|---|
| `app/` | Halaman: `/`, `/events`, `/events/[slug]`, `/events/[slug]/tickets`, `/login`, `/register`, `/dashboard`, `/my-tickets`, `/payment/result`, `/organizer`, `/organizer/apply`, `/organizer/scanner`, `/admin` |
| `app/robots.ts` | Robots.txt dinamis |
| `app/sitemap.ts` | Sitemap XML dinamis (static + published events) |
| `components/` | `site-header.tsx` (header + bottom nav, auth-aware, logout) |
| `lib/` | Klien Supabase (browser/server) + helper error & gambar aman |
| `middleware.ts` | Menyegarkan sesi Supabase untuk halaman yang butuh login |
| `supabase/migrations/` | Skema database — **001 → 016 berurutan** |
| `supabase/functions/` | Edge Functions: `etx-create-order`, `etx-guest-order-status`, `etx-midtrans-webhook`, `etx-checkin`, `etx-my-tickets` |

## 1. Menjalankan secara lokal

Butuh Node.js 20+.

```bash
npm install
cp .env.example .env.local     # isi URL & publishable/anon key Supabase
npm run dev                    # http://localhost:3000
```

Pemeriksaan kualitas:
```bash
npm run typecheck              # TypeScript (Next.js)
npm run typecheck:functions    # Supabase Edge Functions (perlu Deno)
npm run lint                   # ESLint
npm run build                  # Build production
```

> Tanpa `.env.local`, halaman statis tetap tampil, tetapi katalog/login/checkout menampilkan pesan "belum terhubung".

## 2. Database Supabase (project KOSONG)

SQL Editor → jalankan satu per satu, berurutan:
```
202611250001 → 002 → 003 → 004 → 005 → 006 →
202611300007 → 202611300008 → 202612010009 →
202612020010 → 202612050011 → 202612100012 →
202612100013 → 202612100014 → 202612100015 → 202612110016
```

> **Migration 016 wajib** agar tombol "Hapus kategori tiket" (admin & organizer) dan "Edit event" organizer berfungsi. Migration ini mendefinisikan dua RPC (`etx_remove_ticket_type`, `etx_organizer_update_event_content`) yang dirujuk frontend tetapi belum ada di 001–015.

Untuk database yang sudah berisi data: **backup dulu**, lalu hanya jalankan migration yang belum pernah diterapkan.

**Admin pertama:** daftar lewat `/register`, salin UUID di *Authentication → Users*, lalu di SQL Editor:
```sql
update public.etx_profiles set platform_role = 'admin' where id = 'UUID_AKUN_ANDA';
```

## 3. Edge Functions & Midtrans (Sandbox dulu)

Secrets (Supabase → Edge Functions → Secrets):
- `MIDTRANS_SERVER_KEY`
- `MIDTRANS_SIGNATURE_SECRET_KEY` (terpisah dari Server Key sejak 28 Oktober 2026)
- `MIDTRANS_IS_PRODUCTION=false` (sandbox)
- `LOKET_STORE_SITE_URL` atau `ETATIX_SITE_URL`

(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` disediakan otomatis oleh Supabase.)

```bash
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy etx-create-order --no-verify-jwt
supabase functions deploy etx-guest-order-status --no-verify-jwt
supabase functions deploy etx-my-tickets
supabase functions deploy etx-checkin
supabase functions deploy etx-midtrans-webhook --no-verify-jwt
```

Set *Payment Notification URL* di Midtrans ke:
```
https://<project-ref>.supabase.co/functions/v1/etx-midtrans-webhook
```

## 4. Guest checkout

Pembeli tidak perlu login; login tetap diwajibkan untuk admin, organizer, dan staf. Tautan hasil pembayaran menjadi kredensial pelanggan untuk membuka QR.

## 5. Alur penggunaan

1. Pengguna `/register` → `/organizer/apply` → admin menyetujui di `/admin`.
2. Organizer: `/organizer` → buat event (draft) → **+ Kategori tiket** → **Ajukan review**.
3. Admin: `/admin` → **Setujui & tayangkan** → event muncul di `/events`.
4. Pembeli: jelajahi event tanpa login → buka detail → pilih tiket → isi data pemesan → bayar via Midtrans → webhook menerbitkan tiket → akses QR melalui tautan status pesanan.
5. Staf: `/organizer/scanner` (HTTPS + izin kamera) memindai QR atau input kode manual.

## 6. Keamanan

- Jangan memasukkan service role key / secret Midtrans ke browser, Git, atau variabel `NEXT_PUBLIC_*`.
- ZIP ini tidak berisi secret.
- Header keamanan: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`.
- Webhook Midtrans diverifikasi via SHA-512 signature dengan Signature Secret Key terpisah.
- Stock reservation atomik via `SELECT ... FOR UPDATE` dalam transaction.
- RLS aktif pada semua tabel user-facing; tidak ada disable RLS untuk workaround.

## 7. Migration 013 — Premium Hardening

Migration terbaru (`202612100013_premium_hardening.sql`) memperbaiki tiga hal:

1. **Race-condition settlement**: Migration 011 inadverten menghapus logika "re-reserve expired stock" dari migration 006. Tanpa ini, customer yang membayar tepat waktu bisa kehilangan tiket jika webhook tiba beberapa detik setelah job expired. Migration 013 mengembalikan logika tersebut.
2. **Status 'archived' eksplisit**: Migration 012 menggunakan 'cancelled' untuk event yang diarsipkan, yang mengaburkan event dibatalkan organizer vs event diarsipkan admin. Migration 013 menambahkan status 'archived' ke CHECK constraint dan memperbarui `etx_admin_remove_event` untuk menggunakannya.
3. **Index tambahan** untuk query storefront dan admin yang lebih cepat.

## 7b. Migration 014 — Per-event purchase destination

Migration `202612100014_event_purchase_destination.sql` menambahkan pengaturan tujuan tombol pembelian per event: checkout internal LOKET STORE atau redirect ke URL eksternal. Hanya Super Admin yang dapat mengubah pengaturan ini (trigger `etx_guard_event_purchase_settings`).

## 7c. Migration 015 — URL hardening & operational indexes

Migration `202612100015_url_hardening_and_indexes.sql` adalah lapisan pertahanan berikutnya:

1. **CHECK constraint URL**: kolom `etx_events.cover_image_url`, `etx_organizers.logo_url`, dan `etx_site_banners.image_url` kini harus berupa `https://` absolut. Mencegah `javascript:` / `data:` URL dirender sebagai `src` atau `href` meski aplikasi sudah memvalidasi via `safeImageUrl` / `safeExternalUrl`.
2. **Backfill data lama**: baris dengan URL non-https di-null atau diganti placeholder agar tidak dirender.
3. **Index operasional**: `etx_organizer_members(user_id)`, `etx_organizer_applications(user_id,status)`, `etx_payments(provider,provider_reference)`, `etx_order_items(order_id)`, `etx_issued_tickets(created_at desc)`.
4. **Komentar skema** untuk `platform_role`, `cover_image_url`, dan `purchase_url` agar maintainer berikutnya tidak salah menafsirkan.

## 8. Batasan yang diketahui

- Payout/refund otomatis, laporan penjualan lanjutan, dan pengiriman tiket via email/WhatsApp masih perlu pengembangan lanjutan.
- **Jangan menerima pembayaran nyata sebelum seluruh alur diuji end-to-end di Sandbox Midtrans.**

Lihat `AUDIT-REPORT.md`, `CHANGELOG.md`, dan `DEPLOYMENT-GUIDE.md` untuk detail lengkap.


## Pengaturan tujuan tombol pembelian per event

Jalankan migration `supabase/migrations/202612100014_event_purchase_destination.sql` pada Supabase setelah migration sebelumnya. Setelah berhasil, buka Dashboard Super Admin → Event → Edit event. Pilih Checkout internal LOKET STORE atau Redirect URL eksternal, isi URL `https://...` jika eksternal, atur teks tombol, lalu simpan. Event lama otomatis tetap menggunakan checkout internal.

## Defence-in-depth URL hardening

Jalankan migration `supabase/migrations/202612100015_url_hardening_and_indexes.sql` setelah migration 014. Migration ini:
- Menambah CHECK constraint yang mewajibkan `cover_image_url`, `logo_url`, dan `image_url` (banner) berupa URL `https://` absolut.
- Melakukan backfill data lama yang non-https (di-null atau diganti placeholder) agar tidak dirender.
- Menambah index operasional untuk query membership, aplikasi organizer, lookup webhook Midtrans, dan daftar tiket pembeli.
- Menambah komentar skema agar dokumentasi tetap terjaga di level database.

