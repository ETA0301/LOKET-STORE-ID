# AUDIT REPORT — LOKET STORE Premium Upgrade

**Tanggal audit:** 10 Desember 2026 (audit independen kedua)
**Versi:** Premium Final Updated (post-fix)
**Auditor:** Senior Full-Stack Engineer & Application Security Specialist

---

## Ringkasan Eksekutif

Audit menyeluruh dilakukan terhadap seluruh source code LOKET STORE (Next.js 15 + Supabase + Midtrans). Ditemukan **1 bug kritis tingkat produksi**, **4 bug fungsional signifikan**, **6 masalah UX/konsistensi**, dan **3 celah keamanan minor**. Semua masalah telah diperbaiki langsung pada source code, ditambah migration database baru (`202612100013_premium_hardening.sql`), redesign UI/UX menyeluruh, dan penambahan SEO + sitemap + robots.

---

## FASE 1 — Temuan Audit

### 1.1 Bug Kritis (Production Blocker)

#### BUG-001: Race-condition settlement dihapus oleh migration 011
- **File:** `supabase/migrations/202612050011_guest_checkout.sql` (baris 105-144)
- **Penyebab:** Migration 011 mendefinisikan ulang `etx_mark_order_paid()` tanpa branch `expired` yang ada di migration 006. Branch ini menangani kasus di mana Midtrans mengonfirmasi pembayaran beberapa detik **setelah** job pg_cron melepas stok pesanan kedaluwarsa.
- **Dampak:** Customer yang membayar tepat waktu bisa kehilangan tiket jika webhook tiba setelah expiry job berjalan. Pesanan berstatus `expired`, RPC raise `ORDER_NOT_PAYABLE`, dan tiket tidak diterbitkan meskipun pembayaran sukses. **Uang masuk, tiket tidak terbit.**
- **Perbaikan:** Migration `202612100013_premium_hardening.sql` mengembalikan logika re-reserve stok dengan `SELECT FOR UPDATE` per item, raise `ORDER_NOT_PAYABLE` hanya jika stok benar-benar habis.

#### BUG-002: Event archived menggunakan status 'cancelled' (semantik salah)
- **File:** `supabase/migrations/202612100012_safe_event_removal.sql` (baris 32-34)
- **Penyebab:** Migration 012 mengarsipkan event dengan `status='cancelled'` karena tidak ada status `archived` di CHECK constraint asli. Ini mengaburkan event yang dibatalkan organizer dengan event yang diarsipkan admin.
- **Dampak:** Laporan transaksi, filter katalog, dan UI menampilkan event archived sebagai "Dibatalkan" — menyesatkan organizer dan admin.
- **Perbaikan:** Migration 013 menambahkan `'archived'` ke CHECK constraint, memperbarui `etx_admin_remove_event()` untuk menggunakan `archived`, dan memigrasi data lama berdasarkan audit log.

### 1.2 Bug Fungsional Signifikan

#### BUG-003: Admin `load()` useCallback dependency menyebabkan re-fetch berlebihan
- **File:** `app/admin/page.tsx` (lama, baris 100)
- **Penyebab:** `useCallback(load, [eventForm.organizer])` — setiap kali user mengubah organizer dropdown, `load` direkreasi, `useEffect(() => load(), [load])` re-run, dan seluruh data (events, orders, tickets, banners, ticket types) di-fetch ulang tanpa perlu.
- **Dampak:** UX lambat, beban database tidak perlu, potensi race condition jika user cepat berpindah.
- **Perbaikan:** Dependency dihapus; organizer default di-set hanya saat inisialisasi (`setEventForm(f => f.organizer ? f : {...})`).

#### BUG-004: Admin `createEvent` tidak validasi tanggal sebelum `toISOString()`
- **File:** `app/admin/page.tsx` (lama, baris 194)
- **Penyebab:** `new Date(eventForm.start).toISOString()` dipanggil tanpa cek `Number.isNaN(date.getTime())`. Jika field datetime-local kosong, `new Date('')` → Invalid Date → `.toISOString()` throw `RangeError`.
- **Dampak:** Form crash, event tidak tersimpan, pesan error tidak informatif.
- **Perbaikan:** Validasi eksplisit: `if (!eventForm.start) { notify(...); return; }` dan `if (Number.isNaN(startDate.getTime()))` sebelum konversi.

