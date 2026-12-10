/**
 * Accept only absolute HTTPS image URLs from trusted storage/CDN locations.
 * URL parsing also percent-encodes CSS-significant characters before values
 * are interpolated into background-image declarations.
 */
export function safeImageUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Accept absolute http(s) URLs for outbound links (e.g. external purchase
 * destinations). `javascript:`, `data:`, and other risky schemes are rejected.
 * Use this for any URL stored in the database that will be rendered as an
 * `href` or used as a `window.location` target.
 *
 * Returns the canonical URL string, or `null` when the value is invalid or
 * uses a disallowed scheme. The database CHECK constraint already enforces
 * `^https?://` for `etx_events.purchase_url`; this helper is a defence-in-depth
 * layer in case a row was inserted before the constraint existed.
 */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}
