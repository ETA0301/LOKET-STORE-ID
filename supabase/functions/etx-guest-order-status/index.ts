import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    ...cors,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, max-age=0',
    Pragma: 'no-cache',
  },
});

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) return reply({ error: 'STATUS_CONFIGURATION_MISSING' }, 503);

  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply({ error: 'INVALID_STATUS_REQUEST' }, 400);
    }

    const input = body as Record<string, unknown>;
    const orderNumber = input.order_number;
    const accessToken = input.access_token;
    if (
      typeof orderNumber !== 'string' || !/^ETX-[A-Z0-9]{12}$/.test(orderNumber) ||
      typeof accessToken !== 'string' || !/^[a-f0-9]{64}$/i.test(accessToken)
    ) {
      return reply({ error: 'INVALID_ORDER_ACCESS' }, 400);
    }

    // Only the SHA-256 digest is used for lookup; the raw guest credential is never stored or logged.
    const accessTokenHash = await sha256(accessToken.toLowerCase());
    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: order, error: orderError } = await admin
      .from('etx_orders')
      .select('id,order_number,status,total_amount,currency,expires_at')
      .eq('order_number', orderNumber)
      .eq('guest_access_token_hash', accessTokenHash)
      .maybeSingle();

    if (orderError) {
      console.error('Guest order status lookup failed', orderError.message);
      return reply({ error: 'ORDER_STATUS_UNAVAILABLE' }, 500);
    }
    // Return the same response for unknown order numbers and invalid tokens.
    if (!order) return reply({ error: 'ORDER_ACCESS_DENIED' }, 404);

    let tickets: Array<{ ticket_code: string; status: string; ticket_name: string }> = [];
    if (order.status === 'paid') {
      const { data: issuedTickets, error: ticketError } = await admin
        .from('etx_issued_tickets')
        .select('ticket_code,status,order_item:etx_order_items!inner(ticket_name)')
        .eq('order_item.order_id', order.id)
        .order('created_at', { ascending: true });

      if (ticketError) {
        console.error('Guest issued-ticket lookup failed', ticketError.message);
        return reply({ error: 'TICKET_STATUS_UNAVAILABLE' }, 500);
      }

      tickets = (issuedTickets || []).map((ticket) => {
        const item = ticket.order_item as unknown as { ticket_name?: string } | null;
        return {
          ticket_code: ticket.ticket_code,
          status: ticket.status,
          ticket_name: item?.ticket_name || 'Tiket',
        };
      });
    }

    return reply({
      success: true,
      order: {
        order_number: order.order_number,
        status: order.status,
        total_amount: order.total_amount,
        currency: order.currency,
        expires_at: order.expires_at,
      },
      tickets,
    });
  } catch (error) {
    console.error('etx-guest-order-status failed', error);
    return reply({ error: 'INTERNAL_SERVER_ERROR' }, 500);
  }
});