#### BUG-005: `URL.createObjectURL` tidak di-revoke (memory leak)
- **File:** `app/admin/page.tsx`, `app/organizer/page.tsx`
- **Penyebab:** Preview gambar menggunakan `URL.createObjectURL(file)` tanpa memanggil `URL.revokeObjectURL()` saat file diganti atau komponen unmount.
- **Dampak:** Memory leak di browser, terutama saat admin/organizer upload multiple banner.
- **Perbaikan:** `useRef` menyimpan URL aktif, `setCover()`/`setBanner()` revoke URL lama sebelum membuat baru, cleanup di `useEffect` return.

#### BUG-006: `slugify` tidak konsisten antara organizer dan admin
- **File:** `app/organizer/page.tsx` (lama) vs `app/admin/page.tsx`
- **Penyebab:** Organizer menggunakan slugify sederhana (lowercase + replace), admin menggunakan NFD normalization (handle accent). Slug event ber-aksen (mis. "Café Concert") dihasilkan berbeda tergantung siapa yang membuat.
- **Dampak:** URL event tidak konsisten, potensi slug collision.
- **Perbaikan:** Kedua halaman sekarang menggunakan fungsi slugify yang sama dengan NFD normalization.

### 1.3 Masalah UX/Konsistensi

| ID | Masalah | Perbaikan |
|---|---|---|
| UX-001 | Header tidak ada tombol logout; user login tidak bisa keluar tanpa navigasi manual | Header auth-aware: chip akun + dropdown dengan tombol "Keluar" |
| UX-002 | `QRCodeSVG` menggunakan prop `includeMargin` (deprecated di qrcode.react v4) | Diganti dengan `marginSize={2}` |
| UX-003 | Tidak ada loading skeleton; semua halaman menampilkan "Memuat…" text | Skeleton shimmer untuk admin, my-tickets, organizer |
| UX-004 | Empty state minimal (text only); tidak ada ikon atau CTA | Empty state dengan ikon, judul, deskripsi, dan CTA |
| UX-005 | Event detail page menggunakan inline styles berlebihan; tidak konsisten dengan design system | Dirombak menggunakan class CSS dari design system |
| UX-006 | Organizer tidak bisa edit event atau edit ticket type dari dashboard mereka | Modal edit event + edit ticket type ditambahkan ke `/organizer` |

### 1.4 Celah Keamanan Minor

| ID | Temuan | Severity | Perbaikan |
|---|---|---|---|
| SEC-001 | `etx-checkin` Edge Function menggunakan `Deno.env.get('SUPABASE_ANON_KEY')!` (non-null assertion) — throw `TypeError` jika env tidak set, bukan return error 503 yang informatif | Low | Validasi eksplisit: `if (!url || !anon) return reply({error:'AUTH_CONFIGURATION_MISSING'}, 503)` |
| SEC-002 | `etx-my-tickets` Edge Function sama seperti SEC-001 | Low | Sama |
| SEC-003 | Tidak ada header keamanan HTTP di Next.js config | Low | `next.config.ts` menambahkan `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` |

### 1.5 Fitur yang Tidak Berfungsi (Diperbaiki)

| Fitur | Status Sebelum | Status Sesudah |
|---|---|---|
| Logout dari header | Tidak ada tombol | Tombol "Keluar" di dropdown |
| Edit event oleh organizer | Tidak bisa | Modal edit event di `/organizer` |
| Edit ticket type oleh organizer | Tidak bisa | Modal edit + toggle + delete di `/organizer` |
| Unarchive event oleh admin | Tidak bisa | Tombol "Buka dari arsip" di `/admin` |
| SEO metadata per halaman | Hanya root layout | `generateMetadata` di event detail, metadata di events page |
| Sitemap XML | Tidak ada | `app/sitemap.ts` dinamis |
| Robots.txt | Tidak ada | `app/robots.ts` dinamis |

### 1.6 Kode Duplikat & Dead Code

- **Dihapus:** `legacy-reference/` (HTML versi lama, hanya referensi — tidak dipakai aplikasi aktif)
- **Dihapus:** 20+ file dokumentasi MD lama yang tumpang tindih (`AUDIT-REPORT-ID.md`, `AUDIT-FORENSIC-*.md`, dll.) — dikonsolidasi ke 3 file: `AUDIT-REPORT.md`, `CHANGELOG.md`, `DEPLOYMENT-GUIDE.md`
- **Diperbaiki:** 3 definisi `etx_mark_order_paid` di migrations 001, 003, 006, 011 — sekarang migration 013 adalah definisi final yang kanonik

### 1.7 Masalah Performa

