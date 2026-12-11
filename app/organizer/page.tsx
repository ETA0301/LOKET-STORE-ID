'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase-browser';
import { safeImageUrl } from '@/lib/safe-image-url';

type Membership = { organizer_id: string; member_role: string; organizer: { id: string; name: string; slug: string; verification_status: string } | null };
type EventRow = { id: string; title: string; slug: string; status: string; city: string | null; start_at: string; end_at: string | null; cover_image_url: string | null; venue_name: string | null; address: string | null; description: string | null; category: string | null };
type TicketTypeRow = { id: string; event_id: string; name: string; price: number; quantity_total: number; quantity_sold: number; quantity_reserved: number; is_active: boolean };

const STATUS_LABEL: Record<string, string> = {
  draft: 'DRAFT', pending_review: 'MENUNGGU REVIEW', published: 'TAYANG', rejected: 'DITOLAK', cancelled: 'DIBATALKAN', completed: 'SELESAI', archived: 'DIARSIPKAN',
};
const slugify = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const money = (value: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value);

export default function OrganizerDashboard() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [members, setMembers] = useState<Membership[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [tickets, setTickets] = useState<Record<string, TicketTypeRow[]>>({});
  const [selected, setSelected] = useState('');
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [city, setCity] = useState('');
  const [venue, setVenue] = useState('');
  const [address, setAddress] = useState('');
  const [category, setCategory] = useState('Musik');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeKind, setNoticeKind] = useState<'info' | 'success' | 'error'>('info');
  const [saving, setSaving] = useState(false);
  const [ticketForm, setTicketForm] = useState<{ eventId: string; name: string; price: string; quantity: string } | null>(null);
  const [editingTicket, setEditingTicket] = useState<TicketTypeRow | null>(null);
  const [ticketEditForm, setTicketEditForm] = useState({ name: '', price: '', quantity: '' });
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null);
  const [eventEditForm, setEventEditForm] = useState({ title: '', city: '', venue: '', address: '', category: '', description: '' });
  const [rowNotice, setRowNotice] = useState('');
  const [rowBusy, setRowBusy] = useState('');
  const coverUrlRef = useRef<string | null>(null);
  // Tracks the active organizer id without re-creating the `load` callback on every
  // selection change. Without this, `load` depended on `selected`, so switching the
  // organizer dropdown re-ran the mount effect and refetched the entire member list
  // plus events (the same redundant-refetch class as the admin BUG-003).
  const selectedRef = useRef('');

  const notify = (text: string, kind: 'info' | 'success' | 'error' = 'info') => { setNotice(text); setNoticeKind(kind); };

  const loadEvents = useCallback(async (organizerId: string) => {
    const sb = createClient();
    const { data: ev, error: ee } = await sb.from('etx_events').select('id,title,slug,status,city,start_at,end_at,cover_image_url,venue_name,address,description,category').eq('organizer_id', organizerId).order('created_at', { ascending: false });
    if (ee) throw ee;
    const list = (ev || []) as EventRow[];
    setEvents(list);
    if (list.length) {
      const { data: tt, error: te } = await sb.from('etx_ticket_types').select('id,event_id,name,price,quantity_total,quantity_sold,quantity_reserved,is_active').in('event_id', list.map(x => x.id)).order('price', { ascending: true });
      if (te) throw te;
      const grouped: Record<string, TicketTypeRow[]> = {};
      ((tt || []) as TicketTypeRow[]).forEach(t => { (grouped[t.event_id] ||= []).push(t); });
      setTickets(grouped);
    } else setTickets({});
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const sb = createClient();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) throw new Error('Silakan login terlebih dahulu.');
      const { data, error: me } = await sb.from('etx_organizer_members').select('organizer_id,member_role,organizer:etx_organizers(id,name,slug,verification_status)').eq('user_id', user.id);
      if (me) throw me;
      const rows = (data || []) as unknown as Membership[];
      setMembers(rows);
      if (rows.length) {
        // Keep the current selection if it is still valid; otherwise default to the
        // first membership. Reads from a ref so this callback stays stable.
        const current = selectedRef.current;
        const active = current && rows.some(x => x.organizer_id === current) ? current : rows[0].organizer_id;
        selectedRef.current = active;
        setSelected(active);
        await loadEvents(active);
      } else { setEvents([]); setTickets({}); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Tidak dapat memuat dashboard.'); }
    finally { setLoading(false); }
  }, [loadEvents]);

  useEffect(() => { void load(); }, [load]);

  async function choose(id: string) {
    selectedRef.current = id;
    setSelected(id); setLoading(true); setError('');
    try { await loadEvents(id); } catch (e) { setError(e instanceof Error ? e.message : 'Gagal memuat event.'); }
    finally { setLoading(false); }
  }

  function setCover(file: File | null) {
    if (coverUrlRef.current) { URL.revokeObjectURL(coverUrlRef.current); coverUrlRef.current = null; }
    if (file) { coverUrlRef.current = URL.createObjectURL(file); setCoverPreview(coverUrlRef.current); }
    else setCoverPreview(null);
    setCoverFile(file);
  }

  useEffect(() => () => { if (coverUrlRef.current) URL.revokeObjectURL(coverUrlRef.current); }, []);

  async function uploadEventCover(file: File, organizerId: string) {
    if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) throw new Error('Gunakan gambar JPG, PNG, WEBP, atau AVIF.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Ukuran banner maksimal 5 MB.');
    const sb = createClient();
    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `event-covers/${organizerId}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from('etx-site-media').upload(path, file, { upsert: false, contentType: file.type });
    if (error) throw error;
    return { path, url: sb.storage.from('etx-site-media').getPublicUrl(path).data.publicUrl };
  }

  async function createEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true); notify('Menyimpan event…');
    try {
      const sb = createClient();
      const cleanSlug = slugify(slug);
      if (!cleanSlug) throw new Error('Slug event tidak valid.');
      const startDate = new Date(start);
      if (Number.isNaN(startDate.getTime())) throw new Error('Tanggal mulai tidak valid.');
      const endDate = end ? new Date(end) : null;
      if (endDate && (Number.isNaN(endDate.getTime()) || endDate < startDate)) throw new Error('Tanggal/jam selesai harus setelah waktu mulai.');
      const uploaded = coverFile ? await uploadEventCover(coverFile, selected) : null;
      const { error: ie } = await sb.from('etx_events').insert({
        organizer_id: selected, title: title.trim(), slug: cleanSlug, category, city: city.trim() || null,
        venue_name: venue.trim() || null, address: address.trim() || null,
        start_at: startDate.toISOString(), end_at: endDate?.toISOString() || null,
        cover_image_url: uploaded?.url || null, description: description.trim() || null, status: 'draft',
      });
      if (ie) {
        if (uploaded) await sb.storage.from('etx-site-media').remove([uploaded.path]);
        if (ie.code === '23505') throw new Error('Slug sudah dipakai event lain. Ubah slug.');
        throw ie;
      }
      notify('Event draft berhasil dibuat. Tambahkan kategori tiket, lalu ajukan review.', 'success');
      setTitle(''); setSlug(''); setCity(''); setVenue(''); setAddress(''); setCategory('Musik'); setStart(''); setEnd(''); setDescription(''); setCover(null);
      await loadEvents(selected);
    } catch (err) { notify(err instanceof Error ? err.message : 'Gagal membuat event.', 'error'); }
    finally { setSaving(false); }
  }

  function editEvent(ev: EventRow) {
    setEditingEvent(ev);
    setEventEditForm({ title: ev.title, city: ev.city || '', venue: ev.venue_name || '', address: ev.address || '', category: ev.category || '', description: ev.description || '' });
  }

  async function saveEventEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEvent) return;
    if (!eventEditForm.title.trim()) { notify('Nama event wajib diisi.', 'error'); return; }
    setSaving(true); notify('Memperbarui event…');
    try {
      const sb = createClient();
      // Route through the SECURITY DEFINER content RPC so edits succeed for
      // published / pending_review / completed events too. A direct UPDATE on
      // etx_events is blocked by the etx_event_member_update WITH CHECK, which
      // only permits status in ('draft','pending_review','cancelled','completed').
      const { error } = await sb.rpc('etx_organizer_update_event_content', {
        p_event_id: editingEvent.id,
        p_title: eventEditForm.title,
        p_description: eventEditForm.description,
        p_category: eventEditForm.category,
        p_city: eventEditForm.city,
        p_venue_name: eventEditForm.venue,
        p_address: eventEditForm.address,
      });
      if (error) throw error;
      setEditingEvent(null);
      notify('Detail event berhasil diperbarui.', 'success');
      await loadEvents(selected);
    } catch (err) { notify(err instanceof Error ? err.message : 'Gagal mengedit event.', 'error'); }
    finally { setSaving(false); }
  }

  async function addTicketType(e: React.FormEvent) {
    e.preventDefault();
    if (!ticketForm) return;
    const price = Number(ticketForm.price);
    const quantity = Number(ticketForm.quantity);
    if (!ticketForm.name.trim() || !Number.isFinite(price) || price < 0 || !Number.isInteger(quantity) || quantity < 1) {
      setRowNotice('Nama, harga (≥ 0), dan kuota (bilangan bulat ≥ 1) wajib diisi dengan benar.'); return;
    }
    setRowBusy(ticketForm.eventId); setRowNotice('');
    try {
      const sb = createClient();
      const { error: ie } = await sb.from('etx_ticket_types').insert({
        event_id: ticketForm.eventId, name: ticketForm.name.trim(), price, quantity_total: quantity, currency: 'IDR', is_active: true,
      });
      if (ie) throw ie;
      setTicketForm(null); setRowNotice('Kategori tiket ditambahkan.');
      await loadEvents(selected);
    } catch (err) { setRowNotice(err instanceof Error ? err.message : 'Gagal menambah kategori tiket.'); }
    finally { setRowBusy(''); }
  }

  function editTicketType(t: TicketTypeRow) {
    setEditingTicket(t);
    setTicketEditForm({ name: t.name, price: String(t.price), quantity: String(t.quantity_total) });
  }

  async function saveTicketEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTicket) return;
    const nextPrice = Number(ticketEditForm.price);
    const nextQuantity = Number(ticketEditForm.quantity);
    const minQty = editingTicket.quantity_reserved + editingTicket.quantity_sold;
    if (!ticketEditForm.name.trim() || !Number.isFinite(nextPrice) || nextPrice < 0 || !Number.isInteger(nextQuantity) || nextQuantity < minQty) {
      setRowNotice(`Nama, harga, atau kuota tidak valid. Kuota minimal ${minQty}.`); return;
    }
    setRowBusy(editingTicket.id); setRowNotice('');
    try {
      const sb = createClient();
      const { error } = await sb.from('etx_ticket_types').update({
        name: ticketEditForm.name.trim(), price: nextPrice, quantity_total: nextQuantity, updated_at: new Date().toISOString(),
      }).eq('id', editingTicket.id);
      if (error) throw error;
      setEditingTicket(null); setRowNotice('Kategori tiket diperbarui.');
      await loadEvents(selected);
    } catch (err) { setRowNotice(err instanceof Error ? err.message : 'Gagal mengubah kategori tiket.'); }
    finally { setRowBusy(''); }
  }

  async function toggleTicketType(t: TicketTypeRow) {
    setRowBusy(t.id); setRowNotice('');
    try {
      const sb = createClient();
      const { error } = await sb.from('etx_ticket_types').update({ is_active: !t.is_active, updated_at: new Date().toISOString() }).eq('id', t.id);
      if (error) throw error;
      await loadEvents(selected);
    } catch (err) { setRowNotice(err instanceof Error ? err.message : 'Gagal mengubah status kategori.'); }
    finally { setRowBusy(''); }
  }

  async function deleteTicketType(t: TicketTypeRow) {
    const confirmed = confirm(
      `Hapus kategori tiket "${t.name}"?\n\n` +
      'Jika kategori sudah memiliki riwayat pesanan atau tiket terbit, ' +
      'kategori akan dinonaktifkan agar riwayat transaksi tetap aman.\n\n' +
      'Lanjutkan?'
    );
    if (!confirmed) return;

    setRowBusy(t.id);
    setRowNotice('');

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

      setRowNotice(
        result.message
          || (result.action === 'archived'
            ? 'Kategori dinonaktifkan. Riwayat transaksi tetap aman.'
            : 'Kategori tiket berhasil dihapus.')
      );
      await loadEvents(selected);
    } catch (err) {
      setRowNotice(
        err instanceof Error
          ? err.message
          : 'Gagal memproses penghapusan kategori tiket.'
      );
    } finally {
      setRowBusy('');
    }
  }

  async function submitForReview(eventId: string) {
    setRowBusy(eventId); setRowNotice('');
    try {
      const sb = createClient();
      const { error: ue } = await sb.from('etx_events').update({ status: 'pending_review', updated_at: new Date().toISOString() }).eq('id', eventId);
      if (ue) throw ue;
      setRowNotice('Event diajukan untuk review admin.');
      await loadEvents(selected);
    } catch (err) { setRowNotice(err instanceof Error ? err.message : 'Gagal mengajukan review.'); }
    finally { setRowBusy(''); }
  }

  const active = members.find(m => m.organizer_id === selected);
  const canManage = active?.member_role === 'owner' || active?.member_role === 'manager';
  const noticeColor = noticeKind === 'error' ? 'var(--danger)' : noticeKind === 'success' ? 'var(--success)' : 'var(--navy-500)';
  const rowNoticeColor = rowNotice.toLowerCase().includes('gagal') || rowNotice.toLowerCase().includes('tidak valid') ? 'var(--danger)' : 'var(--success)';

  return (
    <main className="wrap section">
      <div className="section-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <p className="eyebrow" style={{ marginTop: 26 }}>ORGANIZER WORKSPACE</p>
          <h1>Dashboard Organizer</h1>
          <p className="muted">Kelola event, kategori tiket, dan status publikasi.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className="btn secondary" href="/organizer/scanner">Scanner check-in</Link>
          <Link className="btn secondary" href="/organizer/apply">Daftar organizer</Link>
        </div>
      </div>

      {loading ? (
        <div className="skeleton-stack" style={{ marginTop: 16 }}>
          <div className="skeleton-line" style={{ height: 80 }} />
          <div className="skeleton-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))' }}>
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton-card" style={{ height: 200 }} />)}
          </div>
        </div>
      ) : error ? (
        <div className="ls-alert ls-alert-error" role="alert">
          <p>{error}</p>
          {error.includes('login') && <Link href="/login?next=/organizer" className="btn">Masuk →</Link>}
        </div>
      ) : members.length === 0 ? (
        <section className="ls-empty-state">
          <div className="ls-empty-icon">🎪</div>
          <h2>Belum ada akses organizer</h2>
          <p className="muted">Ajukan pendaftaran organizer. Setelah disetujui admin, dashboard ini akan aktif.</p>
          <Link className="btn" href="/organizer/apply">Ajukan sebagai organizer</Link>
        </section>
      ) : (
        <>
          <section className="organizer-section" style={{ marginBottom: 24 }}>
            <p className="eyebrow">ORGANIZER</p>
            <select aria-label="Pilih organisasi" value={selected} onChange={e => void choose(e.target.value)} className="field" style={{ marginTop: 8 }}>
              {members.map(m => <option key={m.organizer_id} value={m.organizer_id}>{m.organizer?.name || m.organizer_id} · {m.member_role}</option>)}
            </select>
            <p className="muted" style={{ marginTop: 8 }}>Status verifikasi: <strong>{active?.organizer?.verification_status || '—'}</strong></p>
          </section>

          {editingEvent && (
            <div className="admin-modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setEditingEvent(null); }}>
              <section className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="edit-event-title">
                <div className="admin-modal-head">
                  <div>
                    <span className="eyebrow">EDIT EVENT</span>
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
                  <div className="admin-modal-actions">
                    <button type="button" className="btn secondary" onClick={() => setEditingEvent(null)}>Batal</button>
                    <button className="btn" disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan perubahan'}</button>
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
                  <label>Total kuota<input required type="number" min={editingTicket.quantity_reserved + editingTicket.quantity_sold} value={ticketEditForm.quantity} onChange={e => setTicketEditForm(f => ({ ...f, quantity: e.target.value }))} /><small>Minimal {editingTicket.quantity_reserved + editingTicket.quantity_sold} tiket.</small></label>
                  <div className="admin-modal-actions">
                    <button type="button" className="btn secondary" onClick={() => setEditingTicket(null)}>Batal</button>
                    <button className="btn" disabled={!!rowBusy}>{rowBusy === editingTicket.id ? 'Menyimpan…' : 'Simpan perubahan'}</button>
                  </div>
                </form>
              </section>
            </div>
          )}

          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', alignItems: 'start' }}>
            {canManage ? (
              <section className="organizer-section">
                <h2>Buat event</h2>
                <p className="muted" style={{ fontSize: 13 }}>Event baru disimpan sebagai draft.</p>
                <form onSubmit={createEvent} className="stack" style={{ marginTop: 14 }}>
                  <input required maxLength={160} value={title} onChange={e => { setTitle(e.target.value); setSlug(slugify(e.target.value)); }} placeholder="Nama event" aria-label="Nama event" className="field" />
                  <input required maxLength={180} value={slug} onChange={e => setSlug(e.target.value)} placeholder="slug-event" aria-label="Slug event" className="field" />
                  <select value={category} onChange={e => setCategory(e.target.value)} aria-label="Kategori event" className="field">
                    {['Musik','Festival','Olahraga','Pameran','Teater','Konferensi','Komunitas','Lainnya'].map(x => <option key={x}>{x}</option>)}
                  </select>
                  <input value={city} onChange={e => setCity(e.target.value)} placeholder="Kota" aria-label="Kota" className="field" />
                  <input value={venue} onChange={e => setVenue(e.target.value)} placeholder="Nama venue / gedung" aria-label="Nama venue" className="field" />
                  <input value={address} onChange={e => setAddress(e.target.value)} placeholder="Alamat lengkap lokasi acara" aria-label="Alamat" className="field" />
                  <label className="muted" style={{ fontSize: 13 }}>Tanggal dan jam mulai<input required type="datetime-local" value={start} onChange={e => setStart(e.target.value)} className="field" /></label>
                  <label className="muted" style={{ fontSize: 13 }}>Tanggal dan jam selesai (opsional)<input type="datetime-local" min={start || undefined} value={end} onChange={e => setEnd(e.target.value)} className="field" /></label>
                  <label className="muted" style={{ fontSize: 13 }}>Banner event (JPG, PNG, WEBP, AVIF · maksimal 5 MB)<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={e => setCover(e.target.files?.[0] || null)} className="field" /></label>
                  {coverPreview && <img src={coverPreview} alt="Preview banner event" style={{ width: '100%', maxHeight: 220, objectFit: 'contain', borderRadius: 'var(--radius)', background: 'var(--surface-3)' }} />}
                  <textarea rows={5} value={description} onChange={e => setDescription(e.target.value)} placeholder="Deskripsi event" aria-label="Deskripsi" className="field" />
                  <button className="btn block" disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan draft event'}</button>
                </form>
                {notice && <p role="status" style={{ color: noticeColor, marginTop: 12, fontWeight: 600 }}>{notice}</p>}
              </section>
            ) : (
              <section className="organizer-section">
                <h2>Akses staf</h2>
                <p className="muted">Peran Anda hanya dapat melakukan check-in. Gunakan halaman Scanner check-in.</p>
                <Link className="btn secondary" href="/organizer/scanner">Buka scanner</Link>
              </section>
            )}

            <section style={{ display: 'grid', gap: 12 }}>
              <h2>Event saya</h2>
              <p className="muted">{events.length} event tercatat</p>
              {rowNotice && <p role="status" style={{ color: rowNoticeColor, fontWeight: 600 }}>{rowNotice}</p>}
              {events.length === 0 ? (
                <div className="ls-empty-state">
                  <strong>Belum ada event</strong>
                  <span className="muted">Buat event draft pertama menggunakan form di samping.</span>
                </div>
              ) : events.map(ev => {
                const types = tickets[ev.id] || [];
                const editable = ev.status === 'draft' || ev.status === 'rejected';
                return (
                  <article className="organizer-event-card" key={ev.id}>
                    {safeImageUrl(ev.cover_image_url) && <img src={safeImageUrl(ev.cover_image_url) || ''} alt={`Banner ${ev.title}`} />}
                    <h3>{ev.title}</h3>
                    <p className="muted">{ev.city || 'Lokasi belum diisi'} · {new Date(ev.start_at).toLocaleString('id-ID')}</p>
                    <span className="admin-status-pill" data-status={ev.status} style={{ marginTop: 6 }}>{STATUS_LABEL[ev.status] || ev.status.toUpperCase()}</span>
                    <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>/{ev.slug}</p>
                    {types.length > 0 ? (
                      <ul className="muted" style={{ fontSize: 13, paddingLeft: 18, marginTop: 10 }}>
                        {types.map(t => (
                          <li key={t.id} style={{ marginBottom: 6 }}>
                            {t.name} — {money(Number(t.price))} · terjual {t.quantity_sold}/{t.quantity_total}{t.is_active ? '' : ' (nonaktif)'}
                            {canManage && editable && (
                              <span style={{ marginLeft: 8 }}>
                                <button type="button" className="btn secondary" style={{ fontSize: 11, padding: '3px 8px', minHeight: 'auto', display: 'inline-flex' }} onClick={() => editTicketType(t)}>Edit</button>
                                <button type="button" className="btn secondary" style={{ fontSize: 11, padding: '3px 8px', minHeight: 'auto', display: 'inline-flex', marginLeft: 4 }} onClick={() => void toggleTicketType(t)}>{t.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                                <button type="button" className="btn admin-danger" style={{ fontSize: 11, padding: '3px 8px', minHeight: 'auto', display: 'inline-flex', marginLeft: 4 }} disabled={!!rowBusy} onClick={() => void deleteTicketType(t)}>Hapus</button>
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted" style={{ fontSize: 13 }}>Belum ada kategori tiket.</p>
                    )}
                    {canManage && ticketForm?.eventId === ev.id ? (
                      <form onSubmit={addTicketType} className="stack" style={{ marginTop: 10 }}>
                        <input required maxLength={80} placeholder="Nama kategori (mis. Regular)" aria-label="Nama kategori" value={ticketForm.name} onChange={e => setTicketForm({ ...ticketForm, name: e.target.value })} className="field" />
                        <input required type="number" min={0} step={1000} placeholder="Harga (Rp)" aria-label="Harga" value={ticketForm.price} onChange={e => setTicketForm({ ...ticketForm, price: e.target.value })} className="field" />
                        <input required type="number" min={1} step={1} placeholder="Kuota" aria-label="Kuota" value={ticketForm.quantity} onChange={e => setTicketForm({ ...ticketForm, quantity: e.target.value })} className="field" />
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button className="btn" disabled={rowBusy === ev.id}>Simpan tiket</button>
                          <button type="button" className="btn secondary" onClick={() => setTicketForm(null)}>Batal</button>
                        </div>
                      </form>
                    ) : canManage && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                        <button className="btn secondary" onClick={() => { setRowNotice(''); setTicketForm({ eventId: ev.id, name: '', price: '', quantity: '' }); }}>+ Kategori tiket</button>
                        {(editable || ev.status === 'published') && <button className="btn secondary" onClick={() => editEvent(ev)}>Edit event</button>}
                        {editable && <button className="btn" disabled={rowBusy === ev.id || types.length === 0} title={types.length === 0 ? 'Tambahkan minimal satu kategori tiket' : undefined} onClick={() => void submitForReview(ev.id)}>{rowBusy === ev.id ? 'Memproses…' : 'Ajukan review'}</button>}
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          </div>
        </>
      )}
      <p style={{ marginTop: 24 }}>
        <Link href="/dashboard" className="back-link">← Kembali ke dashboard</Link>
      </p>
    </main>
  );
}
