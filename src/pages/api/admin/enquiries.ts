import { alertOps } from '../../../lib/telegram-ops';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { requireRole } from '../../../lib/auth';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { generateEnquiryRefCode, hashMobileSha256, normalizeIndianMobileDigits } from '../../../lib/crm-refs';
import { getDb, queryAll } from '../../../lib/db';
import { enquiryScope } from '../../../lib/operations-scope';
import { getRuntimeEnv, isIsolatedTestMode } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizePhoneIndian } from '../../../lib/utils';

const postSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CREATE_MANUAL'),
    source: z
      .enum(['PHONE_CALL', 'WHATSAPP_INBOUND', 'WEB_CALLBACK', 'PRELAUNCH_HUB', 'STATION_SUGGESTION'])
      .default('PHONE_CALL'),
    stationId: z.string().trim().min(2).max(64).optional().nullable(),
    areaTown: z.string().trim().max(120).optional().nullable(),
    customerName: z.string().trim().max(120).optional().nullable(),
    customerMobile: z.string().trim().min(10).max(20),
    vehicleClass: z.enum(['CAR', 'TRUCK_BUS', 'AUTO', 'LCV', 'TRUCK', 'BUS', 'FLEET']).default('CAR'),
    cylinderCount: z.number().int().min(1).max(12).optional().nullable(),
    followUpAt: z.string().trim().max(40).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  }),
  z.object({
    action: z.literal('UPDATE_STATUS'),
    id: z.string().trim().min(4).max(80),
    status: z.enum(['NEW', 'CONTACTED', 'BOOKED', 'LOST']),
    stationId: z.string().trim().min(2).max(64).optional().nullable(),
    assignedTo: z.string().trim().max(120).optional().nullable(),
    followUpAt: z.string().trim().max(40).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
  }),
  z.object({
    action: z.literal('ERASE_MOBILE'),
    mobile: z.string().trim().min(10).max(20),
    reason: z.string().trim().min(3).max(240).default('Customer DPDP erasure request'),
  }),
]);

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;
  if (auth.staff.accountScope === 'PARTNER') {
    return errorResponse('Forbidden: HSR internal CRM access only.', 403, 'FORBIDDEN');
  }

  const db = getDb({ locals } as any);
  const window = z.enum(['today','7d','30d','all']).safeParse(url.searchParams.get('window') ?? '7d');
  if (!window.success) return errorResponse('Invalid demand window', 400);
  const day = 86400000;
  const offset = 330 * 60000;
  const tomorrow = (Math.floor((Date.now() + offset) / day) + 1) * day - offset;
  const days = { today: 1, '7d': 7, '30d': 30, all: 0 }[window.data];
  const start = days ? new Date(tomorrow - days * day).toISOString().replace('.000Z','Z') : '';
  const end = new Date(tomorrow).toISOString().replace('.000Z','Z');
  const statusFilter = (url.searchParams.get('status') || '').trim().toUpperCase();
  const stationFilter = (url.searchParams.get('stationId') || '').trim();
  const qFilter = (url.searchParams.get('q') || '').trim();
  const plant = url.searchParams.get('workspace') === 'plant';
  if (plant && auth.staff.role !== 'OWNER') return errorResponse('Forbidden', 403, 'FORBIDDEN');
  const includeTest = isIsolatedTestMode(env);
  const date = url.searchParams.get('date');
  if (date && !z.iso.date().safeParse(date).success) return errorResponse('Invalid date', 400);
  const page = Number(url.searchParams.get('page') || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return errorResponse('Invalid page', 400);
  const testStationExclusion = includeTest
    ? ''
    : "AND LOWER(id) NOT LIKE 'e2e-%' AND LOWER(name) NOT LIKE 'e2e %'";
  // Unconditionally exclude synthetic E2E fixture stations from the demand leaderboard
  // even when E2E_TEST_MODE=1 so screenshots and reports show only real stations.
  const testLeaderboardExclusion =
    "AND LOWER(s.id) NOT LIKE 'e2e-%' AND LOWER(s.name) NOT LIKE 'e2e %'";

  const where = [enquiryScope(plant, includeTest)];
  const binds: unknown[] = [];
  if (date) {
    // Narrow on the status/created_at index, then handle mixed ISO and SQLite UTC times exactly.
    where.push("e.status IN ('NEW','CONTACTED','BOOKED','LOST') AND e.created_at >= date(?, '-1 day') AND e.created_at < date(?, '+1 day') AND date(e.created_at, '+330 minutes') = ?");
    binds.push(date, date, date);
  }
  if (statusFilter && ['NEW', 'CONTACTED', 'BOOKED', 'LOST'].includes(statusFilter)) {
    where.push('e.status = ?');
    binds.push(statusFilter);
  }
  if (stationFilter) {
    where.push('e.station_id = ?');
    binds.push(stationFilter);
  }
  if (qFilter) {
    const like = `%${qFilter}%`;
    where.push('(e.ref_code LIKE ? OR COALESCE(e.customer_name, \'\') LIKE ? OR e.customer_mobile LIKE ? OR COALESCE(e.area_town, \'\') LIKE ?)');
    binds.push(like, like, like, like);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const result = await Promise.all([
    db.prepare(`SELECT count(*) total, count(CASE WHEN e.status='NEW' THEN 1 END) newCount,
        count(CASE WHEN e.status='CONTACTED' THEN 1 END) contactedCount,
        count(CASE WHEN e.status='BOOKED' THEN 1 END) bookedCount,
        count(CASE WHEN e.status='LOST' THEN 1 END) lostCount
      FROM enquiries e ${whereSql}`).bind(...binds).first(),
    queryAll<any>(
      db,
      `SELECT e.*, s.name AS station_name, s.city_or_hub AS station_city
       FROM enquiries e
       LEFT JOIN stations s ON s.id = e.station_id
       ${whereSql}
       ORDER BY CASE e.status WHEN 'NEW' THEN 0 WHEN 'CONTACTED' THEN 1 WHEN 'BOOKED' THEN 2 ELSE 3 END,
                e.created_at DESC, e.id
       LIMIT 200 OFFSET ?`,
      [...binds, (page - 1) * 200]
    ),
    plant ? [] : queryAll<any>(
      db,
      `SELECT id, name, city_or_hub, district, onboarding_status
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
         ${testStationExclusion}
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END, name ASC`
    ),
    plant ? [] : queryAll<any>(
      db,
      `WITH listed AS MATERIALIZED (
         SELECT s.id, s.name, s.city_or_hub, s.district, s.onboarding_status
         FROM stations s
         WHERE s.onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
           AND s.id <> 'hsr-primary' ${testLeaderboardExclusion}
       ), clicks AS (
         SELECT station_id, COUNT(*) AS total, MAX(created_at) AS last_click,
           COUNT(CASE WHEN channel='BOOK_NOW' THEN 1 END) AS book_clicks,
           COUNT(CASE WHEN channel='WHATSAPP' THEN 1 END) AS whatsapp_clicks,
           COUNT(CASE WHEN channel='CALL' THEN 1 END) AS call_clicks,
           COUNT(CASE WHEN channel='DIRECTIONS' THEN 1 END) AS directions_clicks
         FROM station_outbound_events WHERE station_id IN (SELECT id FROM listed) AND created_at >= ? AND created_at < ?
         GROUP BY station_id
       ), scores AS MATERIALIZED (
         SELECT s.id AS station_id, s.name AS station_name, s.city_or_hub, s.district, s.onboarding_status,
           (SELECT COUNT(*) FROM enquiries e WHERE e.station_id = s.id AND ${enquiryScope(false, includeTest)}) AS enquiries_count,
           (SELECT COUNT(*) FROM station_bookings sb WHERE sb.station_id = s.id AND sb.status IN ('CHECKED_IN', 'COMPLETED')) AS arrived_checkins
         FROM listed s
       )
       SELECT scores.*, COALESCE(total,0) AS taps, last_click, COALESCE(book_clicks,0) AS book_clicks, COALESCE(whatsapp_clicks,0) AS whatsapp_clicks, COALESCE(call_clicks,0) AS call_clicks,
              COALESCE(directions_clicks,0) AS directions_clicks
       FROM scores LEFT JOIN clicks USING(station_id)
       ORDER BY taps DESC, last_click DESC, station_name ASC
       LIMIT 50`, [start, end]
    ),
  ]).catch(() => null);
  if (!result?.[0]) return errorResponse('Enquiries unavailable', 503, 'CRM_UNAVAILABLE');
  const [summary, enquiries, stations, leaderboardRows] = result;
  const counts = { ...summary, arrivedCheckinsTotal: leaderboardRows.reduce((sum, r) => sum + Number(r.arrived_checkins || 0), 0) };

  return jsonResponse({ enquiries, stations, leaderboard: leaderboardRows, demandWindow: window.data, counts });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;
  if (auth.staff.accountScope === 'PARTNER') {
    return errorResponse('Forbidden: HSR internal CRM access only.', 403, 'FORBIDDEN');
  }

  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return errorResponse('Invalid CRM request payload', 400, 'VALIDATION_ERROR');
  }

  const db = getDb({ locals } as any);
  const ipAddress = extractAuditIp(request);
  const d = parsed.data;

  const plant = new URL(request.url).searchParams.get('workspace') === 'plant';
  if (plant && auth.staff.role !== 'OWNER') return errorResponse('Forbidden', 403, 'FORBIDDEN');
  if (d.action !== 'ERASE_MOBILE' && (d.stationId === 'hsr-primary' || (plant && d.stationId))) {
    return errorResponse('Station outside workspace', 403, 'FORBIDDEN');
  }
  if (d.action === 'CREATE_MANUAL') {
    if (plant || d.source === 'PRELAUNCH_HUB') return errorResponse('Use the prelaunch form', 400);
    let mobileE164: string;
    try {
      mobileE164 = normalizePhoneIndian(d.customerMobile);
    } catch {
      return errorResponse('Please enter a valid 10-digit Indian mobile number.', 400, 'INVALID_PHONE');
    }

    const mobileHash = await hashMobileSha256(mobileE164);
    let suppressed;
    try {
      suppressed = await db.prepare('SELECT 1 FROM erasure_suppressions WHERE mobile_sha256 = ?')
        .bind(mobileHash).first();
    } catch {
      return errorResponse('Could not verify contact preferences. Try again later.', 503, 'CRM_UNAVAILABLE');
    }
    if (suppressed) {
      return errorResponse(
        'This mobile number is under a DPDP erasure suppression record and cannot be logged without fresh customer consent.',
        409,
        'DPDP_SUPPRESSED'
      );
    }

    const id = `enq_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const refCode = generateEnquiryRefCode();
    await db.batch([
      db
        .prepare(
          `INSERT INTO enquiries (
            id, ref_code, source, station_id, area_town, customer_name, customer_mobile,
            vehicle_class, cylinder_count, status, assigned_to, follow_up_at, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?, ?)`
        )
        .bind(
          id,
          refCode,
          d.source,
          d.stationId || null,
          d.areaTown || null,
          d.customerName || null,
          mobileE164,
          d.vehicleClass,
          d.cylinderCount ?? null,
          auth.staff.email,
          d.followUpAt || null,
          d.notes || null
        ),
      prepareAuditLogStatement(db, {
        actorType: auth.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
        actorId: String(auth.staff.id),
        actionName: 'ADMIN_ENQUIRY_CREATED',
        entityTable: 'enquiries',
        entityId: id,
        after: {
          refCode,
          source: d.source,
          stationId: d.stationId || null,
          vehicleClass: d.vehicleClass,
          mobileSuffix: mobileE164.slice(-4),
        },
        ipAddress,
      }),
    ]);

    if (!plant) alertOps(env, locals.cfContext, 'enquiry', d.stationId);
    return jsonResponse({ created: true, id, refCode, status: 'NEW' }, 201);
  }

  if (d.action === 'UPDATE_STATUS') {
    const existing = await db.prepare(`SELECT * FROM enquiries e WHERE id = ? AND ${enquiryScope(plant, isIsolatedTestMode(env))}`).bind(d.id).first<any>();
    if (!existing) {
      return errorResponse('Enquiry not found', 404, 'NOT_FOUND');
    }

    await db.batch([
      db
        .prepare(
          `UPDATE enquiries AS e
           SET status = ?,
               station_id = COALESCE(?, station_id),
               assigned_to = COALESCE(?, assigned_to),
               follow_up_at = COALESCE(?, follow_up_at),
               notes = COALESCE(?, notes),
               updated_at = datetime('now')
           WHERE id = ? AND ${enquiryScope(plant, isIsolatedTestMode(env))}`
        )
        .bind(
          d.status,
          d.stationId ?? null,
          d.assignedTo ?? null,
          d.followUpAt ?? null,
          d.notes ?? null,
          d.id
        ),
      prepareAuditLogStatement(db, {
        actorType: auth.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
        actorId: String(auth.staff.id),
        actionName: 'ADMIN_ENQUIRY_UPDATED',
        entityTable: 'enquiries',
        entityId: d.id,
        before: { status: existing.status, stationId: existing.station_id },
        after: { status: d.status, stationId: d.stationId ?? existing.station_id },
        ipAddress,
      }),
    ]);

    return jsonResponse({ updated: true, id: d.id, status: d.status });
  }

  if (auth.staff.role !== 'OWNER') {
    return errorResponse('Only Owner/Admin can execute DPDP erasure requests.', 403, 'OWNER_REQUIRED');
  }

  const tenDigits = normalizeIndianMobileDigits(d.mobile);
  if (!/^[6-9]\d{9}$/.test(tenDigits)) {
    return errorResponse('Please enter a valid 10-digit Indian mobile number to erase.', 400, 'INVALID_PHONE');
  }
  const e164 = `+91${tenDigits}`;
  const mobileHash = await hashMobileSha256(tenDigits);

  await db.batch([
    db
      .prepare(
        `INSERT INTO erasure_suppressions (mobile_sha256, reason, suppressed_by)
         VALUES (?, ?, ?)
         ON CONFLICT(mobile_sha256) DO UPDATE SET
           reason = excluded.reason,
           suppressed_by = excluded.suppressed_by`
      )
      .bind(mobileHash, d.reason, auth.staff.email),
    db
      .prepare(
        `UPDATE enquiries
         SET customer_mobile = 'ERASED',
             customer_name = '[ERASED]',
             notes = '[DPDP ERASURE COMPLETED]',
             updated_at = datetime('now')
         WHERE customer_mobile = ? OR customer_mobile = ?`
      )
      .bind(e164, tenDigits),
    prepareAuditLogStatement(db, {
      actorType: 'ADMIN',
      actorId: String(auth.staff.id),
      actionName: 'DPDP_MOBILE_ERASED',
      entityTable: 'erasure_suppressions',
      entityId: mobileHash.slice(0, 16),
      after: {
        mobileHashPrefix: mobileHash.slice(0, 16),
        reason: d.reason,
      },
      ipAddress,
    }),
  ]);

  return jsonResponse({
    erased: true,
    suppressedHashPrefix: mobileHash.slice(0, 16),
  });
};