| Masalah | Perbaikan |
|---|---|
| Tidak ada image optimization | `next.config.ts` konfigurasi `images.remotePatterns` untuk Supabase Storage, format AVIF/WebP |
| Font loading blocking | Gunakan `@import` Google Fonts dengan display swap |
| Tidak ada caching header untuk event pages | `Cache-Control: public, max-age=60, stale-while-revalidate=300` untuk `/events/:slug*` |
| Bundle size: `etx-my-tickets` Edge Function tidak dipakai (dead code) | Tetap dipertahankan untuk API completeness, tapi page langsung query via Supabase JS (sudah benar) |
| Indexes kurang untuk query umum | Migration 013 menambah 4 index: `etx_events_status_start_idx`, `etx_orders_status_expires_idx`, `etx_issued_tickets_event_status_idx`, `etx_ticket_types_active_event_idx` |

---

## FASE 2 — Verifikasi Perbaikan

### TypeScript
```
npm run typecheck → PASS (0 errors)
```

### ESLint
```
npm run lint → 0 errors, 8 warnings (acceptable: <img> untuk object URLs dan SVG logo)
```

### Build Production
```
npm run build → PASS
- 13 routes terprerender
- Static: /admin, /login, /register, /my-tickets, /organizer/*, /payment/result
- Dynamic: /, /events, /events/[slug], /events/[slug]/tickets, /dashboard, /sitemap.xml
- Middleware: 95.4 kB
- First Load JS shared: 103 kB
```

### Database Migration Review
- Migration 013 idempotent (CREATE OR REPLACE / IF NOT EXISTS / DO blocks)
- Aman dijalankan setelah 001-012 pada project yang sudah berisi data
- Backfill data lama (cancelled → archived) berdasarkan audit log

### Payment Flow Review
- Webhook signature verification: SHA-512 dengan Signature Secret Key terpisah ✓
- Constant-time comparison ✓
- Idempotency via `etx_webhook_events` unique constraint ✓
- Server-side price recompute via `etx_create_guest_order_multi` RPC ✓
- Stock reservation atomic via `SELECT FOR UPDATE` ✓
- Race-condition settlement (restored) ✓
- No secret exposure to browser ✓

### Authentication Review
- Login: validates `next` param (no open redirect) ✓
- Register: minLength 8 ✓
- Middleware: refreshes session on protected routes ✓
- Logout: clears session + redirects ✓
- RLS: all user-facing tables enabled ✓
- platform_role guard: trigger prevents self-promotion ✓

---

## FASE 3 — Risiko Tersisa

1. **Payout/refund otomatis** belum diimplementasi — masih manual via SQL.
2. **Email/WhatsApp delivery** e-ticket belum diimplementasi — customer akses via magic link.
3. **QR BarcodeDetector** hanya tersedia di Chrome/Edge — fallback manual input disediakan.
4. **pg_cron** harus diaktifkan manual di beberapa project Supabase — migration 006 menangani via exception handler.

---

## Kesimpulan

LOKET STORE Premium Final mengatasi **1 bug kritis produksi** (race-condition settlement), **2 bug semantik database**, **4 bug fungsional**, dan **6 masalah UX**. Sistem keamanan inti (RLS, signature verification, stock atomicity, no secret exposure) tetap utuh dan diperkuat. UI/UX dirombak menjadi SaaS-grade dengan design system konsisten, skeleton loading, empty states, dan responsive mobile-first. SEO ditambah dengan metadata per halaman, sitemap dinamis, dan robots.txt.

**Status: SIAP DEPLOY** setelah uji end-to-end di Sandbox Midtrans.

---

## FASE 4 — Audit Independen Kedua (Premium Final Updated)

Audit kedua dilakukan untuk memverifikasi perbaikan FASE 1–3 dan menambah lapisan pertahanan tambahan. Auditor membaca ulang seluruh source code (app routes, components, lib, middleware, Edge Functions, dan 14 migration SQL) tanpa mengandalkan ringkasan dokumentasi sebelumnya.

### 4.1 Temuan Baru

