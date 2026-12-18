/**
 * src/lib/zoho-crm.ts
 *
 * Zoho CRM v8 India DC integration for HSR CNG Network.
 *
 * Rules:
 * - Only syncs B2B fleet enquiries and partner station intakes (never retail bookings).
 * - Secrets (ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN) come exclusively
 *   from Worker env bindings — never hardcoded.
 * - Token refresh: POST https://accounts.zoho.in/oauth/v2/token
 *   Cached in isolate memory + D1 oauth_token_cache with 5-minute safety buffer.
 * - On 401, retries once with a forced fresh token.
 * - If Zoho is unavailable or times out, the caller's D1 record is preserved and
 *   the item is queued in crm_sync_queue for background retry (never fails the user).
 * - Uses standard Zoho CRM Free fields only (no custom fields).
 * - Duplicate safety: checks D1 zoho_lead_id first, then searches Zoho by +91 phone
 *   before creating a new Lead.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ZohoEnv {
  HSR_ENVIRONMENT?: string;
  ZOHO_CLIENT_ID: string;
  ZOHO_CLIENT_SECRET: string;
  ZOHO_REFRESH_TOKEN: string;
  DB: D1Database;
}

export interface ZohoLeadPayload {
  /** Standard Zoho CRM Free fields only */
  Company: string;
  First_Name?: string;
  Last_Name: string;
  Title?: string;
  Phone?: string;        // E.164 e.g. +919910055355
  Mobile?: string;
  Email?: string;
  Website?: string;
  Industry?: string;
  Lead_Status?: string;
  Lead_Source?: string;
  Rating?: string;
  No_of_Employees?: number;
  Street?: string;
  City?: string;
  State?: string;
  Zip_Code?: string;
  Description?: string; // Structured key-value including HSR_D1_ID
}

export interface ZohoCrmResult {
  success: boolean;
  zohoLeadId?: string;
  queued?: boolean;        // true when Zoho was unavailable and we fell back to crm_sync_queue
  error?: string;
}

// ---------------------------------------------------------------------------
// Isolate-level token cache (zero extra D1 reads per request within same isolate)
// ---------------------------------------------------------------------------
let _cachedToken: string | null = null;
let _cachedTokenExpiresAt: number = 0; // Unix epoch seconds

const ZOHO_TOKEN_URL = 'https://accounts.zoho.in/oauth/v2/token';
const ZOHO_LEADS_URL = 'https://www.zohoapis.in/crm/v8/Leads';
const ZOHO_SEARCH_URL = 'https://www.zohoapis.in/crm/v8/Leads/search';
const TOKEN_BUFFER_SECS = 300; // 5-minute safety buffer

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------

