'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase-browser';

function Icon({ name }: { name: 'home' | 'compass' | 'ticket' | 'user' | 'search' | 'menu' | 'logout' | 'plus' }) {
  const common = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (name === 'home') return <svg {...common}><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2h-4v-9H9v9H5a2 2 0 0 1-2-2z" /></svg>;
  if (name === 'compass') return <svg {...common}><circle cx="12" cy="12" r="10" /><path d="m16.2 7.8-2.1 6.3-6.3 2.1 2.1-6.3z" /></svg>;
  if (name === 'ticket') return <svg {...common}><path d="M3 9a2.5 2.5 0 0 1 0 6v2a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 17v-2a2.5 2.5 0 0 1 0-6V7a1.5 1.5 0 0 0-1.5-1.5h-15A1.5 1.5 0 0 0 3 7z" /><path d="M14 6v12" strokeDasharray="2.2 2.2" /></svg>;
  if (name === 'user') return <svg {...common}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>;
  if (name === 'search') return <svg {...common}><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>;
  if (name === 'plus') return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
  if (name === 'logout') return <svg {...common}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>;
  return <svg {...common}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
}

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    const sb = createClient();

    async function refreshProfile(u: User | null) {
      if (!active) return;
      setUser(u);
      if (!u) { setIsAdmin(false); return; }
      try {
        const { data } = await sb.from('etx_profiles').select('platform_role').eq('id', u.id).maybeSingle();
        if (!active) return;
        setIsAdmin(data?.platform_role === 'admin');
      } catch {
        if (active) setIsAdmin(false);
      }
    }

    sb.auth.getUser().then(({ data: { user } }) => refreshProfile(user)).catch(() => { /* env not configured */ });
    const { data: { subscription } } = sb.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      void refreshProfile(session?.user ?? null);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  async function signOut() {
    setMenuOpen(false);
    try {
      const sb = createClient();
      await sb.auth.signOut();
    } finally {
      setUser(null);
      setIsAdmin(false);
      router.push('/');
      router.refresh();
    }
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    setSearchOpen(false);
    setMenuOpen(false);
    router.push(query ? `/events?search=${encodeURIComponent(query)}` : '/events');
  }

  const active = pathname === '/' ? 'home' : pathname.startsWith('/events') ? 'explore' : pathname.startsWith('/my-tickets') ? 'tickets' : '';
  const profileActive = pathname.startsWith('/dashboard') || pathname.startsWith('/login') || pathname.startsWith('/register');

  return <>
    <header className="site-header">
      <div className="site-header-inner">
        <Link className="site-logo" href="/" aria-label="LOKET STORE — Beranda">
          <span className="site-logo-icon"><img src="/logo.svg" alt="" width="72" height="48" /></span>
          <span className="site-brand-name"><strong>LOKET</strong><em>STORE</em></span>
        </Link>
        <nav className="desktop-nav" aria-label="Navigasi utama">
          <Link className={active === 'home' ? 'active' : ''} href="/">Beranda</Link>
          <Link className={active === 'explore' ? 'active' : ''} href="/events">Jelajah Event</Link>
          <Link className={active === 'tickets' ? 'active' : ''} href="/my-tickets">Tiket Saya</Link>
          {user && <Link href="/organizer" className={pathname.startsWith('/organizer') ? 'active' : ''}>Dashboard EO</Link>}
          {isAdmin && <Link href="/admin" className={pathname.startsWith('/admin') ? 'active' : ''}>Super Admin</Link>}
        </nav>
        <div className="site-header-actions">
          <span className="site-language" aria-label="Bahasa Indonesia"><span aria-hidden="true">🇮🇩</span><span>ID</span></span>
          <button className="site-icon-button" type="button" aria-label={searchOpen ? 'Tutup pencarian' : 'Cari event'} aria-expanded={searchOpen} onClick={() => { setSearchOpen(value => !value); setMenuOpen(false); }}><Icon name="search" /></button>
          {user ? (
            <Link href="/dashboard" className="site-account-chip" aria-label={`Akun: ${user.email}`}>
              <span className="site-account-avatar" aria-hidden="true">{(user.email || 'U').charAt(0).toUpperCase()}</span>
              <span className="site-account-text">Akun</span>
            </Link>
          ) : (
            <Link href="/login" className="site-login-button">Masuk</Link>
          )}
          <div className="site-menu-wrap">
            <button className="site-icon-button site-menu-button" type="button" aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'} aria-expanded={menuOpen} aria-controls="site-menu-dropdown" onClick={() => { setMenuOpen(value => !value); setSearchOpen(false); }}><Icon name="menu" /></button>
            {menuOpen && <nav className="site-dropdown" id="site-menu-dropdown" aria-label="Menu akun">
              <Link href="/dashboard" onClick={() => setMenuOpen(false)}>Profil Saya</Link>
              <Link href="/organizer" onClick={() => setMenuOpen(false)}>Dashboard Organizer</Link>
              <Link href="/organizer/apply" onClick={() => setMenuOpen(false)}>Daftar sebagai Organizer</Link>
              {isAdmin && <Link href="/admin" onClick={() => setMenuOpen(false)}>Super Admin</Link>}
              {user ? (
                <button type="button" className="site-dropdown-logout" onClick={() => void signOut()}>
                  <Icon name="logout" /> Keluar
                </button>
              ) : (
                <>
                  <Link href="/login" onClick={() => setMenuOpen(false)}>Masuk</Link>
                  <Link href="/register" onClick={() => setMenuOpen(false)}>Buat Akun</Link>
                </>
              )}
            </nav>}
          </div>
        </div>
      </div>
      {searchOpen && <div className="site-searchbar"><form role="search" onSubmit={submitSearch}><input autoFocus type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Cari nama event, kategori, atau kota..." aria-label="Cari nama event, kategori, atau kota"/><button type="submit" aria-label="Tampilkan hasil pencarian"><Icon name="search" /></button></form></div>}
    </header>
    <nav className="site-bottomnav" aria-label="Navigasi utama mobile">
      <Link className={active === 'home' ? 'site-bottom-link active' : 'site-bottom-link'} href="/" aria-current={active === 'home' ? 'page' : undefined}><Icon name="home" />Beranda</Link>
      <Link className={active === 'explore' ? 'site-bottom-link active' : 'site-bottom-link'} href="/events" aria-current={active === 'explore' ? 'page' : undefined}><Icon name="compass" />Jelajah</Link>
      <Link className={active === 'tickets' ? 'site-bottom-link active' : 'site-bottom-link'} href="/my-tickets" aria-current={active === 'tickets' ? 'page' : undefined}><Icon name="ticket" />Tiket</Link>
      <Link className={profileActive ? 'site-bottom-link active' : 'site-bottom-link'} href={user ? '/dashboard' : '/login'} aria-current={profileActive ? 'page' : undefined}><Icon name="user" />{user ? 'Profil' : 'Masuk'}</Link>
    </nav>
  </>;
}