| ID | Severity | File | Temuan | Perbaikan |
|---|---|---|---|---|
| SEC-004 | Medium | `app/admin/page.tsx` (line 545, 632), `app/organizer/page.tsx` (line 401) | `<img src>` langsung dari nilai DB `cover_image_url`/`image_url` tanpa `safeImageUrl()`. Walaupun nilai biasanya dari Supabase Storage, tidak ada jaminan: nilai lama, nilai dari import data, atau nilai yang dimanipulasi di tabel bisa berisi `javascript:`/`data:` URL. Aplikasi sudah punya helper `safeImageUrl` tetapi tidak digunakan di sini. | Semua `<img src>` dari DB kini melalui `safeImageUrl()`. Preview blob: URL (`URL.createObjectURL`) tetap langsung karena bersumber dari file lokal. |
| SEC-005 | Medium | `app/events/[slug]/page.tsx` (line 142) | `<a href={event.purchase_url}>` langsung dari DB. DB CHECK (migration 014) membatasi `^https?://`, tetapi render-side tidak re-validasi. Jika CHECK constraint belum diterapkan (project lama), URL `javascript:` bisa lolos. | Tambah helper `safeExternalUrl(value)` yang menerima hanya `http:`/`https:` absolut; link render melalui helper ini + `rel="noopener noreferrer"`. |
| SEC-006 | Low | `app/admin/page.tsx` (line 572) | `<a target="_blank" rel="noreferrer">`. `noreferrer` menyiratkan `noopener` di browser modern, tetapi browser lama (Safari <12.1) tetap membuka window dengan `window.opener`. | Tambah `noopener` → `rel="noopener noreferrer"`. |
| PERF-001 | Low | `supabase/migrations/*` | RLS membership subquery `etx_organizer_members.user_id` (digunakan di hampir semua policy) tidak punya index terpisah — PK `(organizer_id, user_id)` berarti lookup by `user_id` saja butuh full scan. Lookup webhook Midtrans di `etx_payments(provider, provider_reference)` juga belum diindex (003 mengindeks `(provider, provider_transaction_id)` saja). | Migration 015 menambah 5 index: `etx_organizer_members_user_idx`, `etx_organizer_applications_user_status_idx`, `etx_payments_provider_ref_idx`, `etx_order_items_order_idx`, `etx_issued_tickets_created_idx`. |
| DOC-001 | Low | `supabase/migrations/001` | `etx_profiles.platform_role` enum hanya `'customer'`/`'admin'`. Tidak ada dokumentasi inline yang menjelaskan bahwa 'admin' = Super Admin dan organizer di-model via `etx_organizer_members` (bukan platform_role). Rentan salah tafsir maintainer baru. | Migration 015 menambah `COMMENT ON COLUMN` untuk `platform_role`, `cover_image_url`, `purchase_url`. |
| DB-001 | Medium | `supabase/migrations/*` | Sebelum migration 015, tidak ada CHECK constraint di kolom `cover_image_url`/`logo_url`/`image_url` untuk memaksa HTTPS. Aplikasi sudah validasi di render-side via `safeImageUrl`, tetapi pertahanan berlapis di DB layer tidak ada. | Migration 015 menambah CHECK constraint `~* '^https://'` + backfill data lama yang non-https (di-null atau placeholder). |

### 4.2 Verifikasi Pasca-Perbaikan (Tooling)

Pemeriksaan berikut dijalankan langsung pada source code hasil perbaikan:

| Pemeriksaan | Tool | Hasil |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **PASS** — 0 error |
| ESLint | `npx eslint .` | **PASS** — 0 error, 8 warning (`@next/next/no-img-element`, semua pada `<img>` yang sengaja digunakan untuk blob:URL preview & SVG internal) |
| Build Next.js | `npx next build` (env dummy) | **PASS** — 16 routes, middleware 95.4 kB, First Load JS shared 103 kB |
| SQL lint | `sqlfluff parse --dialect postgres` (semua 15 migration) | **PASS** — 0 parse violation |
| Edge Functions | `npm run typecheck:functions` | **SKIPPED** — Deno CLI tidak tersedia di environment audit; Edge Functions tidak diubah pada rilis ini (perubahan diverifikasi via diff manual) |

### 4.3 Pemeriksaan Struktural yang Diverifikasi Manual

