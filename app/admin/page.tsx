
  </main>;
}
'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type CSSProperties } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase-browser';
import { safeImageUrl } from '@/lib/safe-image-url';

type Application = { id: string; user_id: string; organization_name: string; contact_email: string; description: string | null; status: string; created_at: string };
type PendingEvent = { id: string; title: string; slug: string; city: string | null; start_at: string; organizer_name: string; active_ticket_types: number; created_at: string };
type Organizer = { id: string; name: string };
type EventRow = { id: string; title: string; slug: string; city: string | null; venue_name: string | null; address?: string | null; description?: string | null; category?: string | null; start_at: string; end_at?: string | null; status: string; cover_image_url: string | null; purchase_mode?: 'internal' | 'external'; purchase_url?: string | null; purchase_button_label?: string | null; purchase_button_enabled?: boolean };
type Banner = { id: string; title: string; image_url: string; target_url: string | null; sort_order: number; is_active: boolean; storage_path: string | null };
type Order = { id: string; order_number: string; buyer_name: string; buyer_email: string; total_amount: number; status: string; created_at: string; event_id: string; event?: { title: string } | null };
type Ticket = { id: string; ticket_code: string; status: string; created_at: string; event?: { title: string } | null };
type TicketType = { id: string; event_id: string; name: string; description: string | null; price: number; quantity_total: number; quantity_reserved: number; quantity_sold: number; is_active: boolean; sales_start_at: string | null; sales_end_at: string | null };

const ERRORS: Record<string, string> = {
  'event has no active ticket types': 'Event belum memiliki kategori tiket aktif.',
  'organizer is not verified': 'Organizer belum berstatus terverifikasi.',
  'event not found or not pending review': 'Event tidak ditemukan atau sudah diproses.',
  'application not found or already reviewed': 'Pengajuan tidak ditemukan atau sudah diproses.',
};
const errText = (e: unknown, fallback: string) => {
  const m = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : '';
  return m ? (ERRORS[m] || m) : fallback;
};
const money = (v: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(v || 0));
const date = (v: string) => new Date(v).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const slugify = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55);

const panel: CSSProperties = { background: 'var(--surface, #fff)', border: '1px solid var(--line, #e6eaf2)', borderRadius: 18, padding: 20, marginTop: 16 };
const field: CSSProperties = { width: '100%', minWidth: 0, padding: '11px 12px', borderRadius: 10, border: '1px solid var(--line, #dce2ed)', background: 'var(--surface, #fff)', color: 'inherit', font: 'inherit' };
const label: CSSProperties = { display: 'grid', gap: 7, fontSize: 13, fontWeight: 650 };

