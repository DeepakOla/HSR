import type { APIRoute } from 'astro';
import { getDb, getBusinessSettings } from '../../../../lib/db';
import { generateUpiSvgQr } from '../../../../lib/zero-cost-upi';

export const GET: APIRoute = async ({ params, locals }) => {
  const groupRef = params.groupRef;
  if (!groupRef) {
    return new Response('Missing booking reference', {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const db = getDb({ locals } as any);
  const settings = await getBusinessSettings(db);

  const group = await db.prepare(
    `SELECT id, group_reference, advance_amount_paise 
     FROM booking_groups 
     WHERE group_reference = ? OR id = ?`
  ).bind(groupRef, groupRef).first<{ id: string; group_reference: string; advance_amount_paise: number }>().catch(() => null);

  let amountPaise = Number(group?.advance_amount_paise ?? 0);
  if (amountPaise <= 0) {
    const bk = await db.prepare(
      `SELECT advance_paise_snapshot AS amountPaise
       FROM bookings
       WHERE booking_code = ? OR CAST(id AS TEXT) = ?
       LIMIT 1`
    ).bind(groupRef, groupRef).first<{ amountPaise: number | null }>().catch(() => null);
    if (bk?.amountPaise && Number(bk.amountPaise) > 0) {
      amountPaise = Number(bk.amountPaise);
    } else {
      const sb = await db.prepare(
        `SELECT platform_fee_inr * 100 AS amountPaise
         FROM station_bookings
         WHERE id = ?
         LIMIT 1`
      ).bind(groupRef).first<{ amountPaise: number | null }>().catch(() => null);
      if (sb?.amountPaise && Number(sb.amountPaise) > 0) {
        amountPaise = Number(sb.amountPaise);
      }
    }
  }
  const rawVpa = settings.vpa_id?.trim() || '';
  const rawPayee = settings.vpa_payee_name?.trim() || '';
  if (!rawVpa || rawVpa === 'SETUP_REQUIRED' || !rawPayee || rawPayee === 'SETUP_REQUIRED') {
    return new Response('Online UPI payment is not configured', {
      status: 422,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
    return new Response('No positive UPI advance required for this booking', {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  const payeeVpa = rawVpa;
  const payeeName = rawPayee;

  const svg = generateUpiSvgQr({
    payeeVpa,
    payeeName,
    amountPaise,
    transactionRef: groupRef,
    note: `CNG Test Advance ${groupRef}`
  });

  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'no-store'
    }
  });
};
