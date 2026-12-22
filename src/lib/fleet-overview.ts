import { queryAll, querySingle } from './db';

// Expiry calculations are not callback requests. Only count them, without exposing contacts.
export function fleetSummary(db: D1Database) {
  return querySingle<{ leadsCount: number; visitsCount: number; calculations: number; assistance: number }>(db, `
    SELECT (SELECT COUNT(*) FROM pilot_fleet_leads) AS leadsCount,
           (SELECT COUNT(*) FROM field_fleet_visits) AS visitsCount,
           (SELECT COUNT(*) FROM prelaunch_waitlist_leads WHERE source = 'EXPIRY_CALCULATOR') AS calculations,
           (SELECT COUNT(*) FROM due_date_assistance_requests WHERE status = 'PENDING_ASSISTANCE') AS assistance
  `);
}

export function openAssistance(db: D1Database) {
  return queryAll<{
    registration: string; mobile: string | null; email: string | null; created_at: string;
  }>(db, `SELECT COALESCE(NULLIF(display_reg_no, ''), vehicle_registration) AS registration,
                 mobile, email, created_at FROM due_date_assistance_requests
          WHERE status='PENDING_ASSISTANCE' ORDER BY created_at DESC, id DESC LIMIT 100`);
}

export async function plantPlanning(db: D1Database) {
  return Promise.all([
    queryAll<{location_village:string; list_type:string}>(db,
      'SELECT location_village, list_type FROM pilot_properties ORDER BY list_type, id LIMIT 100'),
    queryAll<{district:string; block_or_village:string; ca_status_nov2026:string}>(db,
      'SELECT district, block_or_village, ca_status_nov2026 FROM pilot_land_rules ORDER BY district, id LIMIT 100'),
    queryAll<{station_name:string; peso_license_no:string}>(db,
      'SELECT station_name, peso_license_no FROM pilot_competitors ORDER BY id LIMIT 100'),
  ]);
}