export default function AdminDashboard() {
  const [apps, setApps] = useState<Application[]>([]);
  const [pending, setPending] = useState<PendingEvent[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [organizers, setOrganizers] = useState<Organizer[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketTypes, setTicketTypes] = useState<TicketType[]>([]);
  const [ticketEventId, setTicketEventId] = useState('');
  const [ticketForm, setTicketForm] = useState({ name: '', description: '', price: '150000', quantity: '100' });
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<'overview'|'events'|'banners'|'buyers'|'tickets'|'review'>('overview');
  const [eventForm, setEventForm] = useState({ title: '', description: '', category: 'Musik', city: '', venue: '', address: '', start: '', end: '', organizer: '', ticketName: 'Presale', price: '150000', quantity: '100' });
  const [eventCover, setEventCover] = useState<File | null>(null);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerTarget, setBannerTarget] = useState('');
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null);
  const [eventEditForm, setEventEditForm] = useState({ title: '', city: '', venue: '', address: '', category: '', description: '', purchase_mode: 'internal' as 'internal' | 'external', purchase_url: '', purchase_button_label: 'Beli Tiket Sekarang', purchase_button_enabled: true });
  const [editingTicket, setEditingTicket] = useState<TicketType | null>(null);
  const [ticketEditForm, setTicketEditForm] = useState({ name: '', price: '', quantity: '' });
  const coverPreviewUrl = useRef<string | null>(null);
  const bannerPreviewUrl = useRef<string | null>(null);

  const notify = (text: string, kind: 'info' | 'success' | 'error' = 'info') => {
    setMessage(text);
    setMessageKind(kind);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sb = createClient();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) throw new Error('Silakan login dengan akun admin.');
      const { data: profile, error: pe } = await sb.from('etx_profiles').select('platform_role').eq('id', user.id).single();
      if (pe) throw pe;
      if (profile.platform_role !== 'admin') throw new Error('Akses ditolak. Halaman ini khusus Super Admin.');
      const [a, p, ev, org, bn, od, tk, tt] = await Promise.all([
        sb.rpc('etx_admin_list_organizer_applications'),
        sb.rpc('etx_admin_list_pending_events'),
        sb.from('etx_events').select('id,title,slug,city,venue_name,address,description,category,start_at,end_at,status,cover_image_url,purchase_mode,purchase_url,purchase_button_label,purchase_button_enabled').order('created_at', { ascending: false }).limit(250),
        sb.from('etx_organizers').select('id,name').eq('verification_status','verified').order('name'),
        sb.from('etx_site_banners').select('*').order('sort_order').order('created_at',{ascending:false}),
        sb.from('etx_orders').select('id,order_number,buyer_name,buyer_email,total_amount,status,created_at,event_id,event:etx_events(title)').order('created_at',{ascending:false}).limit(500),
        sb.from('etx_issued_tickets').select('id,ticket_code,status,created_at,event:etx_events(title)').order('created_at',{ascending:false}).limit(500),
        sb.from('etx_ticket_types').select('id,event_id,name,description,price,quantity_total,quantity_reserved,quantity_sold,is_active,sales_start_at,sales_end_at').order('created_at',{ascending:false}).limit(1000),
      ]);
      if (a.error) throw a.error;
      if (p.error) throw p.error;
      if (ev.error) throw ev.error;
      if (org.error) throw org.error;
      if (bn.error) throw bn.error;
      if (od.error) throw od.error;
      if (tk.error) throw tk.error;
      if (tt.error) throw tt.error;
      setApps((a.data || []) as Application[]);
      setPending((p.data || []) as PendingEvent[]);
      setEvents((ev.data || []) as EventRow[]);
      setOrganizers((org.data || []) as Organizer[]);
      setBanners((bn.data || []) as Banner[]);
      setOrders(((od.data || []) as unknown as Order[]).map(o => ({...o, event: Array.isArray(o.event) ? o.event[0] : o.event})));
      setTickets(((tk.data || []) as unknown as Ticket[]).map(t => ({...t, event: Array.isArray(t.event) ? t.event[0] : t.event})));
      setTicketTypes((tt.data || []) as TicketType[]);
      setTicketEventId(current => current || (ev.data?.[0]?.id ?? ''));
      setEventForm(f => f.organizer ? f : ({ ...f, organizer: org.data?.[0]?.id ?? '' }));
    } catch (e) { notify(errText(e, 'Gagal memuat data admin. Pastikan migration 001–013 yang diperlukan sudah dijalankan.'), 'error'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Clean up object URLs when component unmounts or preview changes.
  const setCover = (file: File | null) => {
    if (coverPreviewUrl.current) { URL.revokeObjectURL(coverPreviewUrl.current); coverPreviewUrl.current = null; }
    if (file) coverPreviewUrl.current = URL.createObjectURL(file);
    setEventCover(file);
  };
  const setBanner = (file: File | null) => {
    if (bannerPreviewUrl.current) { URL.revokeObjectURL(bannerPreviewUrl.current); bannerPreviewUrl.current = null; }
    if (file) bannerPreviewUrl.current = URL.createObjectURL(file);
    setBannerFile(file);
  };
  useEffect(() => () => {
    if (coverPreviewUrl.current) URL.revokeObjectURL(coverPreviewUrl.current);
    if (bannerPreviewUrl.current) URL.revokeObjectURL(bannerPreviewUrl.current);
  }, []);

  async function ensurePlatformOrganizer() {
    setBusy('platform-organizer'); notify('Menyiapkan organizer LOKET STORE…');
    try {
      const sb = createClient();
      const { data, error } = await sb.rpc('etx_admin_ensure_platform_organizer');
      if (error) throw error;
      const organizerId = typeof data === 'string' ? data : data?.organizer_id;
      await load();
      if (organizerId) setEventForm(f => ({ ...f, organizer: organizerId }));
      notify('Organizer resmi LOKET STORE siap digunakan untuk event milik Super Admin.', 'success');
    } catch (e) { notify(errText(e, 'Gagal menyiapkan organizer LOKET STORE.'), 'error'); }
    finally { setBusy(''); }
  }

  async function addTicketType(e: FormEvent) {
    e.preventDefault();
    if (!ticketEventId) { notify('Pilih event terlebih dahulu.', 'error'); return; }
    const price = Number(ticketForm.price);
    const quantity = Number(ticketForm.quantity);
    if (!ticketForm.name.trim() || !Number.isFinite(price) || price < 0 || !Number.isInteger(quantity) || quantity < 1) {
      notify('Nama, harga (≥ 0), dan kuota (bilangan bulat ≥ 1) wajib diisi dengan benar.', 'error'); return;
    }
    setBusy('ticket-type'); notify('Menyimpan kategori tiket…');
    try {
      const sb = createClient();
      const { error } = await sb.from('etx_ticket_types').insert({ event_id: ticketEventId, name: ticketForm.name.trim(), description: ticketForm.description.trim() || null, price, quantity_total: quantity, currency: 'IDR', is_active: true });
      if (error) throw error;
      setTicketForm({ name: '', description: '', price: '150000', quantity: '100' });
      notify('Kategori tiket berhasil ditambahkan.', 'success'); await load();
    } catch (e) { notify(errText(e, 'Gagal menambahkan kategori tiket.'), 'error'); }
    finally { setBusy(''); }
  }

  function editTicketType(t: TicketType) {
    setEditingTicket(t);
    setTicketEditForm({ name: t.name, price: String(t.price), quantity: String(t.quantity_total) });
  }

  async function saveTicketEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingTicket) return;
    const nextPrice = Number(ticketEditForm.price);
    const nextQuantity = Number(ticketEditForm.quantity);
    const minQuantity = editingTicket.quantity_reserved + editingTicket.quantity_sold;
    if (!ticketEditForm.name.trim() || !Number.isFinite(nextPrice) || nextPrice < 0 || !Number.isInteger(nextQuantity) || nextQuantity < minQuantity) {
      notify(`Nama, harga, atau kuota tidak valid. Kuota minimal ${minQuantity}.`, 'error'); return;
    }
    setBusy(editingTicket.id); notify('Memperbarui kategori tiket…');
    try {
      const sb = createClient();
      const { error } = await sb.from('etx_ticket_types').update({ name: ticketEditForm.name.trim(), price: nextPrice, quantity_total: nextQuantity, updated_at: new Date().toISOString() }).eq('id', editingTicket.id);
      if (error) throw error;
      setEditingTicket(null); notify('Kategori tiket berhasil diperbarui.', 'success'); await load();
    } catch (e) { notify(errText(e, 'Gagal mengubah kategori tiket.'), 'error'); }
    finally { setBusy(''); }
  }

  async function toggleTicketType(t: TicketType) {
    setBusy(t.id); notify('Mengubah status kategori…');
    try { const sb = createClient(); const { error } = await sb.from('etx_ticket_types').update({ is_active: !t.is_active, updated_at: new Date().toISOString() }).eq('id', t.id); if (error) throw error; await load(); }
    catch (e) { notify(errText(e, 'Gagal mengubah status kategori tiket.'), 'error'); } finally { setBusy(''); }
  }

  async function deleteTicketType(t: TicketType) {
    if (!confirm(
      `Hapus kategori tiket "${t.name}"?\n\n` +
      'Jika kategori sudah memiliki riwayat transaksi atau tiket terbit, ' +
      'kategori akan dinonaktifkan dan riwayat pembeli tetap aman.\n\n' +
      'Lanjutkan?'
    )) return;

    setBusy(t.id);
    notify('Memproses kategori tiket…');

    try {
      const sb = createClient();
      const { data, error } = await sb.rpc('etx_remove_ticket_type', {
        p_ticket_type_id: t.id,
      });

      if (error) throw error;

      const result = data as {
        success?: boolean;
        action?: 'deleted' | 'archived';
        message?: string;
      } | null;

      if (!result?.success) {
        throw new Error(result?.message || 'Proses kategori tiket gagal.');
      }

      if (result.action === 'archived') {
        notify(
          result.message || 'Kategori dinonaktifkan. Riwayat transaksi tetap aman.',
          'success'
        );
      } else if (result.action === 'deleted') {
        notify(result.message || 'Kategori tiket berhasil dihapus.', 'success');
      } else {
        notify('Kategori tiket berhasil diproses.', 'success');
      }

      await load();
    } catch (e) {
      notify(errText(e, 'Gagal memproses kategori tiket.'), 'error');
    } finally {
      setBusy('');
    }
  }

  async function reviewApplication(id: string, decision: 'approved' | 'rejected') {
    setBusy(id); notify('Memproses pengajuan…');
    try { const sb = createClient(); const { error } = await sb.rpc('etx_admin_review_organizer_application', { p_application_id: id, p_decision: decision }); if (error) throw error; notify(decision === 'approved' ? 'Organizer disetujui.' : 'Pengajuan ditolak.', 'success'); await load(); }
    catch (e) { notify(errText(e, 'Proses review gagal.'), 'error'); } finally { setBusy(''); }
  }

  async function reviewEvent(id: string, decision: 'approved' | 'rejected') {
    setBusy(id); notify('Memproses review event…');
    try { const sb = createClient(); const { error } = await sb.rpc('etx_admin_review_event', { p_event_id: id, p_decision: decision }); if (error) throw error; notify(decision === 'approved' ? 'Event disetujui dan ditayangkan.' : 'Event ditolak.', 'success'); await load(); }
    catch (e) { notify(errText(e, 'Review event gagal.'), 'error'); } finally { setBusy(''); }
  }

  async function uploadImage(file: File, folder: string) {
    if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) throw new Error('Gunakan gambar JPG, PNG, WEBP, atau AVIF.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Ukuran gambar maksimal 5 MB.');
    const sb = createClient();
    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${folder}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from('etx-site-media').upload(path, file, { upsert: false, contentType: file.type });
    if (error) throw error;
    const { data } = sb.storage.from('etx-site-media').getPublicUrl(path);
    return { path, url: data.publicUrl };
  }

  async function createEvent(e: FormEvent) {
    e.preventDefault();
    if (!eventForm.organizer) { notify('Pilih organizer atau siapkan organizer resmi LOKET STORE terlebih dahulu.', 'error'); return; }
    if (!eventForm.title.trim()) { notify('Nama event wajib diisi.', 'error'); return; }
    if (!eventForm.start) { notify('Tanggal dan jam mulai wajib diisi.', 'error'); return; }
    const startDate = new Date(eventForm.start);
    if (Number.isNaN(startDate.getTime())) { notify('Tanggal mulai tidak valid.', 'error'); return; }
    const endDate = eventForm.end ? new Date(eventForm.end) : null;
    if (eventForm.end && (Number.isNaN(endDate!.getTime()) || endDate! < startDate)) { notify('Tanggal selesai harus setelah tanggal mulai.', 'error'); return; }
    const priceNum = Number(eventForm.price);
    const qtyNum = Number(eventForm.quantity);
    if (!Number.isFinite(priceNum) || priceNum < 0) { notify('Harga tiket tidak valid.', 'error'); return; }
    if (!Number.isInteger(qtyNum) || qtyNum < 1) { notify('Kuota tiket harus bilangan bulat ≥ 1.', 'error'); return; }
    setBusy('create-event'); notify('Membuat event…');
    try {
      const sb = createClient();
      const slug = `${slugify(eventForm.title)}-${crypto.randomUUID().slice(0,6)}`;
      const uploadedCover = eventCover ? await uploadImage(eventCover, 'event-covers/admin') : null;
      const { data: event, error } = await sb.from('etx_events').insert({
        organizer_id: eventForm.organizer, title: eventForm.title.trim(), slug,
        description: eventForm.description.trim() || null, category: eventForm.category,
        city: eventForm.city.trim() || null, venue_name: eventForm.venue.trim() || null, address: eventForm.address.trim() || null,
        start_at: startDate.toISOString(), end_at: endDate?.toISOString() || null,
        cover_image_url: uploadedCover?.url || null, status: 'draft'
      }).select('id').single();
      if (error) { if (uploadedCover) await sb.storage.from('etx-site-media').remove([uploadedCover.path]); throw error; }
      const { error: ticketError } = await sb.from('etx_ticket_types').insert({
        event_id: event.id, name: eventForm.ticketName.trim(), price: priceNum,
        quantity_total: qtyNum, is_active: true, currency: 'IDR'
      });
      if (ticketError) { await sb.from('etx_events').delete().eq('id', event.id); if (uploadedCover) await sb.storage.from('etx-site-media').remove([uploadedCover.path]); throw ticketError; }
      notify('Event dan kategori tiket berhasil dibuat sebagai draft. Periksa detailnya lalu terbitkan saat siap.', 'success');
      setEventForm(f => ({...f, title:'',description:'',city:'',venue:'',address:'',start:'',end:'',price:'150000',quantity:'100'})); setCover(null);
      await load();
    } catch (err) { notify(errText(err, 'Gagal membuat event.'), 'error'); } finally { setBusy(''); }
  }

  async function publishEvent(ev: EventRow) {
    if (!confirm(`Terbitkan event "${ev.title}"? Event akan terlihat publik.`)) return;
    setBusy(ev.id); notify('Menerbitkan event…');
    try {
      const sb = createClient();
      const { data: ticketTypes, error: te } = await sb.from('etx_ticket_types').select('id').eq('event_id', ev.id).eq('is_active',true).limit(1);
      if (te) throw te;
      if (!ticketTypes?.length) throw new Error('Tambahkan kategori tiket aktif sebelum menerbitkan event.');
      const { error: submitError } = await sb.from('etx_events').update({ status:'pending_review', updated_at:new Date().toISOString() }).eq('id',ev.id);
      if (submitError) throw submitError;
      const { error } = await sb.rpc('etx_admin_review_event', { p_event_id: ev.id, p_decision: 'approved' });
      if (error) throw error;
      notify('Event berhasil diterbitkan.', 'success'); await load();
    } catch (err) { notify(errText(err,'Gagal menerbitkan event.'), 'error'); } finally { setBusy(''); }
  }

  function editEvent(ev: EventRow) {
    setEditingEvent(ev);
    setEventEditForm({ title: ev.title, city: ev.city || '', venue: ev.venue_name || '', address: ev.address || '', category: ev.category || '', description: ev.description || '', purchase_mode: ev.purchase_mode || 'internal', purchase_url: ev.purchase_url || '', purchase_button_label: ev.purchase_button_label || 'Beli Tiket Sekarang', purchase_button_enabled: ev.purchase_button_enabled !== false });
  }

  async function saveEventEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingEvent || !eventEditForm.title.trim()) { notify('Nama event wajib diisi.', 'error'); return; }
    let purchaseUrl: string | null = null;
    if (eventEditForm.purchase_mode === 'external') {
      try { const parsed = new URL(eventEditForm.purchase_url.trim()); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); purchaseUrl = parsed.toString(); }
      catch { notify('Masukkan URL pembelian eksternal yang valid (diawali https:// atau http://).', 'error'); return; }
    }
    if (!eventEditForm.purchase_button_label.trim()) { notify('Teks tombol pembelian wajib diisi.', 'error'); return; }
    setBusy(editingEvent.id); notify('Memperbarui event…');
    try {
      const sb = createClient();
      const { error } = await sb.from('etx_events').update({ title: eventEditForm.title.trim(), city: eventEditForm.city.trim() || null, venue_name: eventEditForm.venue.trim() || null, address: eventEditForm.address.trim() || null, category: eventEditForm.category.trim() || null, description: eventEditForm.description.trim() || null, purchase_mode: eventEditForm.purchase_mode, purchase_url: purchaseUrl, purchase_button_label: eventEditForm.purchase_button_label.trim().slice(0, 60), purchase_button_enabled: eventEditForm.purchase_button_enabled, updated_at: new Date().toISOString() }).eq('id', editingEvent.id);
      if (error) throw error;
      setEditingEvent(null); notify('Detail event berhasil diperbarui.', 'success'); await load();
    } catch (err) { notify(errText(err, 'Gagal mengedit event.'), 'error'); }
    finally { setBusy(''); }
  }

  async function deleteEvent(ev: EventRow) {
    const confirmed = window.confirm(
      `Hapus event "${ev.title}"? Jika event sudah memiliki transaksi/tiket, sistem akan mengarsipkannya agar riwayat pembelian dan e-ticket tetap aman.`
    );
    if (!confirmed) return;
    setBusy(ev.id); notify('Memproses penghapusan…');
    try {
      const sb = createClient();
      const { data, error } = await sb.rpc('etx_admin_remove_event', { p_event_id: ev.id });
      if (error) throw error;
      const result = data as { action?: string } | null;
      if (result?.action === 'archived') {
        notify('Event diarsipkan dan disembunyikan dari publik. Riwayat pesanan serta e-ticket tetap tersimpan.', 'success');
      } else if (result?.action === 'deleted') {
        notify('Event berhasil dihapus secara permanen karena belum memiliki transaksi atau tiket.', 'success');
      } else {
        throw new Error('Respons penghapusan event tidak dikenali.');
      }
      await load();
    } catch (err) {
      notify(errText(err, 'Gagal menghapus atau mengarsipkan event. Pastikan migration 012–013 sudah dijalankan di Supabase.'), 'error');
    } finally {
      setBusy('');
    }
  }

  async function saveBanner(e: FormEvent) {
    e.preventDefault();
    if (!bannerFile) { notify('Pilih file banner terlebih dahulu.', 'error'); return; }
    if (!bannerTitle.trim()) { notify('Judul banner wajib diisi.', 'error'); return; }
    setBusy('banner'); notify('Mengunggah banner…');
    try {
      const sb = createClient();
      const uploaded = await uploadImage(bannerFile, 'banners');
      const { error } = await sb.from('etx_site_banners').insert({ title: bannerTitle.trim(), image_url: uploaded.url, storage_path: uploaded.path, target_url: bannerTarget.trim() || null, sort_order: banners.length, is_active: true });
      if (error) { await sb.storage.from('etx-site-media').remove([uploaded.path]); throw error; }
      setBanner(null); setBannerTitle(''); setBannerTarget('');
      notify('Banner berhasil diunggah dan diaktifkan.', 'success'); await load();
    } catch (err) { notify(errText(err, 'Upload banner gagal.'), 'error'); } finally { setBusy(''); }
  }

  async function toggleBanner(b: Banner) {
    setBusy(b.id); notify('Mengubah status banner…');
    try { const sb = createClient(); const { error } = await sb.from('etx_site_banners').update({ is_active: !b.is_active, updated_at: new Date().toISOString() }).eq('id', b.id); if (error) throw error; await load(); }
    catch (err) { notify(errText(err, 'Gagal mengubah banner.'), 'error'); } finally { setBusy(''); }
  }

  async function deleteBanner(b: Banner) {
    if (!confirm('Hapus banner ini dari website?')) return;
    setBusy(b.id); notify('Menghapus banner…');
    try {
      const sb = createClient();
      const { error } = await sb.from('etx_site_banners').delete().eq('id', b.id);
      if (error) throw error;
      if (b.storage_path) await sb.storage.from('etx-site-media').remove([b.storage_path]);
      notify('Banner dihapus.', 'success'); await load();
    } catch (err) { notify(errText(err, 'Gagal menghapus banner.'), 'error'); } finally { setBusy(''); }
  }

  const paidOrders = useMemo(() => orders.filter(o => o.status === 'paid'), [orders]);
  const revenue = useMemo(() => paidOrders.reduce((n, o) => n + Number(o.total_amount || 0), 0), [paidOrders]);
  const tabs: { id: typeof tab; name: string }[] = [
    { id: 'overview', name: 'Ringkasan' },
    { id: 'events', name: 'Event' },
    { id: 'banners', name: 'Banner' },
    { id: 'buyers', name: 'Pembeli' },
    { id: 'tickets', name: 'E-ticket' },
    { id: 'review', name: 'Review' },
  ];
  const messageColor = messageKind === 'error' ? '#a32626' : messageKind === 'success' ? '#17633c' : '#18356e';

  return <main className="wrap section admin-shell" style={{ paddingBottom: 80 }}>
    <div className="admin-heading">
      <div>
        <p className="eyebrow" style={{ marginTop: 8 }}>PLATFORM CONTROL</p>
        <h1>Super Admin</h1>
        <p className="muted">Pusat kendali konten, event, transaksi, dan tiket LOKET STORE.</p>
      </div>
      <span className="admin-heading-mark">LOKET STORE · ADMIN</span>
    </div>

    {editingEvent && (
      <div className="admin-modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setEditingEvent(null); }}>
        <section className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="edit-event-title">
          <div className="admin-modal-head">
            <div>
              <span className="eyebrow">EDIT KONTEN</span>
              <h2 id="edit-event-title">Ubah detail event</h2>
              <p className="muted">Perubahan langsung disimpan ke event yang dipilih.</p>
            </div>
            <button type="button" className="admin-modal-close" onClick={() => setEditingEvent(null)} aria-label="Tutup">×</button>
          </div>
          <form className="admin-modal-form" onSubmit={saveEventEdit}>
            <label>Nama event<input required maxLength={160} value={eventEditForm.title} onChange={e => setEventEditForm(f => ({ ...f, title: e.target.value }))} /></label>
            <div className="admin-modal-grid">
              <label>Kategori<input value={eventEditForm.category} onChange={e => setEventEditForm(f => ({ ...f, category: e.target.value }))} /></label>
              <label>Kota<input value={eventEditForm.city} onChange={e => setEventEditForm(f => ({ ...f, city: e.target.value }))} /></label>
            </div>
            <label>Nama venue<input value={eventEditForm.venue} onChange={e => setEventEditForm(f => ({ ...f, venue: e.target.value }))} /></label>
            <label>Alamat venue<input value={eventEditForm.address} onChange={e => setEventEditForm(f => ({ ...f, address: e.target.value }))} /></label>
            <label>Deskripsi<textarea rows={5} value={eventEditForm.description} onChange={e => setEventEditForm(f => ({ ...f, description: e.target.value }))} /></label>
            <div className="admin-modal-grid">
              <label>Mode pembelian<select value={eventEditForm.purchase_mode} onChange={e => setEventEditForm(f => ({ ...f, purchase_mode: e.target.value as 'internal' | 'external' }))}><option value="internal">Checkout internal LOKET STORE</option><option value="external">Redirect URL eksternal</option></select></label>
              <label>Teks tombol<input maxLength={60} required value={eventEditForm.purchase_button_label} onChange={e => setEventEditForm(f => ({ ...f, purchase_button_label: e.target.value }))} /></label>
            </div>
            {eventEditForm.purchase_mode === 'external' && <label>URL pembelian eksternal<input type="url" required placeholder="https://contoh.com/tiket" value={eventEditForm.purchase_url} onChange={e => setEventEditForm(f => ({ ...f, purchase_url: e.target.value }))} /><small className="muted">Pembeli akan diarahkan ke alamat ini saat menekan tombol.</small></label>}
            <label style={{ display: 'flex', alignItems: 'center', gap: 9 }}><input type="checkbox" checked={eventEditForm.purchase_button_enabled} onChange={e => setEventEditForm(f => ({ ...f, purchase_button_enabled: e.target.checked }))} /> Aktifkan tombol pembelian</label>
            <div className="admin-modal-actions">
              <button type="button" className="btn secondary" onClick={() => setEditingEvent(null)}>Batal</button>
              <button className="btn" disabled={!!busy}>{busy === editingEvent.id ? 'Menyimpan…' : 'Simpan perubahan'}</button>
            </div>
          </form>
        </section>
      </div>
    )}

    {editingTicket && (
      <div className="admin-modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setEditingTicket(null); }}>
        <section className="admin-modal admin-modal-small" role="dialog" aria-modal="true" aria-labelledby="edit-ticket-title">
          <div className="admin-modal-head">
            <div>
              <span className="eyebrow">KATEGORI TIKET</span>
              <h2 id="edit-ticket-title">Edit kategori tiket</h2>
              <p className="muted">Kuota tidak boleh lebih kecil dari tiket yang sudah dipesan atau terjual.</p>
            </div>
            <button type="button" className="admin-modal-close" onClick={() => setEditingTicket(null)} aria-label="Tutup">×</button>
          </div>
          <form className="admin-modal-form" onSubmit={saveTicketEdit}>
            <label>Nama kategori<input required value={ticketEditForm.name} onChange={e => setTicketEditForm(f => ({ ...f, name: e.target.value }))} /></label>
            <label>Harga (IDR)<input required type="number" min="0" value={ticketEditForm.price} onChange={e => setTicketEditForm(f => ({ ...f, price: e.target.value }))} /></label>
            <label>Total kuota
              <input required type="number" min={editingTicket.quantity_reserved + editingTicket.quantity_sold} value={ticketEditForm.quantity} onChange={e => setTicketEditForm(f => ({ ...f, quantity: e.target.value }))} />
              <small>Minimal {editingTicket.quantity_reserved + editingTicket.quantity_sold} tiket.</small>
            </label>
            <div className="admin-modal-actions">
              <button type="button" className="btn secondary" onClick={() => setEditingTicket(null)}>Batal</button>
              <button className="btn" disabled={!!busy}>{busy === editingTicket.id ? 'Menyimpan…' : 'Simpan perubahan'}</button>
            </div>
          </form>
        </section>
      </div>
    )}

    {message && (
      <p role="status" aria-live="polite" style={{ ...panel, marginTop: 12, color: messageColor }}>
        {message}
      </p>
    )}

    <nav className="admin-tabs" aria-label="Menu admin">
      {tabs.map(t => (
        <button className={`admin-tab${tab === t.id ? ' is-active' : ''}`} key={t.id} onClick={() => setTab(t.id)}>
          {t.name}
        </button>
      ))}
      <button onClick={() => void load()} className="admin-tab admin-refresh">↻ Refresh</button>
    </nav>

    {loading ? (
      <div className="skeleton-stack" aria-label="Memuat data dashboard">
        <div className="skeleton-line" style={{ height: 60 }} />
        <div className="skeleton-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton-card" />)}
        </div>
        <div className="skeleton-line" />
        <div className="skeleton-line" style={{ height: 120 }} />
      </div>
    ) : (
      <>
        {tab === 'overview' && (
          <>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12, marginTop: 12 }}>
              {[['Total event', events.length], ['Banner aktif', banners.filter(b => b.is_active).length], ['Total pesanan', orders.length], ['Pembayaran sukses', paidOrders.length], ['Tiket diterbitkan', tickets.length], ['Total omzet', money(revenue)]].map(([k, v]) => (
                <section key={String(k)} style={panel}>
                  <span className="muted" style={{ fontSize: 12 }}>{k}</span>
                  <h2 style={{ margin: '8px 0 0', fontSize: 24 }}>{v}</h2>
                </section>
              ))}
            </div>
            <section style={panel}>
              <h2 style={{ marginTop: 0 }}>Aktivitas terbaru</h2>
              {orders.slice(0, 6).map(o => (
                <div key={o.id} className="admin-activity-row">
                  <div>
                    <strong>{o.buyer_name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{o.event?.title || 'Event'} · {o.order_number}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <strong>{money(o.total_amount)}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{o.status}</div>
                  </div>
                </div>
              ))}
              {!orders.length && <p className="muted">Belum ada transaksi.</p>}
            </section>
          </>
        )}

        {tab === 'events' && (
          <>
            <section style={panel}>
              <h2 style={{ marginTop: 0 }}>Buat event baru</h2>
              <form onSubmit={createEvent} className="admin-event-form">
                <label style={label}>Nama event<input required maxLength={120} style={field} value={eventForm.title} onChange={e => setEventForm(f => ({ ...f, title: e.target.value }))} /></label>
                <label style={label}>Organizer event
                  <select required style={field} value={eventForm.organizer} onChange={e => setEventForm(f => ({ ...f, organizer: e.target.value }))}>
                    <option value="">Pilih organizer</option>
                    {organizers.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </label>
                <label style={label}>Kategori
                  <select style={field} value={eventForm.category} onChange={e => setEventForm(f => ({ ...f, category: e.target.value }))}>
                    {['Musik','Festival','Olahraga','Pameran','Teater','Konferensi','Komunitas','Lainnya'].map(v => <option key={v}>{v}</option>)}
                  </select>
                </label>
                <label style={label}>Tanggal & jam mulai<input required type="datetime-local" style={field} value={eventForm.start} onChange={e => setEventForm(f => ({ ...f, start: e.target.value }))} /></label>
                <label style={label}>Tanggal & jam selesai (opsional)<input type="datetime-local" min={eventForm.start || undefined} style={field} value={eventForm.end} onChange={e => setEventForm(f => ({ ...f, end: e.target.value }))} /></label>
                <label style={label}>Kota<input required style={field} value={eventForm.city} onChange={e => setEventForm(f => ({ ...f, city: e.target.value }))} /></label>
                <label style={label}>Nama venue<input style={field} value={eventForm.venue} onChange={e => setEventForm(f => ({ ...f, venue: e.target.value }))} /></label>
                <label style={label}>Alamat venue<input style={field} value={eventForm.address} onChange={e => setEventForm(f => ({ ...f, address: e.target.value }))} /></label>
                <label style={label}>Nama kategori tiket<input required style={field} value={eventForm.ticketName} onChange={e => setEventForm(f => ({ ...f, ticketName: e.target.value }))} /></label>
                <label style={label}>Harga tiket (IDR)<input required type="number" min="0" style={field} value={eventForm.price} onChange={e => setEventForm(f => ({ ...f, price: e.target.value }))} /></label>
                <label style={label}>Kuota tiket<input required type="number" min="1" style={field} value={eventForm.quantity} onChange={e => setEventForm(f => ({ ...f, quantity: e.target.value }))} /></label>
                <label style={{ ...label, gridColumn: '1/-1' }}>Banner / cover event (JPG, PNG, WEBP, AVIF · maks. 5 MB)
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" style={field} onChange={e => setCover(e.target.files?.[0] || null)} />
                </label>
                {eventCover && coverPreviewUrl.current && <img src={coverPreviewUrl.current} alt="Preview banner event" style={{ gridColumn: '1/-1', width: '100%', maxHeight: 240, objectFit: 'contain', borderRadius: 12, background: '#f2f4f8' }} />}
                <label style={{ ...label, gridColumn: '1/-1' }}>Deskripsi lengkap acara<textarea rows={5} style={field} value={eventForm.description} onChange={e => setEventForm(f => ({ ...f, description: e.target.value }))} /></label>
                <div className="admin-event-form-actions">
                  <button type="submit" disabled={busy === 'create-event' || !organizers.length} className="btn">{busy === 'create-event' ? 'Menyimpan…' : 'Buat event + kategori tiket'}</button>
                  <button type="button" disabled={busy === 'platform-organizer'} className="btn secondary" onClick={() => void ensurePlatformOrganizer()}>{busy === 'platform-organizer' ? 'Menyiapkan…' : 'Buat / gunakan organizer LOKET STORE'}</button>
                  {!organizers.length && <p className="muted">Klik tombol organizer LOKET STORE agar Super Admin dapat membuat event sendiri.</p>}
                </div>
              </form>
            </section>

            <section style={panel}>
              <div className="admin-section-heading">
                <div>
                  <h2 style={{ marginTop: 0 }}>Semua event</h2>
                  <p className="muted">Kelola, edit, tampilkan, atau hapus event yang sudah dibuat.</p>
                </div>
                <span className="admin-count">{events.length} event</span>
              </div>
              {events.map(ev => (
                <article key={ev.id} className="admin-event-card">
                  <div className="admin-event-info">
                    {safeImageUrl(ev.cover_image_url) && <img src={safeImageUrl(ev.cover_image_url) || ''} alt={ev.title} />}
                    <div>
                      <strong>{ev.title}</strong>
                      <p className="muted">{ev.city || '—'} · {date(ev.start_at)} · /{ev.slug}</p>
                      <span className="eyebrow admin-status-pill" data-status={ev.status}>{ev.status}</span>
                    </div>
                  </div>
                  <div className="admin-event-actions">
                    {ev.status !== 'published' && ev.status !== 'cancelled' && ev.status !== 'archived' && (
                      <button disabled={!!busy} className="btn" onClick={() => void publishEvent(ev)}>Terbitkan</button>
                    )}
                    {ev.status === 'archived' && (
                      <button disabled={!!busy} className="btn" onClick={() => {
                        if (!confirm(`Buka kembali event "${ev.title}" dari arsip?`)) return;
                        setBusy(ev.id);
                        (async () => {
                          try {
                            const sb = createClient();
                            const { error } = await sb.from('etx_events').update({ status: 'draft', updated_at: new Date().toISOString() }).eq('id', ev.id);
                            if (error) notify(errText(error, 'Gagal membuka arsip.'), 'error');
                            else { notify('Event dibuka kembali sebagai draft.', 'success'); await load(); }
                          } catch (e) { notify(errText(e, 'Gagal membuka arsip.'), 'error'); }
                          finally { setBusy(''); }
                        })();
                      }}>Buka dari arsip</button>
                    )}
                    <button disabled={!!busy} className="btn secondary" onClick={() => void editEvent(ev)}>Edit</button>
                    <a href={`/events/${ev.slug}`} target="_blank" rel="noopener noreferrer" className="btn secondary admin-view-link">Lihat</a>
                    <button disabled={!!busy} className="btn admin-danger" onClick={() => void deleteEvent(ev)}>Hapus</button>
                  </div>
                </article>
              ))}
              {!events.length && <p className="muted">Belum ada event.</p>}
            </section>

            <section style={panel}>
              <h2 style={{ marginTop: 0 }}>Kelola kategori tiket</h2>
              <label style={label}>Pilih event
                <select style={field} value={ticketEventId} onChange={e => setTicketEventId(e.target.value)}>
                  <option value="">Pilih event</option>
                  {events.map(ev => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
                </select>
              </label>
              <form onSubmit={addTicketType} className="admin-ticket-form">
                <label style={label}>Nama kategori<input required style={field} value={ticketForm.name} onChange={e => setTicketForm(f => ({ ...f, name: e.target.value }))} placeholder="VIP / Reguler / Presale" /></label>
                <label style={label}>Harga (IDR)<input required type="number" min="0" style={field} value={ticketForm.price} onChange={e => setTicketForm(f => ({ ...f, price: e.target.value }))} /></label>
                <label style={label}>Total kuota<input required type="number" min="1" style={field} value={ticketForm.quantity} onChange={e => setTicketForm(f => ({ ...f, quantity: e.target.value }))} /></label>
                <label style={{ ...label, gridColumn: '1/-1' }}>Deskripsi (opsional)<input style={field} value={ticketForm.description} onChange={e => setTicketForm(f => ({ ...f, description: e.target.value }))} /></label>
                <div><button type="submit" disabled={!ticketEventId || busy === 'ticket-type'} className="btn">{busy === 'ticket-type' ? 'Menyimpan…' : 'Tambah kategori tiket'}</button></div>
              </form>
              <div className="admin-ticket-list">
                {ticketTypes.filter(t => t.event_id === ticketEventId).map(t => (
                  <article key={t.id} className="admin-ticket-row">
                    <div>
                      <strong>{t.name}</strong>
                      <p className="muted">{money(Number(t.price))} · Kuota {t.quantity_total} · Terpesan {t.quantity_reserved} · Terjual {t.quantity_sold} · {t.is_active ? 'Aktif' : 'Nonaktif'}</p>
                    </div>
                    <div className="admin-ticket-actions">
                      <button className="btn secondary" disabled={!!busy} onClick={() => void editTicketType(t)}>Edit</button>
                      <button className="btn secondary" disabled={!!busy} onClick={() => void toggleTicketType(t)}>{t.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                      <button className="btn admin-danger" disabled={!!busy} onClick={() => void deleteTicketType(t)}>Hapus</button>
                    </div>
                  </article>
                ))}
                {ticketEventId && !ticketTypes.some(t => t.event_id === ticketEventId) && <p className="muted">Belum ada kategori tiket untuk event ini.</p>}
              </div>
            </section>
          </>
        )}

        {tab === 'banners' && (
          <>
            <section style={panel}>
              <h2 style={{ marginTop: 0 }}>Upload banner website</h2>
              <p className="muted">Format JPG, PNG, WEBP, AVIF. Maksimal 5 MB per file.</p>
              <form onSubmit={saveBanner} className="stack" style={{ display: 'grid', gap: 12 }}>
                <label style={label}>Judul banner<input style={field} value={bannerTitle} onChange={e => setBannerTitle(e.target.value)} placeholder="Promo event akhir tahun" /></label>
                <label style={label}>File banner<input required type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={e => setBanner(e.target.files?.[0] || null)} /></label>
                {bannerFile && bannerPreviewUrl.current && <img src={bannerPreviewUrl.current} alt="Preview banner" style={{ width: '100%', maxHeight: 220, objectFit: 'contain', borderRadius: 12, background: '#f2f4f8' }} />}
                <label style={label}>Link tujuan (opsional)<input type="url" style={field} value={bannerTarget} onChange={e => setBannerTarget(e.target.value)} placeholder="https://..." /></label>
                <div><button type="submit" disabled={busy === 'banner'} className="btn">{busy === 'banner' ? 'Mengunggah…' : 'Upload & tampilkan banner'}</button></div>
              </form>
            </section>
            <section style={panel}>
              <h2 style={{ marginTop: 0 }}>Banner tersimpan ({banners.length})</h2>
              {banners.map(b => (
                <article key={b.id} className="admin-banner-row">
                  {safeImageUrl(b.image_url) ? <img src={safeImageUrl(b.image_url) || ''} alt={b.title || 'Banner'} /> : null}
                  <div>
                    <strong>{b.title || 'Banner tanpa judul'}</strong>
                    <p className="muted">{b.is_active ? 'Aktif' : 'Nonaktif'} · Urutan {b.sort_order}</p>
                    <div className="admin-ticket-actions">
                      <button disabled={!!busy} className="btn secondary" onClick={() => void toggleBanner(b)}>{b.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                      <button disabled={!!busy} className="btn admin-danger" onClick={() => void deleteBanner(b)}>Hapus</button>
                    </div>
                  </div>
                </article>
              ))}
              {!banners.length && <p className="muted">Belum ada banner yang diunggah.</p>}
            </section>
          </>
        )}

        {tab === 'buyers' && (
          <section style={panel}>
            <h2 style={{ marginTop: 0 }}>Database pembeli & pesanan</h2>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>{['Pembeli','Email','Nomor pesanan','Event','Total','Status','Waktu'].map(x => <th key={x}>{x}</th>)}</tr>
                </thead>
                <tbody>
                  {orders.map(o => (
                    <tr key={o.id}>
                      <td>{o.buyer_name}</td>
                      <td>{o.buyer_email}</td>
                      <td>{o.order_number}</td>
                      <td>{o.event?.title || '—'}</td>
                      <td>{money(o.total_amount)}</td>
                      <td><span className="admin-status-pill" data-status={o.status}>{o.status}</span></td>
                      <td>{date(o.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!orders.length && <p className="muted">Belum ada data pembelian.</p>}
          </section>
        )}

        {tab === 'tickets' && (
          <section style={panel}>
            <h2 style={{ marginTop: 0 }}>E-ticket diterbitkan</h2>
            <p className="muted">Tiket dibuat otomatis oleh webhook Midtrans setelah pembayaran terverifikasi.</p>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>{['Kode tiket','Event','Status','Diterbitkan'].map(x => <th key={x}>{x}</th>)}</tr>
                </thead>
                <tbody>
                  {tickets.map(t => (
                    <tr key={t.id}>
                      <td className="admin-mono">{t.ticket_code}</td>
                      <td>{t.event?.title || '—'}</td>
                      <td><span className="admin-status-pill" data-status={t.status}>{t.status}</span></td>
                      <td>{date(t.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!tickets.length && <p className="muted">Belum ada e-ticket diterbitkan.</p>}
          </section>
        )}

        {tab === 'review' && (
          <>
            <h2 style={{ marginTop: 24 }}>Pengajuan organizer</h2>
            {apps.length === 0 ? (
              <section style={panel}><p className="muted">Tidak ada pengajuan tertunda.</p></section>
            ) : apps.map(a => (
              <article key={a.id} style={panel}>
                <div className="admin-section-heading">
                  <div>
                    <h3 style={{ margin: 0 }}>{a.organization_name}</h3>
                    <p className="muted">{a.contact_email} · {date(a.created_at)}</p>
                  </div>
                  <span className="eyebrow admin-status-pill" data-status="pending">PENDING</span>
                </div>
                <p className="muted">{a.description || 'Tidak ada deskripsi.'}</p>
                <div className="admin-ticket-actions">
                  <button disabled={!!busy} className="btn" onClick={() => void reviewApplication(a.id, 'approved')}>Setujui organizer</button>
                  <button disabled={!!busy} className="btn admin-danger" onClick={() => void reviewApplication(a.id, 'rejected')}>Tolak</button>
                </div>
              </article>
            ))}

            <h2 style={{ marginTop: 32 }}>Event menunggu review</h2>
            {pending.length === 0 ? (
              <section style={panel}><p className="muted">Tidak ada event menunggu review.</p></section>
            ) : pending.map(ev => (
              <article key={ev.id} style={panel}>
                <div className="admin-section-heading">
                  <div>
                    <h3 style={{ margin: 0 }}>{ev.title}</h3>
                    <p className="muted">{ev.organizer_name} · {ev.city || 'Kota belum diisi'} · {date(ev.start_at)}</p>
                  </div>
                  <span className="eyebrow admin-status-pill" data-status="pending_review">REVIEW</span>
                </div>
                <p className="muted">/{ev.slug} · {ev.active_ticket_types} kategori tiket aktif</p>
                <div className="admin-ticket-actions">
                  <button disabled={!!busy} className="btn" onClick={() => void reviewEvent(ev.id, 'approved')}>Setujui & tayangkan</button>
                  <button disabled={!!busy} className="btn admin-danger" onClick={() => void reviewEvent(ev.id, 'rejected')}>Tolak</button>
                </div>
              </article>
            ))}
          </>
        )}
      </>
    )}

    <p className="muted" style={{ fontSize: 12, marginTop: 28 }}>
      <Link href="/dashboard" className="admin-link">← Kembali ke dashboard</Link>
    </p>
  </main>;
}
