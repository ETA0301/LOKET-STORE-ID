import type { MetadataRoute } from 'next';
import { createClient } from '@/lib/supabase-server';

export const revalidate = 3600; // refresh sitemap hourly

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://loket.store';
  const now = new Date().toISOString();

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${siteUrl}/`, lastModified: now, changeFrequency: 'daily', priority: 1 },
    { url: `${siteUrl}/events`, lastModified: now, changeFrequency: 'hourly', priority: 0.9 },
    { url: `${siteUrl}/login`, lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${siteUrl}/register`, lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${siteUrl}/organizer/apply`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
  ];

  let eventRoutes: MetadataRoute.Sitemap = [];
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from('etx_events')
      .select('slug,updated_at')
      .eq('status', 'published')
      .order('updated_at', { ascending: false })
      .limit(200);
    eventRoutes = (data || []).map((e) => ({
      url: `${siteUrl}/events/${e.slug}`,
      lastModified: e.updated_at || now,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    }));
  } catch {
    // Supabase not configured yet — return only static routes.
  }

  return [...staticRoutes, ...eventRoutes];
}
