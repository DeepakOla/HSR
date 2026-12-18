import type { APIRoute } from 'astro';
import { requireOwnerOnly } from '../../../lib/auth';
import { validateOrigin } from '../../../lib/security';
import { getRuntimeEnv } from '../../../lib/runtime-env';

export const POST: APIRoute = async ({ request, locals }) => {
  const env = getRuntimeEnv(locals);

  const originError = validateOrigin(request);
  if (originError) return originError;

  const auth = await requireOwnerOnly(request, env);
  if (!auth.ok) return auth.response;
  if (env.HSR_ENVIRONMENT !== 'preview') return new Response('Preview only', { status: 403 });

  try {
    const [allocationsResult, bookingsResult] = await env.DB.batch([
      env.DB.prepare(`DELETE FROM booking_slot_allocations WHERE booking_id IN
        (SELECT id FROM bookings WHERE reservation_state = 'HELD')`),
      env.DB.prepare("UPDATE bookings SET reservation_state = 'CANCELLED' WHERE reservation_state = 'HELD'"),
      env.DB.prepare(`INSERT INTO booking_audit_events
        (booking_id, event_type, actor_type, actor_id, event_payload_json)
        VALUES (NULL, 'PREVIEW_TEST_RESET', 'STAFF', ?, ?)`)
        .bind(String(auth.staff.id), JSON.stringify({timestamp: new Date().toISOString()})),
    ]);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Preview test bookings and active holds have been reset.',
        allocationsCleared: allocationsResult.meta.changes,
        bookingsCancelled: bookingsResult.meta.changes,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }
    );
  } catch {
    console.error('[reset-test-data] Failed to reset test data');
    return new Response(
      JSON.stringify({
        ok: false,
        error: {
          code: 'RESET_FAILED',
          message: 'Failed to reset test data.',
        },
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }
    );
  }
};
