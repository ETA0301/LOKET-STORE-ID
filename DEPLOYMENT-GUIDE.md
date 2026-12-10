# DEPLOYMENT GUIDE — LOKET STORE Premium Final

Panduan lengkap deployment dari nol ke produksi: Supabase + Edge Functions + Midtrans + Vercel.

---

## Prasyarat

- Node.js 20+
- Akun Supabase (free tier OK untuk staging)
- Akun Midtrans (Sandbox untuk testing, Production untuk go-live)
- Akun Vercel (untuk hosting Next.js)
- Git repository (GitHub/GitLab/Bitbucket)

---

## FASE 1 — Setup Supabase

### 1.1 Buat project baru
1. Login ke [supabase.com](https://supabase.com) → **New Project**.
2. Isi nama, password database, region (pilih terdekat dengan target audience).
3. Tunggu provisioning selesai (~2 menit).

### 1.2 Catat credentials
Di **Project Settings → API**:
- `Project URL` → ini adalah `NEXT_PUBLIC_SUPABASE_URL`
- `Project API keys → anon public` → ini adalah `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `service_role` → **JANGAN** taruh di frontend; hanya untuk Edge Functions (auto-provided).

### 1.3 Jalankan database migrations
Buka **SQL Editor** → **New query**. Jalankan satu per satu, berurutan:

```
supabase/migrations/202611250001_etatix_core.sql
supabase/migrations/202611250002_organizer_admin.sql
supabase/migrations/202611250003_payments_payout_admin.sql
supabase/migrations/202611250004_checkout_buyer_details.sql
supabase/migrations/202611250005_admin_decision_validation.sql
supabase/migrations/202611250006_event_workflow_and_fixes.sql
supabase/migrations/202611300007_super_admin_cms.sql
supabase/migrations/202611300008_multi_category_checkout.sql
supabase/migrations/202612010009_event_cover_upload.sql
supabase/migrations/202612020010_admin_platform_organizer.sql
supabase/migrations/202612050011_guest_checkout.sql
supabase/migrations/202612100012_safe_event_removal.sql
supabase/migrations/202612100013_premium_hardening.sql
supabase/migrations/202612100014_event_purchase_destination.sql
supabase/migrations/202612100015_url_hardening_and_indexes.sql
```

**Penting:** Jalankan **semua** migration, termasuk 013, 014, dan 015.

- Migration **013** memperbaiki bug kritis (race-condition settlement) dan menambahkan status `archived` eksplisit.
- Migration **014** menambah pengaturan tujuan tombol pembelian per event (checkout internal vs URL eksternal).
- Migration **015** menambah CHECK constraint URL https-only untuk kolom gambar/logo/banner, backfill data lama, 5 index operasional, dan komentar skema inline.

> **Tip:** Anda bisa copy-paste seluruh isi file `.sql` ke SQL Editor. Setiap migration idempotent (aman dijalankan ulang).

### 1.4 Aktifkan pg_cron (jika belum)
Migration 006 mencoba mengaktifkan `pg_cron` otomatis. Jika gagal:
1. **Database → Extensions** → cari `pg_cron` → **Enable**.
2. Atau jalankan manual di SQL Editor:
```sql
select cron.schedule('etx-expire-pending-orders', '* * * * *', 'select public.etx_expire_pending_orders()');
```

### 1.5 Bootstrap admin pertama
1. Buka aplikasi (setelah deploy Vercel) → `/register` → buat akun.
2. Kembali ke Supabase → **Authentication → Users** → salin UUID user Anda.
3. SQL Editor:
```sql
update public.etx_profiles set platform_role = 'admin' where id = 'UUID_AKUN_ANDA';
```

---

## FASE 2 — Setup Midtrans

### 2.1 Buat akun Midtrans
1. Daftar di [midtrans.com](https://midtrans.com).
2. Pilih **Sandbox** untuk testing atau **Production** untuk go-live.

### 2.2 Catat credentials
Di **Settings → Access Keys**:
- `Server Key` → `MIDTRANS_SERVER_KEY`
- `Client Key` → tidak dipakai di backend (opsional untuk frontend Snap.js)
- **Signature Secret Key** (terpisah dari Server Key sejak 28 Oktober 2026) → `MIDTRANS_SIGNATURE_SECRET_KEY`

### 2.3 Konfigurasi Payment Notification URL
Di **Settings → Payment Notification URL**:
```
https://YOUR_PROJECT_REF.supabase.co/functions/v1/etx-midtrans-webhook
```

Ganti `YOUR_PROJECT_REF` dengan project ref Supabase Anda (lihat Project Settings).

### 2.4 (Opsional) Konfigurasi Snap.js redirect
Jika ingin custom finish URL selain yang dikirim per-transaksi, set di **Settings → Snap Preferences**.

---

## FASE 3 — Deploy Edge Functions

### 3.1 Install Supabase CLI
```bash
npm install -g supabase
# atau
brew install supabase/tap/supabase  # macOS
```

### 3.2 Link project
```bash
cd your-repo
supabase link --project-ref YOUR_PROJECT_REF
```

### 3.3 Set secrets
```bash
supabase secrets set MIDTRANS_SERVER_KEY=Mid-server-xxxxx
supabase secrets set MIDTRANS_SIGNATURE_SECRET_KEY=your-signature-secret
supabase secrets set MIDTRANS_IS_PRODUCTION=false  # true untuk production
supabase secrets set LOKET_STORE_SITE_URL=https://your-domain.com
```

> `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` disediakan otomatis oleh Supabase untuk Edge Functions.

### 3.4 Deploy functions
```bash
supabase functions deploy etx-create-order --no-verify-jwt
supabase functions deploy etx-guest-order-status --no-verify-jwt
supabase functions deploy etx-my-tickets
supabase functions deploy etx-checkin
supabase functions deploy etx-midtrans-webhook --no-verify-jwt
```

**Catatan `--no-verify-jwt`:**
- `etx-create-order`, `etx-guest-order-status`: Public endpoint, validasi via input data + service role.
- `etx-midtrans-webhook`: Midtrans tidak attach Supabase JWT, validasi via signature.
- `etx-my-tickets`, `etx-checkin`: Memerlukan JWT (default `verify_jwt = true`).

### 3.5 Verifikasi
Test ping ke `etx-guest-order-status`:
```bash
curl -X POST https://YOUR_PROJECT_REF.supabase.co/functions/v1/etx-guest-order-status \
  -H "Content-Type: application/json" \
  -d '{"order_number":"ETX-TEST","access_token":"invalid"}'
# Expected: {"error":"ORDER_ACCESS_DENIED"} atau {"error":"INVALID_ORDER_ACCESS"}
```

---

## FASE 4 — Deploy Next.js ke Vercel

### 4.1 Push ke Git
```bash
git init
git add .
git commit -m "LOKET STORE Premium Final"
git remote add origin https://github.com/your-username/loket-store.git
git push -u origin main
```

**Pastikan `.gitignore` mengecualikan:**
- `node_modules/`
- `.next/`
- `.env*` (kecuali `.env.example`)

### 4.2 Import ke Vercel
1. [vercel.com](https://vercel.com) → **Add New → Project** → import repo.
2. **Settings:**
   - Framework Preset: **Next.js**
   - Build Command: `npm run build` (default)
   - Output Directory: `.next` (default)
   - Install Command: `npm install` (default)

### 4.3 Set Environment Variables
Di **Vercel → Project → Settings → Environment Variables**:

| Key | Value | Environment |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | Production + Preview |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `YOUR_ANON_KEY` | Production + Preview |
| `NEXT_PUBLIC_SITE_URL` | `https://your-domain.com` | Production |

**Jangan set** `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, atau `SUPABASE_SERVICE_ROLE_KEY` di Vercel — mereka hanya di Supabase Edge Functions secrets.

### 4.4 Deploy
Klik **Deploy**. Tunggu build selesai (~2-3 menit).

### 4.5 (Opsional) Custom domain
**Vercel → Project → Settings → Domains** → add your domain → follow DNS instructions.

Update `NEXT_PUBLIC_SITE_URL` dan `LOKET_STORE_SITE_URL` ke domain final.

---

## FASE 5 — Testing End-to-End (Sandbox)

### 5.1 Test registration & login
1. Buka `/register` → buat akun test.
2. Cek email untuk verifikasi (jika email confirm diaktifkan di Supabase Auth settings).
3. Login di `/login`.

### 5.2 Test organizer flow
1. Login → `/organizer/apply` → submit pengajuan.
2. Login sebagai admin → `/admin` → tab **Review** → approve pengajuan.
3. Login sebagai organizer → `/organizer` → buat event draft → tambah kategori tiket → ajukan review.
4. Admin → `/admin` → tab **Review** → approve event.
5. Verifikasi event muncul di `/events`.

### 5.3 Test checkout flow (Sandbox Midtrans)
1. Buka `/events` → pilih event → pilih tiket → isi data pemesan.
2. Klik **Bayar semua tiket** → diarahkan ke Midtrans Snap Sandbox.
3. Gunakan test payment methods:
   - **Credit Card:** `4811 1111 1111 1111`, exp任意 future, CVV `123`.
   - **GoPay:** balance `10.000.000`.
   - **BCA VA:** `12345678910`.
4. Setelah pembayaran sukses → diarahkan kembali ke `/payment/result?order=...&access=...`.
5. Verifikasi: status berubah ke `paid`, e-ticket QR muncul.

### 5.4 Test webhook
1. Setelah checkout (sebelum bayar), cek `etx_webhook_events` di Supabase Table Editor.
2. Setelah Midtrans notification → row baru muncul dengan `processed_at`.
3. Verifikasi: `etx_orders.status = 'paid'`, `etx_issued_tickets` berisi tiket, `etx_ticket_types.quantity_sold` bertambah.

### 5.5 Test check-in
1. Login sebagai organizer/owner → `/organizer/scanner`.
2. Aktifkan kamera → scan QR dari e-ticket, atau input manual kode tiket.
3. Verifikasi: status tiket berubah ke `checked_in`.

### 5.6 Test admin features
1. `/admin` → tab **Event** → buat event baru + kategori tiket.
2. Test edit event (modal), edit ticket type (modal), toggle active, delete.
3. Test archive event yang punya transaksi → verify status `archived`.
4. Test unarchive → verify kembali ke `draft`.

### 5.7 Test payment failure paths
1. Midtrans Sandbox → gunakan card `4911 1111 1111 1113` (deny).
2. Verifikasi: order status `failed`, stock reservation dilepas.
3. Biarkan order pending > 15 menit → verify status `expired` via pg_cron.

---

## FASE 6 — Go-Live Production

### 6.1 Midtrans Production
1. Daftar Midtrans Production → submit dokumen KYC.
2. Set credentials baru:
```bash
supabase secrets set MIDTRANS_SERVER_KEY=Mid-production-xxxxx
supabase secrets set MIDTRANS_SIGNATURE_SECRET_KEY=production-signature-secret
supabase secrets set MIDTRANS_IS_PRODUCTION=true
supabase secrets set LOKET_STORE_SITE_URL=https://your-production-domain.com
```
3. Update Payment Notification URL di Midtrans Production dashboard.

### 6.2 Vercel Production
1. Pastikan env vars production sudah benar (`NEXT_PUBLIC_SITE_URL` = domain final).
2. Redeploy.
3. Test ulang flow checkout di production dengan nominal kecil.

### 6.3 Monitoring
- **Supabase → Logs → Edge Functions:** monitor error webhook.
- **Vercel → Analytics:** monitor traffic dan errors.
- **Midtrans → Dashboard:** monitor transaction status.
- Set alert email untuk Supabase database size approaching limit.

---

## Troubleshooting

### Webhook tidak menerima notifikasi
1. Cek Payment Notification URL di Midtrans (harus `https://...supabase.co/functions/v1/etx-midtrans-webhook`).
2. Cek `etx_webhook_events` table — jika kosong, Midtrans tidak mengirim.
3. Test manual: `curl -X POST <webhook-url> -H "Content-Type: application/json" -d '{"order_id":"test"}'` → expected `INVALID_NOTIFICATION` (signature gagal, tapi endpoint reachable).

### Tiket tidak terbit setelah pembayaran
1. Cek `etx_webhook_events.processed_at` — jika NULL, webhook gagal proses.
2. Cek Edge Function logs di Supabase → Logs.
3. Pastikan migration 013 sudah dijalankan (race-condition fix).
4. Jika order status `expired` tapi pembayaran sukses → jalankan manual:
```sql
select public.etx_mark_order_paid('ORDER_UUID', 'midtrans', 'TRANSACTION_ID', '{}'::jsonb);
```

### `ORDER_NOT_PAYABLE` error
- Stok habis karena order expired sebelum webhook tiba. Customer perlu refund manual via Midtrans dashboard.
- Pencegahan: pastikan pg_cron berjalan (expiry job) dan webhook Midtrans tidak delayed.

### Upload banner gagal
1. Cek bucket `etx-site-media` ada di Storage.
2. Cek RLS policy `etx_site_media_admin_insert` — hanya `platform_role='admin'` yang bisa upload.
3. Cek file size < 5MB dan MIME type valid (jpeg/png/webp/avif).

### Check-in scanner tidak berfungsi
1. Pastikan HTTPS (atau localhost untuk dev) — `getUserMedia` butuh secure context.
2. Browser support `BarcodeDetector` API — Chrome/Edge only. Fallback: input manual.
3. Cek user adalah member event (owner/manager/checkin_staff).

---

## Checklist Sebelum Go-Live

- [ ] Migration 001-015 dijalankan di production Supabase.
- [ ] pg_cron aktif dan job `etx-expire-pending-orders` berjalan.
- [ ] Bootstrap admin pertama via SQL.
- [ ] Semua 5 Edge Functions di-deploy.
- [ ] Secrets Midtrans di-set (Sandbox atau Production): `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_IS_PRODUCTION`, `LOKET_STORE_SITE_URL`.
- [ ] Payment Notification URL di-set di Midtrans dashboard.
- [ ] Env vars Vercel di-set (3 vars: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`).
- [ ] Custom domain dikonfigurasi (jika ada).
- [ ] Test end-to-end di Sandbox: register → organizer → event → checkout → webhook → e-ticket → check-in.
- [ ] Test failure paths: payment deny, payment expire.
- [ ] Backup database production sebelum go-live.
- [ ] Verifikasi migration 015: `select conname from pg_constraint where conrelid='public.etx_events'::regclass and conname='etx_events_cover_image_url_check';` — harus 1 baris.

---

## Rollback Plan

Jika ada masalah setelah deploy:

1. **Frontend:** Vercel auto-rollback ke deployment sebelumnya via dashboard.
2. **Edge Functions:** Redeploy versi lama:
```bash
git checkout <previous-commit>
supabase functions deploy etx-create-order --no-verify-jwt
# dll.
```
3. **Database:** Migration tidak didesain untuk rollback otomatis. Jika migration 013 menyebabkan masalah:
   - `etx_mark_order_paid` versi 011 masih ada di history (dapat dipulihkan manual).
   - Status `archived` tidak akan menyebabkan error bahkan jika code lama tidak mengenalinya (dianggap invalid status, event disembunyikan dari publik).
   - **Penting:** Jangan drop column atau data. Hubungi DBA jika perlu rollback schema.

---

## Support

- Bug kritis (race-condition settlement): sudah diperbaiki di migration 013.
- Untuk pertanyaan deployment: baca `README.md` dan `AUDIT-REPORT.md`.
- Untuk perubahan: baca `CHANGELOG.md`.


## Pengaturan tujuan tombol pembelian per event

Jalankan migration `supabase/migrations/202612100014_event_purchase_destination.sql` pada Supabase setelah migration sebelumnya. Setelah berhasil, buka Dashboard Super Admin → Event → Edit event. Pilih Checkout internal LOKET STORE atau Redirect URL eksternal, isi URL `https://...` jika eksternal, atur teks tombol, lalu simpan. Event lama otomatis tetap menggunakan checkout internal.

## Defence-in-depth URL hardening & operational indexes

Jalankan migration `supabase/migrations/202612100015_url_hardening_and_indexes.sql` setelah migration 014. Migration ini:

1. Menambah CHECK constraint yang mewajibkan `etx_events.cover_image_url`, `etx_organizers.logo_url`, dan `etx_site_banners.image_url` berupa URL `https://` absolut. Mencegah `javascript:` / `data:` URL dirender sebagai `src` atau `href`.
2. Backfill data lama yang non-https (di-null atau diganti placeholder) agar tidak dirender.
3. Menambah 5 index operasional: `etx_organizer_members(user_id)`, `etx_organizer_applications(user_id,status)`, `etx_payments(provider,provider_reference)`, `etx_order_items(order_id)`, `etx_issued_tickets(created_at desc)`.
4. Menambah komentar skema inline untuk `platform_role`, `cover_image_url`, dan `purchase_url`.

Verifikasi pasca-migration:
```sql
-- Cek CHECK constraint baru
select conname from pg_constraint
  where conrelid='public.etx_events'::regclass
    and conname='etx_events_cover_image_url_check';

-- Cek index baru
select indexname from pg_indexes
  where schemaname='public'
    and indexname in ('etx_organizer_members_user_idx','etx_payments_provider_ref_idx');
```