async function fetchFreshToken(env: ZohoEnv): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: env.ZOHO_CLIENT_ID,
    client_secret: env.ZOHO_CLIENT_SECRET,
    refresh_token: env.ZOHO_REFRESH_TOKEN,
  });

  const res = await fetch(ZOHO_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Zoho token refresh failed (${res.status}): ${text.slice(0, 200)}`);
  }

  const json = await res.json() as { access_token?: string; expires_in?: number; error?: string };
  if (!json.access_token) {
    throw new Error(`Zoho token response missing access_token: ${json.error ?? 'unknown'}`);
  }

  const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3600;
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn - TOKEN_BUFFER_SECS;

  // Update isolate cache
  _cachedToken = json.access_token;
  _cachedTokenExpiresAt = expiresAt;

  // Persist to D1 (best-effort — don't fail if DB write fails)
  try {
    const db = env.DB;
    await db
      .prepare(
        `INSERT INTO oauth_token_cache (provider, access_token, expires_at)
         VALUES ('zoho_in', ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           access_token = excluded.access_token,
           expires_at   = excluded.expires_at`
      )
      .bind(json.access_token, expiresAt)
      .run();
  } catch {
    // Ignore D1 write failures — isolate cache is the primary cache
  }

  return json.access_token;
}

async function getAccessToken(env: ZohoEnv, forceRefresh = false): Promise<string> {
  const nowSecs = Math.floor(Date.now() / 1000);

  // 1. Isolate memory cache
  if (!forceRefresh && _cachedToken && _cachedTokenExpiresAt > nowSecs) {
    return _cachedToken;
  }

  // 2. D1 cache (warm a cold isolate)
  if (!forceRefresh) {
    try {
      const row = await env.DB
        .prepare(`SELECT access_token, expires_at FROM oauth_token_cache WHERE provider = 'zoho_in' LIMIT 1`)
        .first<{ access_token: string; expires_at: number }>();
      if (row && row.expires_at > nowSecs) {
        _cachedToken = row.access_token;
        _cachedTokenExpiresAt = row.expires_at;
        return row.access_token;
      }
    } catch {
      // Ignore — fall through to refresh
    }
  }

  // 3. Fetch fresh token from Zoho
  return fetchFreshToken(env);
}

// ---------------------------------------------------------------------------
// Zoho Lead search by phone (duplicate safety)
// ---------------------------------------------------------------------------

async function findLeadByPhone(phone: string, token: string): Promise<string | null> {
  try {
    const url = `${ZOHO_SEARCH_URL}?phone=${encodeURIComponent(phone)}&fields=id,Phone,Mobile`;
    const res = await fetch(url, {
      headers: { Authorization: `Zoho-oauthtoken ${token}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const json = await res.json() as { data?: Array<{ id: string }> };
    return json.data?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Core: create or update a Zoho Lead
// ---------------------------------------------------------------------------

async function upsertZohoLead(
  payload: ZohoLeadPayload,
  token: string
): Promise<string> {
  const body = JSON.stringify({ data: [payload] });

  const res = await fetch(ZOHO_LEADS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Zoho-oauthtoken ${token}`,
      'Content-Type': 'application/json',
    },
    body,
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Zoho Leads POST ${res.status}: ${text.slice(0, 300)}`);
  }

  const json = await res.json() as {
    data?: Array<{ details?: { id?: string }; status?: string; code?: string }>;
  };
  const leadId = json.data?.[0]?.details?.id;
  if (!leadId) {
    throw new Error(`Zoho Leads response missing id: ${JSON.stringify(json).slice(0, 300)}`);
  }
  return leadId;
}

// ---------------------------------------------------------------------------
// Queue fallback helper
// ---------------------------------------------------------------------------

async function queueForRetry(
  env: ZohoEnv,
  entityType: string,
  entityId: string,
  payload: ZohoLeadPayload,
  errorMsg: string
): Promise<void> {
  try {
    const queueId = `${entityType.toLowerCase()}_${entityId}_${Date.now()}`;
    await env.DB
      .prepare(
        `INSERT OR IGNORE INTO crm_sync_queue
           (id, entity_type, entity_id, payload_json, status, attempts, last_error)
         VALUES (?, ?, ?, ?, 'PENDING', 0, ?)`
      )
      .bind(queueId, entityType, entityId, JSON.stringify(payload), errorMsg.slice(0, 500))
      .run();
  } catch {
    // Best-effort queue write — never throw from fallback
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Sync a fleet enquiry or partner station intake to Zoho CRM as a Lead.
 *
 * @param env         Worker env bindings (must include ZOHO_* and DB)
 * @param entityType  'FLEET_ENQUIRY' | 'PARTNER_STATION'
 * @param entityId    D1 primary key of the source record
 * @param existingZohoLeadId  Pass if already synced (skips duplicate search)
 * @param payload     Zoho Lead fields (standard Free tier only)
 */
export async function syncToZohoCrm(
  env: ZohoEnv,
  entityType: 'FLEET_ENQUIRY' | 'PARTNER_STATION',
  entityId: string,
  existingZohoLeadId: string | null | undefined,
  payload: ZohoLeadPayload
): Promise<ZohoCrmResult> {
  if (env.HSR_ENVIRONMENT !== 'production') return { success: false, queued: false, error: 'CRM sync disabled' };
  // Guard: secrets must be present
  if (!env.ZOHO_CLIENT_ID || !env.ZOHO_CLIENT_SECRET || !env.ZOHO_REFRESH_TOKEN) {
    return { success: false, queued: false, error: 'Zoho credentials not configured in Worker env' };
  }

  try {
    // If we already have a Zoho Lead ID in D1, skip creation
    if (existingZohoLeadId) {
      return { success: true, zohoLeadId: existingZohoLeadId };
    }

    let token = await getAccessToken(env);

    // Duplicate check: search by +91 phone if provided
    const phone = payload.Phone || payload.Mobile || '';
    if (phone) {
      const foundId = await findLeadByPhone(phone, token);
      if (foundId) {
        return { success: true, zohoLeadId: foundId };
      }
    }

    // Create Lead — with one 401 retry
    let zohoLeadId: string;
    try {
      zohoLeadId = await upsertZohoLead(payload, token);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('401')) {
        // Force token refresh and retry once
        token = await getAccessToken(env, true);
        zohoLeadId = await upsertZohoLead(payload, token);
      } else {
        throw err;
      }
    }

    return { success: true, zohoLeadId };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);

    // Fault tolerance: queue for background retry, never fail the caller's D1 write
    await queueForRetry(env, entityType, entityId, payload, errorMsg);

    return { success: false, queued: true, error: errorMsg };
  }
}

/**
 * Build a structured Description string from arbitrary key-value data.
 * Used to pack extra HSR metadata into the standard Description field.
 */
export function buildZohoDescription(fields: Record<string, string | number | null | undefined>): string {
  return Object.entries(fields)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}