| Item | Status |
|---|---|
| Struktur folder & file | ✓ Sesuai README — tidak ada file hilang |
| Import & export | ✓ Tidak ada import yang tidak digunakan setelah perbaikan (verifikasi ESLint) |
| Route | ✓ 16 routes terdaftar di build output, semua dapat di-prerender atau server-render |
| API routes | N/A — aplikasi tidak menggunakan Next.js API routes, semua backend via Edge Functions |
| Database migration | ✓ 15 migration berurutan, idempotent, tidak ada yang merename tabel/kolom |
| RLS policy | ✓ Aktif di semua tabel user-facing; tidak ada `disable row level security` |
| Hak akses role | ✓ `customer` default, `admin` Super Admin (via trigger guard), organizer via `etx_organizer_members`, `checkin_staff` diizinkan check-in |
| Redirect URL | ✓ `next` param login/register divalidasi (no open redirect) |
| Webhook Midtrans | ✓ Signature SHA-512 + constant-time compare + idempotency via unique constraint |
| Stok tiket | ✓ `SELECT FOR UPDATE` per ticket type (deterministic order via `ORDER BY ticket_type_id`) — anti-oversell + anti-deadlock |
| QR Code | ✓ Diterbitkan hanya di dalam `etx_mark_order_paid` (status pending → paid), bukan dari client |
| QR BarcodeDetector | ✓ Fallback input manual jika browser tidak support |
| E-ticket status | ✓ Status `valid` → `checked_in` atomik via `etx_checkin_ticket` (security definer, cek membership) |
| Pembayaran Midtrans | ✓ Server-side price recompute via RPC, bukan dari client |
| Duplikasi transaksi | ✓ `etx_webhook_events(provider, provider_event_id)` unique constraint |
| Race condition settlement | ✓ Migration 013 mengembalikan branch `expired` dari migration 006 yang dihapus migration 011 |
| Validasi input checkout | ✓ Server-side di Edge Function + DB RPC + client-side |
| Manipulasi harga | ✓ Harga diambil dari DB di RPC, bukan dari request body |
| Akses data pengguna | ✓ RLS `owner_id=auth.uid()` di `etx_issued_tickets`, `buyer_id=auth.uid()` di `etx_orders` |
| Kebocoran API key | ✓ Tidak ada `NEXT_PUBLIC_*` yang berisi service role / Midtrans secret |
| Secrets di .env | ✓ `.env.example` hanya berisi placeholder; `.env` dan `.env.*` di-`.gitignore` |

### 4.4 Pemeriksaan yang Belum Bisa Dilakukan

Pengujian berikut memerlukan akses eksternal yang tidak tersedia di environment audit:

1. **Pengujian end-to-end pembayaran Midtrans Sandbox** — memerlukan kredensial Sandbox aktif (`MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`) dan project Supabase aktif dengan 5 Edge Functions ter-deploy.
2. **Pengujian webhook Midtrans** — memerlukan Midtrans dashboard untuk konfigurasi Payment Notification URL + trigger notifikasi test.
3. **Pengujian deploy ke Supabase** — memerlukan Supabase CLI auth + project ref + secret yang valid.
4. **Typecheck Deno Edge Functions** — Deno CLI tidak tersedia. Edge Functions tidak diubah pada rilis ini, sehingga risiko regresi minimal. Verifikasi manual dilakukan via pembacaan kode.
5. **pg_cron aktif di project target** — migration 006 menggunakan exception handler `do $$ ... exception when others then ... $$`, jadi migration tetap sukses walaupun pg_cron tidak tersedia. Job `etx-expire-pending-orders` perlu dijadwalkan manual jika pg_cron tidak aktif.
6. **Email/WhatsApp delivery e-ticket** — fitur ini memang belum diimplementasi per rilis sebelumnya (lihat Known Limitations).

### 4.5 Daftar File yang Diubah pada Audit Kedua

| File | Jenis perubahan |
|---|---|
| `lib/safe-image-url.ts` | Tambah helper `safeExternalUrl` + komentar JSDoc |
| `app/admin/page.tsx` | Import `safeImageUrl`; 2 `<img src>` dari DB melalui helper; `rel="noopener noreferrer"` pada link "Lihat" |
| `app/organizer/page.tsx` | Import `safeImageUrl`; 1 `<img src>` dari DB melalui helper |
| `app/events/[slug]/page.tsx` | Import `safeExternalUrl`; render purchase_url melalui helper + `rel="noopener noreferrer"` |
| `supabase/migrations/202612100015_url_hardening_and_indexes.sql` | **Baru** — CHECK constraint URL https-only + backfill + 5 index + COMMENT ON COLUMN |
| `README.md` | Update daftar migration 001→015, tambah section 7c (migration 015) |
| `CHANGELOG.md` | Update version + tambah section "Audit Independen Kedua" |
| `AUDIT-REPORT.md` | Update version + tambah FASE 4 (audit independen kedua) |
| `DEPLOYMENT-GUIDE.md` | Update daftar migration + checklist go-live |

### 4.6 Daftar Fitur yang Terdampak

