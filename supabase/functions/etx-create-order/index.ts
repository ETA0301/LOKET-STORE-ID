import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (value: string) => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const serverKey = Deno.env.get('MIDTRANS_SERVER_KEY');
  const isProduction = Deno.env.get('MIDTRANS_IS_PRODUCTION') === 'true';
  const siteUrl = Deno.env.get('LOKET_STORE_SITE_URL') || Deno.env.get('ETATIX_SITE_URL');
  if (!supabaseUrl || !serviceRoleKey || !serverKey || !siteUrl) return reply({ error: 'PAYMENT_CONFIGURATION_MISSING' }, 503);

  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'INVALID_ORDER_INPUT' }, 400);
    const input = body as Record<string, unknown>;
    const rawItems = input.items;
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 20) return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);
    const items: Array<{ ticket_type_id: string; quantity: number }> = [];
    const seen = new Set<string>();
    let totalQuantity = 0;
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);
      const row = raw as Record<string, unknown>;
      const id = row.ticket_type_id;
      const quantity = Number(row.quantity);
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20 || seen.has(id)) {
        return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);
      }
      seen.add(id); totalQuantity += quantity; items.push({ ticket_type_id: id, quantity });
    }
    if (totalQuantity > 20) return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);

    const validIdentity = ['KTP', 'SIM', 'PASPOR', 'KARTU_PELAJAR', 'LAINNYA'];
    if (typeof input.buyer_name !== 'string' || input.buyer_name.trim().length < 2 || input.buyer_name.trim().length > 100 ||
      typeof input.buyer_email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.buyer_email.trim()) || input.buyer_email.length > 254 ||
      typeof input.buyer_identity_type !== 'string' || !validIdentity.includes(input.buyer_identity_type) ||
      typeof input.buyer_identity_number !== 'string' || input.buyer_identity_number.trim().length < 4 || input.buyer_identity_number.length > 64 ||
      typeof input.buyer_whatsapp !== 'string' || input.buyer_whatsapp.replace(/\D/g, '').length < 9 || input.buyer_whatsapp.length > 24 ||
      typeof input.buyer_address !== 'string' || input.buyer_address.trim().length < 8 || input.buyer_address.length > 500) {
      return reply({ error: 'INVALID_BUYER_DETAILS' }, 400);
    }

    // A random 256-bit credential grants access to this guest order; only its SHA-256 hash is stored.
    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const guestAccessToken = toHex(tokenBytes);
    const guestAccessTokenHash = await sha256(guestAccessToken);
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: created, error: orderError } = await admin.rpc('etx_create_guest_order_multi', {
      p_items: items,
      p_buyer_name: input.buyer_name.trim(),
      p_buyer_email: input.buyer_email.trim().toLowerCase(),
      p_buyer_identity_type: input.buyer_identity_type,
      p_buyer_identity_number: input.buyer_identity_number.trim(),
      p_buyer_whatsapp: input.buyer_whatsapp.trim(),
      p_buyer_address: input.buyer_address.trim(),
      p_guest_access_token_hash: guestAccessTokenHash,
    });
    if (orderError) {
      console.error('Guest order RPC failed', orderError.message);
      return reply({ error: orderError.message }, 400);
    }
    const order = created?.[0];
    if (!order?.order_id || !order?.order_number) return reply({ error: 'ORDER_CREATION_FAILED' }, 500);
    const grossAmount = Math.round(Number(order.amount));
    if (!Number.isSafeInteger(grossAmount) || grossAmount < 1) {
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'INVALID_ORDER_AMOUNT' }, 400);
    }

    const endpoint = isProduction ? 'https://app.midtrans.com/snap/v1/transactions' : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
    const resultUrl = new URL('/payment/result', siteUrl);
    resultUrl.searchParams.set('order', order.order_number);
    resultUrl.searchParams.set('access', guestAccessToken);
    const midtransResponse = await fetch(endpoint, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`${serverKey}:`)}` },
      body: JSON.stringify({
        transaction_details: { order_id: order.order_number, gross_amount: grossAmount },
        customer_details: {
          first_name: input.buyer_name.trim().slice(0, 50),
          email: input.buyer_email.trim().toLowerCase().slice(0, 100),
          phone: input.buyer_whatsapp.trim().slice(0, 20),
          billing_address: { address: input.buyer_address.trim().slice(0, 200) },
        },
        callbacks: { finish: resultUrl.toString() },
        expiry: { unit: 'minute', duration: 15 },
      }),
    });
    const snap = await midtransResponse.json();
    if (!midtransResponse.ok || !snap?.token || !snap?.redirect_url) {
      console.error('Midtrans create transaction failed', midtransResponse.status, JSON.stringify(snap));
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'MIDTRANS_CREATE_TRANSACTION_FAILED' }, 502);
    }
    const { error: paymentError } = await admin.from('etx_payments').insert({
      order_id: order.order_id, provider: 'midtrans', provider_reference: order.order_number,
      amount: grossAmount, status: 'pending', snap_token: snap.token, redirect_url: snap.redirect_url, raw_response: snap,
    });
    if (paymentError) {
      console.error('etx_payments insert failed', paymentError.message);
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'PAYMENT_RECORD_FAILED' }, 500);
    }
    return reply({
      success: true,
      order: { id: order.order_id, number: order.order_number, amount: grossAmount, expires_at: order.expires_at },
      payment: { provider: 'midtrans', token: snap.token, redirect_url: snap.redirect_url },
      guest_access: { token: guestAccessToken },
    }, 201);
  } catch (error) {
    console.error('etx-create-order failed', error);
    return reply({ error: 'INTERNAL_SERVER_ERROR' }, 500);
  }
});
