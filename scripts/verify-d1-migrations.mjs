/* global console, process */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const CF_ENTRY = path.join(ROOT, 'node_modules', 'cf', 'bin', 'cf');
const DB_ID = '2167157a-4c00-4063-b183-c0a5bd12ed5d';
const REQUIRED_TRIGGERS = [
  'hsr_primary_private_insert',
  'hsr_primary_private_update',
  'trg_stations_governance_insert',
  'trg_stations_governance_update',
  'trg_audit_logs_prevent_update',
  'trg_audit_logs_prevent_delete',
  'trg_consent_records_prevent_update',
  'trg_consent_records_prevent_delete',
];
const REQUIRED_B1_TABLES = [
  'auth_sessions',
  'station_price_change_requests',
  'station_outbound_events',
  'enquiries',
  'consent_records',
  'erasure_suppressions',
];

function runCf(args) {
  return execFileSync(process.execPath, [CF_ENTRY, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function rawRows(entry) {
  const results = entry?.results;
  if (!results) return [];
  if (Array.isArray(results)) return results;
  const cols = Array.isArray(results.columns) ? results.columns : [];
  const rows = Array.isArray(results.rows) ? results.rows : [];
  return rows.map((row) => Object.fromEntries(cols.map((col, idx) => [col, row[idx]])));
}

function runRawBatch(persistDir, queries) {
  const payload = JSON.stringify(queries.map((sql) => ({ sql })));
  const raw = runCf(['d1', 'raw', DB_ID, '--local', '--persist-to', persistDir, '--batch', payload]);
  const parsed = JSON.parse(raw);
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  return entries.map(rawRows);
}

function assertInvariants(label, persistDir) {
  const queries = [
    'PRAGMA foreign_key_check',
    "SELECT id, onboarding_status, booking_consent FROM stations WHERE id = 'hsr-primary'",
    "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
    'SELECT contact_email, grievance_officer_email FROM business_settings WHERE id = 1',
    'SELECT grievance_officer_email FROM platform_settings WHERE id = 1',
    "SELECT COUNT(*) AS legacy_cnt FROM localized_content WHERE body LIKE '%contact@hsrgreenenergy.com%'",
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    "SELECT name FROM pragma_table_info('staff_users') WHERE name = 'token_version'",
    "SELECT count(*) AS slots FROM station_weekday_quotas q JOIN stations s ON s.id=q.station_id WHERE s.id='axn-motors-garhi-alawalpur-dharuhera' AND onboarding_status='PARTNER_ACTIVE' AND booking_consent='BOOKING_ENABLED' AND default_car_platform_fee_inr=0 AND s.latitude=28.2322017 AND s.longitude=76.8260449 AND s.maps_embed_url IS NOT NULL AND q.is_enabled=1 AND s.geocode_status='VERIFIED_STATION_GPS' AND q.slot_code LIKE 'HR_%'",
    "SELECT COUNT(*) AS tiers FROM vehicle_categories WHERE code IN ('CYL_07','CYL_08') AND is_active=1 AND advance_paise=(SELECT flat_advance_paise FROM business_settings WHERE id=1)",
    "SELECT COUNT(*) AS stale FROM localized_content WHERE page_key='services' AND body LIKE '%1–6%'",
  ];
  const parsed = runRawBatch(persistDir, queries);

  if (parsed[8]?.[0]?.slots !== 35) throw new Error(label + ' invalid AXN slots or activation');
  if (parsed[9]?.[0]?.tiers !== 2 || parsed[10]?.[0]?.stale !== 0) {
    throw new Error(label + ' invalid advance tiers or stale service policy');
  }
  const fkRows = parsed[0] ?? [];
  if (fkRows.length > 0) {
    throw new Error(`[${label}] PRAGMA foreign_key_check non-empty: ${JSON.stringify(fkRows)}`);
  }

  const primary = parsed[1]?.[0];
  if (!primary || primary.onboarding_status !== 'DRAFT' || primary.booking_consent !== 'LISTED_ONLY') {
    throw new Error(`[${label}] Invalid hsr-primary governance state: ${JSON.stringify(primary)}`);
  }

  const triggers = new Set((parsed[2] ?? []).map((r) => r.name));
  for (const trg of REQUIRED_TRIGGERS) {
    if (!triggers.has(trg)) {
      throw new Error(`[${label}] Missing required SQLite trigger: ${trg}`);
    }
  }

  const tables = new Set((parsed[6] ?? []).map((r) => r.name));
  for (const tbl of REQUIRED_B1_TABLES) {
    if (!tables.has(tbl)) {
      throw new Error(`[${label}] Missing required Phase B1 table: ${tbl}`);
    }
  }
  const hasTokenVersion = (parsed[7] ?? []).length === 1;
  if (!hasTokenVersion) {
    throw new Error(`[${label}] Missing staff_users.token_version column from 0032 migration`);
  }

  const bizEmail = parsed[3]?.[0];
  const platEmail = parsed[4]?.[0];
  const legacyContentCount = Number(parsed[5]?.[0]?.legacy_cnt ?? 0);
  if (
    bizEmail?.contact_email !== 'contact@hsrcng.app' ||
    bizEmail?.grievance_officer_email !== 'contact@hsrcng.app' ||
    platEmail?.grievance_officer_email !== 'contact@hsrcng.app' ||
    legacyContentCount !== 0
  ) {
    throw new Error(
      `[${label}] Legacy email remains after migration 0030: ${JSON.stringify({ bizEmail, platEmail, legacyContentCount })}`
    );
  }

  console.log(
    JSON.stringify({
      stage: label,
      foreignKeyCheck: fkRows,
      hsrPrimary: primary,
      verifiedTriggers: REQUIRED_TRIGGERS,
      verifiedTables: REQUIRED_B1_TABLES,
      networkEmails: {
        contactEmail: bizEmail.contact_email,
        grievanceOfficerEmail: platEmail.grievance_officer_email,
        legacyLocalizedContentCount: legacyContentCount,
      },
    })
  );
}

const cleanPersist = path.join(ROOT, '.tmp', 'd1-clean');
const upgradePersist = path.join(ROOT, '.tmp', 'd1-upgrade');
const baselineMigDir = path.join(ROOT, '.tmp', 'migrations-0033');

function cleanupTemps() {
  for (const p of [cleanPersist, upgradePersist, baselineMigDir]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
}

cleanupTemps();
try {
  // 1) Clean migration check: 0001 -> 0039
  fs.mkdirSync(cleanPersist, { recursive: true });
  runCf(['d1', 'migrations', 'apply', DB_ID, '--local', '--persist-to', cleanPersist]);
  assertInvariants('clean-0001-to-0039', cleanPersist);

  // 2) Upgrade migration check: 0001..0033 -> 0039
  fs.mkdirSync(upgradePersist, { recursive: true });
  fs.mkdirSync(baselineMigDir, { recursive: true });
  const migFiles = fs
    .readdirSync(path.join(ROOT, 'migrations'))
    .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f.slice(0, 4) <= '0033')
    .sort();
  if (migFiles.length === 0) {
    throw new Error('Expected baseline migrations 0001..0033 in migrations/');
  }
  for (const file of migFiles) {
    fs.copyFileSync(path.join(ROOT, 'migrations', file), path.join(baselineMigDir, file));
  }

  runCf([
    'd1',
    'migrations',
    'apply',
    DB_ID,
    '--local',
    '--persist-to',
    upgradePersist,
    '--dir',
    baselineMigDir,
  ]);
  runCf(['d1', 'migrations', 'apply', DB_ID, '--local', '--persist-to', upgradePersist]);
  assertInvariants('upgrade-0033-to-0039', upgradePersist);
} finally {
  cleanupTemps();
}
