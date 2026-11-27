import type { APIRoute } from 'astro';
import { z } from 'zod';
import { requireRole } from '../../../lib/auth';
import { getDb, queryAll, querySingle } from '../../../lib/db';
import { calculateNextRetestDate, isValidIsoDate } from '../../../lib/expiry';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizePhoneIndian } from '../../../lib/utils';
import { validateVehicleRegistration } from '../../../lib/vehicle-registration';

const cylinderInputSchema = z.object({
  serialNumber: z.string().trim().min(1),
  manufacturer: z.string().trim().min(1).default('UNKNOWN'),
  manufacturingDate: z.string().trim().optional().nullable(),
  lastTestedAt: z.string().trim().optional().nullable(),
  nextRetestDueDate: z.string().trim().optional().nullable(),
  cylinderLengthMm: z.number().positive().optional().nullable(),
  waterCapacityLiters: z.number().positive().optional().nullable(),
  pesoFillingPermissionNo: z.string().trim().optional().nullable(),
});

const vehicleInputSchema = z.object({
  leadId: z.string().trim().optional().nullable(),
  companyName: z.string().trim().optional().nullable(),
  ownerName: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  registration: z.string().trim().min(4),
  vehicleCategory: z.enum(['CAR', 'TEMPO_LCV', 'TRUCK_BUS']).default('TRUCK_BUS'),
  makeModel: z.string().trim().optional().nullable(),
  rcRegDate: z.string().trim().optional().nullable(),
  defaultCylinderCount: z.number().int().min(1).max(20).optional().nullable(),
  cylinders: z.array(cylinderInputSchema).optional().default([]),
});

const jsonPayloadSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('FIELD_VISIT'),
    leadId: z.string().trim().optional().nullable(),
    companyName: z.string().trim().min(2),
    contactName: z.string().trim().optional().nullable(),
    phone: z.string().trim().optional().nullable(),
    cluster: z.string().trim().optional().nullable(),
    totalFleetVehicles: z.number().int().min(0).max(5000).optional().nullable(),
    cngVehiclesCount: z.number().int().min(0).max(5000).optional().nullable(),
    visitedBy: z.string().trim().optional().nullable(),
    visitDate: z.string().trim().optional().nullable(),
    notes: z.string().trim().optional().nullable(),
    vehicles: z.array(vehicleInputSchema).default([]),
  }),
  z.object({
    mode: z.literal('AGGREGATE_SURVEY'),
    leadId: z.string().trim().optional().nullable(),
    unionOrCompanyName: z.string().trim().min(2),
    areaTown: z.string().trim().optional().nullable(),
    contactPerson: z.string().trim().optional().nullable(),
    phone: z.string().trim().optional().nullable(),
    whatsappPhone: z.string().trim().optional().nullable(),
    totalFleetVehicles: z.number().int().min(0).max(10000).optional().nullable(),
    cngVehiclesCount: z.number().int().min(0).max(10000).optional().nullable(),
    dueIn30Days: z.number().int().min(0).max(10000).optional().nullable(),
    dueIn60Days: z.number().int().min(0).max(10000).optional().nullable(),
    dueIn90Days: z.number().int().min(0).max(10000).optional().nullable(),
    currentTestingCentre: z.string().trim().max(200).optional().nullable(),
    typicalPricePaidInr: z.number().int().min(0).max(100000).optional().nullable(),
    avgWaitDowntime: z.string().trim().max(120).optional().nullable(),
    onlineBookingInterest: z.enum(['YES', 'MAYBE', 'NO']).optional().nullable(),
    visitedBy: z.string().trim().optional().nullable(),
    visitDate: z.string().trim().optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
    vehicles: z.array(vehicleInputSchema).optional().default([]),
  }),
  z.object({
    mode: z.literal('BULK_IMPORT'),
    leadUpdates: z
      .array(
        z.object({
          leadId: z.string().trim().min(1),
          companyName: z.string().trim().optional().nullable(),
          cluster: z.string().trim().optional().nullable(),
          ownerHandler: z.string().trim().optional().nullable(),
          verifiedPhone: z.string().trim().optional().nullable(),
          totalTrucksBuses: z.number().int().min(0).max(10000).optional().nullable(),
          cngVehiclesCount: z.number().int().min(0).max(5000).optional().nullable(),
          nextDueMonth: z.string().trim().optional().nullable(),
          exactLocation: z.string().trim().optional().nullable(),
        })
      )
      .optional()
      .default([]),
    vehicles: z.array(vehicleInputSchema).default([]),
    cylinders: z
      .array(
        cylinderInputSchema.extend({
          registration: z.string().trim().min(4),
          leadId: z.string().trim().optional().nullable(),
          phone: z.string().trim().optional().nullable(),
          companyName: z.string().trim().optional().nullable(),
        })
      )
      .default([]),
  }),
]);

function normalizeExcelOrStringDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000) {
    // Excel serial date (epoch 1899-12-30)
    const utcMillis = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMillis);
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString().slice(0, 10);
      return isValidIsoDate(iso) ? iso : null;
    }
  }
  const s = String(raw).trim();
  if (!s || s === '-' || s.toUpperCase() === 'NA') return null;
  if (/^\d{4}-\d{2}$/.test(s)) {
    const candidate = `${s}-01`;
    return isValidIsoDate(candidate) ? candidate : null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return isValidIsoDate(s) ? s : null;
  }
  const ddmmyyyy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (ddmmyyyy) {
    const iso = `${ddmmyyyy[3]}-${ddmmyyyy[2].padStart(2, '0')}-${ddmmyyyy[1].padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const cleaned = String(raw).replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseCsvRows(csvText: string): Record<string, string>[] {
  const lines: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && csvText[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) lines.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) lines.push(row);

  if (lines.length < 2) return [];
  const headers = lines[0].map((h) => h.trim());
  return lines.slice(1).map((cols) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) rec[h] = cols[idx] ?? '';
    });
    return rec;
  });
}

function pickField(row: Record<string, unknown>, candidates: string[]): unknown {
  for (const key of candidates) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  const lowerMap = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase().trim(), v]));
  for (const key of candidates) {
    const v = lowerMap.get(key.toLowerCase());
    if (v !== undefined && v !== null && String(v).trim() !== '') return v;
  }
  return undefined;
}

function inferVehicleCategory(rawCat: unknown, cylCount: number | null): 'CAR' | 'TEMPO_LCV' | 'TRUCK_BUS' {
  const s = String(rawCat ?? '').toUpperCase();
  if (s.includes('CAR') || s.includes('CAB') || s.includes('TAXI')) return 'CAR';
  if (s.includes('TEMPO') || s.includes('LCV') || s.includes('AUTO')) return 'TEMPO_LCV';
  if (s.includes('TRUCK') || s.includes('BUS') || s.includes('COMMERCIAL')) return 'TRUCK_BUS';
  if (cylCount && cylCount >= 4) return 'TRUCK_BUS';
  return 'CAR';
}

function mapLegacyVehicleType(category: 'CAR' | 'TEMPO_LCV' | 'TRUCK_BUS'): string {
  if (category === 'TRUCK_BUS') return 'Truck';
  if (category === 'TEMPO_LCV') return 'Van';
  return 'Car';
}

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;

  const db = getDb({ locals } as any);
  const cluster = (url.searchParams.get('cluster') ?? '').trim();
  const q = (url.searchParams.get('q') ?? '').trim();
  const tab = (url.searchParams.get('tab') ?? 'overview').trim();

  try {
    const [counts, clusters] = await Promise.all([
      querySingle<{
        leadsCount: number;
        propertiesCount: number;
        rulesCount: number;
        competitorsCount: number;
        directoryCount: number;
        visitsCount: number;
        vehiclesCount: number;
        cylindersCount: number;
        jumboCylindersCount: number;
      }>(
        db,
        `SELECT
          (SELECT COUNT(*) FROM pilot_fleet_leads) AS leadsCount,
          (SELECT COUNT(*) FROM pilot_properties) AS propertiesCount,
          (SELECT COUNT(*) FROM pilot_land_rules) AS rulesCount,
          (SELECT COUNT(*) FROM pilot_competitors) AS competitorsCount,
          (SELECT COUNT(*) FROM pilot_offline_directory) AS directoryCount,
          (SELECT COUNT(*) FROM field_fleet_visits) AS visitsCount,
          (SELECT COUNT(*) FROM vehicles) AS vehiclesCount,
          (SELECT COUNT(*) FROM cylinders WHERE current_status = 'ACTIVE') AS cylindersCount,
          (SELECT COUNT(*) FROM cylinders WHERE current_status = 'ACTIVE' AND cylinder_length_mm >= 1800) AS jumboCylindersCount`
      ),
      queryAll<{ cluster: string; leadCount: number }>(
        db,
        `SELECT cluster, COUNT(*) AS leadCount FROM pilot_fleet_leads GROUP BY cluster ORDER BY leadCount DESC`
      ),
    ]);

    let leads: any[] = [];
    if (tab === 'overview' || tab === 'leads') {
      const filters: string[] = [];
      const binds: unknown[] = [];
      if (cluster) {
        filters.push('l.cluster = ?');
        binds.push(cluster);
      }
      if (q) {
        filters.push('(l.company_name LIKE ? OR l.lead_id LIKE ? OR l.verified_phone LIKE ? OR l.owner_handler LIKE ?)');
        const pat = `%${q}%`;
        binds.push(pat, pat, pat, pat);
      }
      const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
      leads = await queryAll(
        db,
        `SELECT
          l.*,
          (SELECT COUNT(*) FROM vehicles v WHERE v.owner_party_id = l.party_id AND l.party_id IS NOT NULL) AS loggedVehicles,
          (SELECT COUNT(*) FROM cylinders c JOIN vehicles v ON c.vehicle_id = CAST(v.id AS TEXT)
            WHERE v.owner_party_id = l.party_id AND l.party_id IS NOT NULL AND c.current_status = 'ACTIVE') AS loggedCylinders
        FROM pilot_fleet_leads l
        ${whereClause}
        ORDER BY l.id ASC
        LIMIT 200`,
        binds
      );
    }

    const properties =
      tab === 'properties'
        ? await queryAll(db, 'SELECT * FROM pilot_properties ORDER BY list_type ASC, id ASC')
        : [];
    const rules =
      tab === 'rules'
        ? await queryAll(db, 'SELECT * FROM pilot_land_rules ORDER BY district ASC, id ASC')
        : [];
    const competitors =
      tab === 'competitors'
        ? await queryAll(db, 'SELECT * FROM pilot_competitors ORDER BY id ASC')
        : [];
    const directory =
      tab === 'directory'
        ? await queryAll(db, 'SELECT * FROM pilot_offline_directory ORDER BY id ASC')
        : [];
    const recentVisits = await queryAll(
      db,
      `SELECT fv.*, p.full_name AS partyName
       FROM field_fleet_visits fv
       LEFT JOIN parties p ON p.id = fv.party_id
       ORDER BY fv.id DESC LIMIT 25`
    ).catch(() => []);

    return jsonResponse({
      summary: counts,
      clusters,
      leads,
      properties,
      rules,
      competitors,
      directory,
      recentVisits,
    });
  } catch (err: any) {
    return errorResponse(err?.message || 'Failed to load fleet intake data', 500, 'SERVER_ERROR');
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originError = validateOrigin(request);
  if (originError) return originError;

  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;

  const db = getDb({ locals } as any);
  const contentType = request.headers.get('content-type') || '';

  type NormalizedVehicle = z.infer<typeof vehicleInputSchema>;
  let vehiclesToUpsert: NormalizedVehicle[] = [];
  let looseCylinders: Array<
    z.infer<typeof cylinderInputSchema> & {
      registration: string;
      leadId?: string | null;
      phone?: string | null;
      companyName?: string | null;
    }
  > = [];
  let visitMetadata: {
    surveyMode: 'VEHICLE_VISIT' | 'AGGREGATE_SURVEY';
    leadId?: string | null;
    companyName: string;
    contactName?: string | null;
    phone?: string | null;
    whatsappPhone?: string | null;
    areaTown?: string | null;
    totalFleetVehicles?: number | null;
    cngVehiclesCount?: number | null;
    dueIn30Days?: number | null;
    dueIn60Days?: number | null;
    dueIn90Days?: number | null;
    currentTestingCentre?: string | null;
    typicalPricePaidInr?: number | null;
    avgWaitDowntime?: string | null;
    onlineBookingInterest?: string | null;
    visitedBy?: string | null;
    visitDate?: string | null;
    notes?: string | null;
  } | null = null;
  const leadLeadUpdates: Array<{
    leadId: string;
    companyName?: string | null;
    cluster?: string | null;
    ownerHandler?: string | null;
    verifiedPhone?: string | null;
    totalTrucksBuses?: number | null;
    cngVehiclesCount?: number | null;
    nextDueMonth?: string | null;
    exactLocation?: string | null;
  }> = [];

  try {
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return errorResponse('Uploaded file is required', 400, 'MISSING_FILE');
      }
      const sheetType = String(formData.get('sheetType') || 'AUTO').toUpperCase();
      const lowerName = file.name.toLowerCase();

      if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
        return errorResponse(
          'Binary .xlsx/.xls workbooks are parsed client-side in /admin/fleet-intake/ to keep the Worker fast. Upload from the Fleet Intake dashboard or send CSV / JSON BULK_IMPORT.',
          400,
          'CLIENT_SIDE_XLSX_REQUIRED'
        );
      } else {
        // CSV fallback
        const csvText = await file.text();
        const rows = parseCsvRows(csvText);
        for (const r of rows) {
          const reg = String(
            pickField(r, ['Vehicle_Reg_No', 'Registration', 'Registration_Normalized', 'Reg_No']) ?? ''
          ).trim();
          if (!reg) continue;
          const serial = String(pickField(r, ['Serial_Number', 'Cylinder_Serial', 'serial_number']) ?? '').trim();
          const hasCylFields = Boolean(serial) || sheetType === 'CYLINDERS';
          if (hasCylFields && serial) {
            looseCylinders.push({
              registration: reg,
              leadId: String(pickField(r, ['Lead_ID', 'lead_id']) ?? '').trim() || null,
              phone: String(pickField(r, ['Verified_Phone', 'Phone', 'Mobile']) ?? '').trim() || null,
              companyName: String(pickField(r, ['Company_Name', 'Fleet_Name']) ?? '').trim() || null,
              serialNumber: serial.toUpperCase(),
              manufacturer: String(pickField(r, ['Manufacturer', 'Make']) ?? 'UNKNOWN').trim().toUpperCase(),
              manufacturingDate: normalizeExcelOrStringDate(pickField(r, ['Manufacturing_Date', 'Mfg_Date'])),
              lastTestedAt: normalizeExcelOrStringDate(pickField(r, ['Last_Tested_At', 'Last_Test_Date'])),
              nextRetestDueDate: normalizeExcelOrStringDate(
                pickField(r, ['Next_Retest_Due_Date', 'Next_Retest_Due_Date_[Auto]'])
              ),
              cylinderLengthMm: parseOptionalNumber(pickField(r, ['Cylinder_Length_mm', 'Length_mm'])),
              waterCapacityLiters: parseOptionalNumber(pickField(r, ['Water_Capacity_L', 'Water_Capacity_Liters'])),
              pesoFillingPermissionNo: null,
            });
          } else {
            const cylCountRaw = parseOptionalNumber(pickField(r, ['Default_Cylinder_Count', 'Cylinder_Count', 'Cylinders']));
            vehiclesToUpsert.push({
              leadId: String(pickField(r, ['Lead_ID', 'lead_id']) ?? '').trim() || null,
              companyName: String(pickField(r, ['Company_Name', 'Fleet_Name']) ?? '').trim() || null,
              ownerName: String(pickField(r, ['Owner_Handler', 'Owner_Name']) ?? '').trim() || null,
              phone: String(pickField(r, ['Verified_Phone', 'Phone', 'Mobile']) ?? '').trim() || null,
              registration: reg,
              vehicleCategory: inferVehicleCategory(
                pickField(r, ['Vehicle_Category', 'Vehicle_Type']),
                cylCountRaw ? Math.trunc(cylCountRaw) : null
              ),
              makeModel: String(pickField(r, ['Make_Model', 'Model']) ?? '').trim() || null,
              rcRegDate: normalizeExcelOrStringDate(pickField(r, ['RC_Reg_Date', 'RC_Date'])),
              defaultCylinderCount: cylCountRaw ? Math.min(20, Math.max(1, Math.trunc(cylCountRaw))) : null,
              cylinders: [],
            });
          }
        }
      }
    } else {
      const rawJson = await request.json().catch(() => null);
      const parsed = jsonPayloadSchema.safeParse(rawJson);
      if (!parsed.success) {
        return errorResponse('Invalid fleet intake payload', 400, 'VALIDATION_ERROR');
      }
      if (parsed.data.mode === 'FIELD_VISIT') {
        const visitData = parsed.data;
        visitMetadata = {
          surveyMode: 'VEHICLE_VISIT',
          leadId: visitData.leadId ?? null,
          companyName: visitData.companyName,
          contactName: visitData.contactName ?? null,
          phone: visitData.phone ?? null,
          totalFleetVehicles: visitData.totalFleetVehicles ?? null,
          cngVehiclesCount: visitData.cngVehiclesCount ?? null,
          visitedBy: visitData.visitedBy ?? auth.staff.email,
          visitDate: visitData.visitDate ?? null,
          notes: visitData.notes ?? null,
        };
        vehiclesToUpsert = visitData.vehicles.map((v) => ({
          ...v,
          leadId: v.leadId ?? visitData.leadId ?? null,
          companyName: v.companyName ?? visitData.companyName,
          ownerName: v.ownerName ?? visitData.contactName ?? visitData.companyName,
          phone: v.phone ?? visitData.phone ?? null,
        }));
      } else if (parsed.data.mode === 'AGGREGATE_SURVEY') {
        const survey = parsed.data;
        visitMetadata = {
          surveyMode: 'AGGREGATE_SURVEY',
          leadId: survey.leadId ?? null,
          companyName: survey.unionOrCompanyName,
          contactName: survey.contactPerson ?? null,
          phone: survey.phone ?? survey.whatsappPhone ?? null,
          whatsappPhone: survey.whatsappPhone ?? null,
          areaTown: survey.areaTown ?? null,
          totalFleetVehicles: survey.totalFleetVehicles ?? null,
          cngVehiclesCount: survey.cngVehiclesCount ?? null,
          dueIn30Days: survey.dueIn30Days ?? null,
          dueIn60Days: survey.dueIn60Days ?? null,
          dueIn90Days: survey.dueIn90Days ?? null,
          currentTestingCentre: survey.currentTestingCentre ?? null,
          typicalPricePaidInr: survey.typicalPricePaidInr ?? null,
          avgWaitDowntime: survey.avgWaitDowntime ?? null,
          onlineBookingInterest: survey.onlineBookingInterest ?? null,
          visitedBy: survey.visitedBy ?? auth.staff.email,
          visitDate: survey.visitDate ?? null,
          notes: survey.notes ?? null,
        };
        vehiclesToUpsert = (survey.vehicles ?? []).map((v) => ({
          ...v,
          leadId: v.leadId ?? survey.leadId ?? null,
          companyName: v.companyName ?? survey.unionOrCompanyName,
          ownerName: v.ownerName ?? survey.contactPerson ?? survey.unionOrCompanyName,
          phone: v.phone ?? survey.phone ?? survey.whatsappPhone ?? null,
        }));
      } else {
        for (const lu of parsed.data.leadUpdates ?? []) {
          leadLeadUpdates.push({ leadId: lu.leadId, cngVehiclesCount: lu.cngVehiclesCount ?? null });
        }
        vehiclesToUpsert = parsed.data.vehicles;
        looseCylinders = parsed.data.cylinders;
      }
    }

    // Track party cache by leadId/phone to minimize duplicate writes
    const partyCacheByKey = new Map<string, { partyId: string; mobile10: string | null }>();
    const vehicleCacheByNorm = new Map<string, { id: number; mobile10: string | null }>();

    const resolveOrCreateParty = async (opts: {
      leadId?: string | null;
      companyName?: string | null;
      ownerName?: string | null;
      phone?: string | null;
    }): Promise<{ partyId: string | null; mobile10: string | null }> => {
      const cleanDigits = opts.phone ? opts.phone.replace(/\D/g, '') : '';
      const mobile10 = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : null;
      const e164 = mobile10 ? normalizePhoneIndian(mobile10) : null;
      const cacheKey = `${opts.leadId || ''}|${e164 || ''}|${opts.companyName || ''}`;
      const cached = partyCacheByKey.get(cacheKey);
      if (cached) return cached;

      let leadRow: { id: number; company_name: string; owner_handler: string | null; verified_phone: string | null; party_id: string | null } | null = null;
      if (opts.leadId) {
        leadRow = await db
          .prepare('SELECT id, company_name, owner_handler, verified_phone, party_id FROM pilot_fleet_leads WHERE lead_id = ?')
          .bind(opts.leadId)
          .first();
        if (leadRow?.party_id) {
          const resolvedMobile = mobile10 ?? (leadRow.verified_phone ? leadRow.verified_phone.replace(/\D/g, '').slice(-10) : null);
          const hit = { partyId: leadRow.party_id, mobile10: resolvedMobile || null };
          partyCacheByKey.set(cacheKey, hit);
          return hit;
        }
      }

      const effectiveMobile10 =
        mobile10 ??
        (leadRow?.verified_phone && leadRow.verified_phone.replace(/\D/g, '').length >= 10
          ? leadRow.verified_phone.replace(/\D/g, '').slice(-10)
          : null);
      const effectiveE164 = effectiveMobile10 ? normalizePhoneIndian(effectiveMobile10) : null;

      let phoneId: string | null = null;
      if (effectiveE164) {
        const existingPhone = await db
          .prepare('SELECT id FROM contact_phones WHERE phone_e164 = ?')
          .bind(effectiveE164)
          .first<{ id: string }>();
        if (existingPhone) {
          phoneId = existingPhone.id;
          const existingLink = await db
            .prepare('SELECT party_id FROM party_phones WHERE phone_id = ? LIMIT 1')
            .bind(phoneId)
            .first<{ party_id: string }>();
          if (existingLink) {
            if (leadRow && opts.leadId) {
              await db
                .prepare("UPDATE pilot_fleet_leads SET party_id = ?, updated_at = datetime('now') WHERE lead_id = ?")
                .bind(existingLink.party_id, opts.leadId)
                .run();
            }
            const hit = { partyId: existingLink.party_id, mobile10: effectiveMobile10 };
            partyCacheByKey.set(cacheKey, hit);
            return hit;
          }
        } else {
          phoneId = `ph_${crypto.randomUUID()}`;
          await db
            .prepare('INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES (?, ?, ?)')
            .bind(phoneId, effectiveE164, effectiveMobile10!)
            .run();
        }
      }

      const partyName = (opts.companyName || leadRow?.company_name || opts.ownerName || leadRow?.owner_handler || '').trim();
      if (!partyName && !phoneId) {
        return { partyId: null, mobile10: null };
      }

      const partyId = `pty_${crypto.randomUUID()}`;
      const partyType = opts.companyName || leadRow ? 'AGENCY_FLEET' : 'INDIVIDUAL';
      await db
        .prepare('INSERT INTO parties (id, full_name, party_type) VALUES (?, ?, ?)')
        .bind(partyId, partyName || 'Fleet Operator', partyType)
        .run();

      if (phoneId) {
        await db
          .prepare(
            'INSERT INTO party_phones (id, party_id, phone_id, relationship_label, is_primary) VALUES (?, ?, ?, ?, 1)'
          )
          .bind(`pp_${crypto.randomUUID()}`, partyId, phoneId, partyType === 'AGENCY_FLEET' ? 'FLEET_SUPERVISOR' : 'SELF')
          .run();
      }

      if (leadRow && opts.leadId) {
        await db
          .prepare("UPDATE pilot_fleet_leads SET party_id = ?, updated_at = datetime('now') WHERE lead_id = ?")
          .bind(partyId, opts.leadId)
          .run();
      }

      const result = { partyId, mobile10: effectiveMobile10 };
      partyCacheByKey.set(cacheKey, result);
      return result;
    };

    const upsertVehicleRecord = async (v: {
      registration: string;
      vehicleCategory?: 'CAR' | 'TEMPO_LCV' | 'TRUCK_BUS';
      makeModel?: string | null;
      rcRegDate?: string | null;
      defaultCylinderCount?: number | null;
      partyId: string | null;
      mobile10: string | null;
      lastTestDate?: string | null;
      nextTestDueDate?: string | null;
    }): Promise<{ id: number; normalized: string; mobile10: string | null } | null> => {
      const regVal = validateVehicleRegistration(v.registration, 'en');
      if (!regVal.valid) return null;

      const cached = vehicleCacheByNorm.get(regVal.normalized);
      if (cached && !v.defaultCylinderCount && !v.partyId && !v.rcRegDate) {
        return { id: cached.id, normalized: regVal.normalized, mobile10: cached.mobile10 ?? v.mobile10 };
      }

      const cat = v.vehicleCategory ?? 'TRUCK_BUS';
      const legacyType = mapLegacyVehicleType(cat);
      await db
        .prepare(
          `INSERT INTO vehicles (
            registration_normalized, registration_display, normalized_reg_no, display_reg_no,
            vehicle_type, vehicle_category, make_model, default_cylinder_count, owner_party_id,
            rc_reg_date, last_test_date, next_test_due_date, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(registration_normalized) DO UPDATE SET
            registration_display = COALESCE(excluded.registration_display, vehicles.registration_display),
            display_reg_no = COALESCE(excluded.display_reg_no, vehicles.display_reg_no),
            vehicle_category = COALESCE(excluded.vehicle_category, vehicles.vehicle_category),
            make_model = COALESCE(excluded.make_model, vehicles.make_model),
            default_cylinder_count = COALESCE(excluded.default_cylinder_count, vehicles.default_cylinder_count),
            owner_party_id = COALESCE(excluded.owner_party_id, vehicles.owner_party_id),
            rc_reg_date = COALESCE(excluded.rc_reg_date, vehicles.rc_reg_date),
            last_test_date = COALESCE(excluded.last_test_date, vehicles.last_test_date),
            next_test_due_date = COALESCE(excluded.next_test_due_date, vehicles.next_test_due_date),
            updated_at = datetime('now')`
        )
        .bind(
          regVal.normalized,
          regVal.normalized,
          regVal.normalized,
          regVal.normalized,
          legacyType,
          cat,
          v.makeModel ?? null,
          v.defaultCylinderCount ?? null,
          v.partyId,
          v.rcRegDate ?? null,
          v.lastTestDate ?? null,
          v.nextTestDueDate ?? null
        )
        .run();

      const row = await db
        .prepare('SELECT id FROM vehicles WHERE registration_normalized = ?')
        .bind(regVal.normalized)
        .first<{ id: number }>();
      if (!row) return null;

      if (v.partyId) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO party_vehicle_access (id, party_id, vehicle_id, access_role)
             VALUES (?, ?, ?, 'OWNER')`
          )
          .bind(`pva_${crypto.randomUUID()}`, v.partyId, String(row.id))
          .run();
      }

      vehicleCacheByNorm.set(regVal.normalized, { id: row.id, mobile10: v.mobile10 });
      return { id: row.id, normalized: regVal.normalized, mobile10: v.mobile10 };
    };

    const upsertCylinderRecord = async (opts: {
      vehicleIntId: number;
      normalizedReg: string;
      mobile10: string | null;
      cyl: z.infer<typeof cylinderInputSchema>;
    }): Promise<{ isJumbo: boolean; enqueuedReminder: boolean }> => {
      const mfgDate = normalizeExcelOrStringDate(opts.cyl.manufacturingDate);
      const lastTested = normalizeExcelOrStringDate(opts.cyl.lastTestedAt);
      const baseline = lastTested ?? mfgDate;
      const storedDue = normalizeExcelOrStringDate(opts.cyl.nextRetestDueDate);
      const dueDate = storedDue ?? (baseline ? calculateNextRetestDate(baseline) : null);

      const cylinderId = `cyl_${crypto.randomUUID()}`;
      await db
        .prepare(
          `INSERT INTO cylinders (
            id, vehicle_id, serial_number, manufacturer, manufacturing_date,
            water_capacity_liters, cylinder_length_mm, last_tested_at, next_retest_due_date,
            peso_filling_permission_no, current_status, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', datetime('now'))
          ON CONFLICT(manufacturer, serial_number) DO UPDATE SET
            vehicle_id = excluded.vehicle_id,
            manufacturing_date = COALESCE(excluded.manufacturing_date, cylinders.manufacturing_date),
            water_capacity_liters = COALESCE(excluded.water_capacity_liters, cylinders.water_capacity_liters),
            cylinder_length_mm = COALESCE(excluded.cylinder_length_mm, cylinders.cylinder_length_mm),
            last_tested_at = COALESCE(excluded.last_tested_at, cylinders.last_tested_at),
            next_retest_due_date = COALESCE(excluded.next_retest_due_date, cylinders.next_retest_due_date),
            peso_filling_permission_no = COALESCE(excluded.peso_filling_permission_no, cylinders.peso_filling_permission_no),
            current_status = 'ACTIVE',
            updated_at = datetime('now')`
        )
        .bind(
          cylinderId,
          String(opts.vehicleIntId),
          opts.cyl.serialNumber.toUpperCase(),
          opts.cyl.manufacturer.toUpperCase(),
          mfgDate,
          opts.cyl.waterCapacityLiters ?? null,
          opts.cyl.cylinderLengthMm ?? null,
          lastTested,
          dueDate,
          opts.cyl.pesoFillingPermissionNo ?? null
        )
        .run();

      const persistedCyl = await db
        .prepare('SELECT id FROM cylinders WHERE manufacturer = ? AND serial_number = ?')
        .bind(opts.cyl.manufacturer.toUpperCase(), opts.cyl.serialNumber.toUpperCase())
        .first<{ id: string }>();

      let enqueuedReminder = false;
      if (opts.mobile10 && dueDate && /^[6-9]\d{9}$/.test(opts.mobile10)) {
        const existingReminder = await db
          .prepare(
            `SELECT id FROM retest_reminders
             WHERE vehicle_registration = ? AND due_date = ? AND status = 'PENDING'
             LIMIT 1`
          )
          .bind(opts.normalizedReg, dueDate)
          .first<{ id: number }>();
        if (!existingReminder) {
          await db
            .prepare(
              `INSERT INTO retest_reminders (
                vehicle_registration, mobile, last_test_date, due_date, reminder_channel,
                status, locale, cylinder_id, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'WHATSAPP', 'PENDING', 'hi', ?, datetime('now'), datetime('now'))`
            )
            .bind(opts.normalizedReg, opts.mobile10, lastTested ?? mfgDate, dueDate, persistedCyl?.id ?? cylinderId)
            .run();
          enqueuedReminder = true;
        }
      }

      return {
        isJumbo: (opts.cyl.cylinderLengthMm ?? 0) >= 1800,
        enqueuedReminder,
      };
    };

    let leadsLinked = 0;
    for (const lu of leadLeadUpdates) {
      if (lu.companyName || lu.verifiedPhone || lu.cluster) {
        await db
          .prepare(
            `INSERT INTO pilot_fleet_leads (
              lead_id, cluster, company_name, owner_handler, verified_phone,
              total_trucks_buses, cng_vehicles_count, next_due_month, exact_location, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(lead_id) DO UPDATE SET
              cluster = COALESCE(NULLIF(excluded.cluster, ''), pilot_fleet_leads.cluster),
              company_name = COALESCE(NULLIF(excluded.company_name, ''), pilot_fleet_leads.company_name),
              owner_handler = COALESCE(NULLIF(excluded.owner_handler, ''), pilot_fleet_leads.owner_handler),
              verified_phone = COALESCE(NULLIF(excluded.verified_phone, ''), pilot_fleet_leads.verified_phone),
              total_trucks_buses = COALESCE(excluded.total_trucks_buses, pilot_fleet_leads.total_trucks_buses),
              cng_vehicles_count = COALESCE(excluded.cng_vehicles_count, pilot_fleet_leads.cng_vehicles_count),
              next_due_month = COALESCE(NULLIF(excluded.next_due_month, ''), pilot_fleet_leads.next_due_month),
              exact_location = COALESCE(NULLIF(excluded.exact_location, ''), pilot_fleet_leads.exact_location),
              updated_at = datetime('now')`
          )
          .bind(
            lu.leadId,
            lu.cluster || 'Rewari-NCR',
            lu.companyName || lu.leadId,
            lu.ownerHandler ?? null,
            lu.verifiedPhone ?? null,
            lu.totalTrucksBuses ?? null,
            lu.cngVehiclesCount ?? null,
            lu.nextDueMonth ?? null,
            lu.exactLocation ?? null
          )
          .run();
        leadsLinked++;
      } else {
        const res = await db
          .prepare(
            `UPDATE pilot_fleet_leads
             SET cng_vehicles_count = COALESCE(?, cng_vehicles_count), updated_at = datetime('now')
             WHERE lead_id = ?`
          )
          .bind(lu.cngVehiclesCount ?? null, lu.leadId)
          .run();
        if ((res.meta?.changes ?? 0) > 0) leadsLinked++;
      }
    }

    let vehiclesUpserted = 0;
    let cylindersUpserted = 0;
    let jumboCylindersFlagged = 0;
    let remindersEnqueued = 0;
    const skippedRegistrations: string[] = [];

    for (const v of vehiclesToUpsert) {
      const party = await resolveOrCreateParty({
        leadId: v.leadId,
        companyName: v.companyName,
        ownerName: v.ownerName,
        phone: v.phone,
      });
      const cyls = v.cylinders ?? [];
      const earliestDue = cyls
        .map((c) => {
          const b = normalizeExcelOrStringDate(c.lastTestedAt) ?? normalizeExcelOrStringDate(c.manufacturingDate);
          return normalizeExcelOrStringDate(c.nextRetestDueDate) ?? (b ? calculateNextRetestDate(b) : null);
        })
        .filter((d): d is string => Boolean(d))
        .sort()[0] ?? null;

      const vRes = await upsertVehicleRecord({
        registration: v.registration,
        vehicleCategory: v.vehicleCategory,
        makeModel: v.makeModel,
        rcRegDate: normalizeExcelOrStringDate(v.rcRegDate),
        defaultCylinderCount: v.defaultCylinderCount ?? (cyls.length > 0 ? cyls.length : null),
        partyId: party.partyId,
        mobile10: party.mobile10,
        nextTestDueDate: earliestDue,
      });

      if (!vRes) {
        skippedRegistrations.push(v.registration);
        continue;
      }
      vehiclesUpserted++;

      for (const cyl of cyls) {
        const res = await upsertCylinderRecord({
          vehicleIntId: vRes.id,
          normalizedReg: vRes.normalized,
          mobile10: vRes.mobile10,
          cyl,
        });
        cylindersUpserted++;
        if (res.isJumbo) jumboCylindersFlagged++;
        if (res.enqueuedReminder) remindersEnqueued++;
      }
    }

    for (const lc of looseCylinders) {
      const party = await resolveOrCreateParty({
        leadId: lc.leadId,
        companyName: lc.companyName,
        phone: lc.phone,
      });
      const vRes = await upsertVehicleRecord({
        registration: lc.registration,
        vehicleCategory: (lc.cylinderLengthMm ?? 0) >= 1800 ? 'TRUCK_BUS' : 'CAR',
        partyId: party.partyId,
        mobile10: party.mobile10,
      });
      if (!vRes) {
        skippedRegistrations.push(lc.registration);
        continue;
      }
      const res = await upsertCylinderRecord({
        vehicleIntId: vRes.id,
        normalizedReg: vRes.normalized,
        mobile10: vRes.mobile10,
        cyl: lc,
      });
      cylindersUpserted++;
      if (res.isJumbo) jumboCylindersFlagged++;
      if (res.enqueuedReminder) remindersEnqueued++;
    }

    let visitId: number | null = null;
    if (visitMetadata) {
      const visitParty = await resolveOrCreateParty({
        leadId: visitMetadata.leadId,
        companyName: visitMetadata.companyName,
        ownerName: visitMetadata.contactName,
        phone: visitMetadata.phone,
      });
      if (visitMetadata.leadId && visitMetadata.cngVehiclesCount !== undefined && visitMetadata.cngVehiclesCount !== null) {
        await db
          .prepare(
            `UPDATE pilot_fleet_leads
             SET cng_vehicles_count = ?, updated_at = datetime('now')
             WHERE lead_id = ?`
          )
          .bind(visitMetadata.cngVehiclesCount, visitMetadata.leadId)
          .run();
      }
      const visitRes = await db
        .prepare(
          `INSERT INTO field_fleet_visits (
            lead_id, party_id, total_fleet_vehicles, cng_vehicles_count, visited_by, visit_date, notes,
            survey_mode, union_or_company_name, area_town, contact_person, contact_phone, whatsapp_phone,
            due_in_30_days, due_in_60_days, due_in_90_days, current_testing_centre,
            typical_price_paid_inr, avg_wait_downtime, online_booking_interest
          ) VALUES (?, ?, ?, ?, ?, COALESCE(?, date('now', '+330 minutes')), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          visitMetadata.leadId ?? null,
          visitParty.partyId,
          visitMetadata.totalFleetVehicles ?? null,
          visitMetadata.cngVehiclesCount ?? (visitMetadata.surveyMode === 'AGGREGATE_SURVEY' ? null : vehiclesUpserted),
          visitMetadata.visitedBy ?? null,
          visitMetadata.visitDate ?? null,
          visitMetadata.notes ?? null,
          visitMetadata.surveyMode,
          visitMetadata.companyName,
          visitMetadata.areaTown ?? null,
          visitMetadata.contactName ?? null,
          visitMetadata.phone ?? null,
          visitMetadata.whatsappPhone ?? null,
          visitMetadata.dueIn30Days ?? null,
          visitMetadata.dueIn60Days ?? null,
          visitMetadata.dueIn90Days ?? null,
          visitMetadata.currentTestingCentre ?? null,
          visitMetadata.typicalPricePaidInr ?? null,
          visitMetadata.avgWaitDowntime ?? null,
          visitMetadata.onlineBookingInterest ?? null
        )
        .run();
      visitId = Number(visitRes.meta?.last_row_id ?? 0) || null;
    }

    return jsonResponse({
      success: true,
      surveyMode: visitMetadata?.surveyMode ?? null,
      leadsUpdated: leadsLinked,
      vehiclesUpserted,
      cylindersUpserted,
      jumboCylindersFlagged,
      remindersEnqueued,
      visitId,
      skippedRegistrations,
    });
  } catch (err: any) {
    return errorResponse(err?.message || 'Fleet intake import failed', 500, 'IMPORT_ERROR');
  }
};