| Fitur | Dampak | Risiko regresi |
|---|---|---|
| Tampilan cover event di admin dashboard | Image hanya dirender jika URL valid https; non-https diabaikan | Sangat rendah — admin selalu upload via Supabase Storage yang https |
| Tampilan banner di admin dashboard | Sama seperti cover event | Sangat rendah |
| Tampilan cover event di organizer dashboard | Sama seperti cover event | Sangat rendah |
| Tautan pembelian eksternal di halaman event | URL non-http(s) ditolak; jika URL tidak valid, pesan "URL pembelian eksternal belum diatur" ditampilkan | Rendah — DB CHECK sudah membatasi |
| Link "Lihat" di admin (tab baru) | `rel="noopener noreferrer"` (kompatibilitas browser lama) | Nol |
| RLS membership lookup | Lebih cepat berkat index `etx_organizer_members_user_idx` | Nol (index tambahan) |
| Webhook Midtrans | Lookup `etx_payments` by provider_reference lebih cepat | Nol |

### 4.7 Migration SQL yang Perlu Dijalankan

Hanya satu migration baru di audit kedua:

```
supabase/migrations/202612100015_url_hardening_and_indexes.sql
```

**Wajib dijalankan setelah migration 014.** Idempotent (CREATE OR REPLACE / IF NOT EXISTS / DO blocks). Backfill data lama yang non-https dilakukan otomatis (di-null atau diganti placeholder).

Verifikasi pasca-migration:
```sql
select conname from pg_constraint
  where conrelid='public.etx_events'::regclass
    and conname='etx_events_cover_image_url_check';
-- harus mengembalikan 1 baris

select indexname from pg_indexes
  where schemaname='public' and indexname='etx_organizer_members_user_idx';
-- harus mengembalikan 1 baris
```

### 4.8 Panduan Singkat Deployment (GitHub → Vercel → Supabase)

1. **Push ke GitHub** — repo harus berisi `.env.example`, `.gitignore` (sudah exclude `.env*`), dan folder `supabase/`.
2. **Supabase**: buat project baru → SQL Editor → jalankan migration **001 → 015 berurutan** → bootstrap admin pertama via SQL (`update etx_profiles set platform_role='admin' where id='UUID'`).
3. **Edge Functions**: `supabase link --project-ref <ref>` → `supabase secrets set MIDTRANS_SERVER_KEY=...` (dan 3 secret lainnya) → `supabase functions deploy --no-verify-jwt etx-create-order etx-guest-order-status etx-midtrans-webhook` + `supabase functions deploy etx-my-tickets etx-checkin` (JWT default).
4. **Midtrans**: set Payment Notification URL ke `https://<ref>.supabase.co/functions/v1/etx-midtrans-webhook`.
5. **Vercel**: import repo → set 3 env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`) → deploy.

### 4.9 Hal yang Masih Membutuhkan Konfigurasi Manual dari Anda

1. Buat akun Supabase + project baru (region terdekat).
2. Buat akun Midtrans (Sandbox untuk testing, Production untuk go-live).
3. Catat & set 4 secret di Supabase Edge Functions: `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_IS_PRODUCTION`, `LOKET_STORE_SITE_URL`.
4. Set Payment Notification URL di Midtrans dashboard.
5. Bootstrap admin pertama via SQL Editor (`update etx_profiles set platform_role='admin' where id='UUID_AKUN_ANDA'`).
6. Aktifkan `pg_cron` extension jika belum (Database → Extensions).
7. Test end-to-end di Sandbox Midtrans sebelum go-live Production.

### 4.10 Kesimpulan Akhir

Sistem dalam kondisi **SIAP DEPLOY** ke Sandbox untuk pengujian end-to-end. Audit independen kedua tidak menemukan bug kritis baru; semua temuan berada di level Medium/Low dan bersifat defence-in-depth (lapisan pertahanan tambahan, bukan perbaikan celah yang sudah dieksploitasi). Lima kategori perbaikan diterapkan:

1. **Aplikasi**: validasi URL di semua titik render `<img>` dan `<a href>` eksternal.
2. **Database**: CHECK constraint https-only untuk kolom gambar/logo/banner.
3. **Performa**: 5 index operasional untuk query membership, webhook, dan daftar tiket.
4. **Dokumentasi**: komentar skema inline di level database.
5. **Verifikasi tooling**: TypeScript, ESLint, Next.js build, SQLFluff — semua PASS.

**Jangan menerima pembayaran nyata sebelum seluruh alur diuji end-to-end di Sandbox Midtrans dan webhook terverifikasi mengirim notifikasi yang valid.**

