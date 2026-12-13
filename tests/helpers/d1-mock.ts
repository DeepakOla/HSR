import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface CreateMockD1Options {
  migrationsDir?: string;
  applyMigrations?: boolean;
}

function normalizeParam(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function isReadQuery(sql: string): boolean {
  const stripped = sql.trim().replace(/^(\/\*[\s\S]*?\*\/|--[^\n]*\n*)+/, '').trim();
  if (/^SELECT\b/i.test(stripped) || /^PRAGMA\b/i.test(stripped) || /^EXPLAIN\b/i.test(stripped)) {
    return true;
  }
  if (/^WITH\b/i.test(stripped) && !/\b(INSERT|UPDATE|DELETE)\b/i.test(stripped)) {
    return true;
  }
  return false;
}

function createMockMeta(changes = 0, lastRowId = 0): D1Meta & Record<string, unknown> {
  return {
    changes,
    last_row_id: lastRowId,
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    changed_db: changes > 0,
    served_by: 'v3-sqlite-mock',
  };
}

export class MockD1PreparedStatement implements D1PreparedStatement {
  constructor(
    private rawDb: DatabaseSync,
    private sql: string,
    private params: unknown[] = []
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    const normalized = values.map((v) => normalizeParam(v));
    return new MockD1PreparedStatement(this.rawDb, this.sql, normalized);
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.rawDb.prepare(this.sql);
    const row = stmt.get(...(this.params as any[])) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) return (row[colName] ?? null) as T;
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.rawDb.prepare(this.sql);
    const results = stmt.all(...(this.params as any[])) as T[];
    return {
      results,
      success: true,
      meta: createMockMeta(0, 0),
    };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.rawDb.prepare(this.sql);
    const info = stmt.run(...(this.params as any[]));
    return {
      results: [] as T[],
      success: true,
      meta: createMockMeta(Number(info.changes), Number(info.lastInsertRowid)),
    };
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<any> {
    const stmt = this.rawDb.prepare(this.sql);
    const rows = stmt.all(...(this.params as any[])) as Record<string, unknown>[];
    const rawRows = rows.map((r) => Object.values(r));
    if (options?.columnNames && rows.length > 0) {
      return [Object.keys(rows[0]), ...rawRows] as unknown as [string[], ...T[]];
    }
    return rawRows as unknown as T[];
  }

  getSQL(): string {
    return this.sql;
  }

  getParams(): unknown[] {
    return this.params;
  }
}

export class MockD1Database implements D1Database {
  constructor(private rawDb: DatabaseSync) {}

  prepare(query: string): D1PreparedStatement {
    return new MockD1PreparedStatement(this.rawDb, query);
  }

  withSession(_constraintOrBookmark?: any): D1DatabaseSession {
    throw new Error('withSession() not supported in in-memory D1 mock');
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const results: D1Result<T>[] = [];
    this.rawDb.exec('BEGIN IMMEDIATE');
    try {
      for (const statement of statements) {
        const stmt = statement as unknown as MockD1PreparedStatement;
        const sql = stmt.getSQL().trim();
        const prepared = this.rawDb.prepare(sql);
        const params = stmt.getParams() as any[];

        if (isReadQuery(sql)) {
          const rows = prepared.all(...params) as T[];
          results.push({
            results: rows,
            success: true,
            meta: createMockMeta(0, 0),
          });
        } else {
          const runResult = prepared.run(...params);
          results.push({
            results: [] as T[],
            success: true,
            meta: createMockMeta(Number(runResult.changes), Number(runResult.lastInsertRowid)),
          });
        }
      }
      this.rawDb.exec('COMMIT');
      return results;
    } catch (error) {
      this.rawDb.exec('ROLLBACK');
      throw error;
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    this.rawDb.exec(query);
    return {
      count: 0,
      duration: 0,
    };
  }

  async dump(): Promise<ArrayBuffer> {
    throw new Error('dump() not supported in in-memory D1 mock');
  }

  close(): void {
    this.rawDb.close();
  }

  getRaw(): DatabaseSync {
    return this.rawDb;
  }
}

const SNAPSHOT_CACHE_SYMBOL = Symbol.for('hsr.d1.migrationSnapshotCache');
const SQL_CACHE_SYMBOL = Symbol.for('hsr.d1.migrationSqlCache');
const processStore = process as unknown as Record<symbol, unknown>;
const MIGRATION_SNAPSHOT_CACHE: Map<string, Uint8Array> =
  (processStore[SNAPSHOT_CACHE_SYMBOL] as Map<string, Uint8Array>) ??
  ((processStore[SNAPSHOT_CACHE_SYMBOL] = new Map<string, Uint8Array>()) as Map<string, Uint8Array>);
const MIGRATION_SQL_CACHE: Map<string, string[]> =
  (processStore[SQL_CACHE_SYMBOL] as Map<string, string[]>) ??
  ((processStore[SQL_CACHE_SYMBOL] = new Map<string, string[]>()) as Map<string, string[]>);

type SerializableDatabaseSync = DatabaseSync & {
  serialize?: () => Uint8Array;
  deserialize?: (data: ArrayBufferView) => void;
};

interface LoadedMigrations {
  cacheKey: string;
  sqlStatements: string[];
}

function supportsBinarySnapshot(): boolean {
  const proto = DatabaseSync.prototype as SerializableDatabaseSync;
  return typeof proto.serialize === 'function' && typeof proto.deserialize === 'function';
}

function loadMigrations(migrationsDir: string): LoadedMigrations | null {
  if (!fs.existsSync(migrationsDir)) {
    return null;
  }

  const resolvedDir = path.resolve(migrationsDir);
  const files = fs
    .readdirSync(resolvedDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const istToday = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const fingerprint = files
    .map((file) => {
      const stat = fs.statSync(path.join(resolvedDir, file));
      return `${file}:${stat.size}:${stat.mtimeMs}`;
    })
    .join('|');
  const sqlKey = `${resolvedDir}::${fingerprint}`;
  const cacheKey = `${sqlKey}::${istToday}`;

  let sqlStatements = MIGRATION_SQL_CACHE.get(sqlKey);
  if (!sqlStatements) {
    sqlStatements = files.map((file) => fs.readFileSync(path.join(resolvedDir, file), 'utf8'));
    MIGRATION_SQL_CACHE.set(sqlKey, sqlStatements);
  }

  return { cacheKey, sqlStatements };
}

export function getMigratedSnapshot(migrationsDir: string): Uint8Array | null {
  if (!supportsBinarySnapshot()) {
    return null;
  }

  const loaded = loadMigrations(migrationsDir);
  if (!loaded) {
    return null;
  }

  const { cacheKey, sqlStatements } = loaded;
  const cached = MIGRATION_SNAPSHOT_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  const cacheHash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 24);
  const diskCachePath = path.join(os.tmpdir(), `hsr-d1-snapshot-${cacheHash}.bin`);
  try {
    if (fs.existsSync(diskCachePath)) {
      const diskBytes = fs.readFileSync(diskCachePath);
      if (diskBytes.byteLength > 0) {
        const snapshot = Uint8Array.from(diskBytes);
        MIGRATION_SNAPSHOT_CACHE.set(cacheKey, snapshot);
        return snapshot;
      }
    }
  } catch {
    // Ignore disk cache read errors and build snapshot in memory
  }

  const templateDb = new DatabaseSync(':memory:') as SerializableDatabaseSync;
  let snapshot: Uint8Array | null = null;
  try {
    templateDb.exec('PRAGMA foreign_keys = ON;');
    for (const sql of sqlStatements) {
      templateDb.exec(sql);
    }

    if (typeof templateDb.serialize !== 'function') {
      return null;
    }

    snapshot = Uint8Array.from(templateDb.serialize());
  } catch (err) {
    // Fall back to direct SQL replay only when serialize() itself is unsupported at runtime
    if (typeof templateDb.serialize === 'function') {
      throw err;
    }
    return null;
  } finally {
    templateDb.close();
  }

  MIGRATION_SNAPSHOT_CACHE.set(cacheKey, snapshot);

  try {
    const tmpWritePath = `${diskCachePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpWritePath, snapshot);
    fs.renameSync(tmpWritePath, diskCachePath);
  } catch {
    // Non-fatal: in-process snapshot cache still holds the serialized DB
  }

  return snapshot;
}

/**
 * Creates a fresh, isolated in-memory D1 database with all migrations applied.
 */
export function createMockD1(options: CreateMockD1Options = {}): MockD1Database {
  let rawDb = new DatabaseSync(':memory:') as SerializableDatabaseSync;

  const applyMigrations = options.applyMigrations ?? true;
  if (applyMigrations) {
    const migrationsDir = options.migrationsDir ?? path.resolve(process.cwd(), 'migrations');
    const snapshot =
      typeof rawDb.deserialize === 'function' ? getMigratedSnapshot(migrationsDir) : null;
    let restoredFromSnapshot = false;

    if (snapshot && typeof rawDb.deserialize === 'function') {
      try {
        rawDb.deserialize(Uint8Array.from(snapshot));
        restoredFromSnapshot = true;
      } catch {
        rawDb.close();
        rawDb = new DatabaseSync(':memory:') as SerializableDatabaseSync;
        restoredFromSnapshot = false;
      }
    }

    if (!restoredFromSnapshot) {
      const loaded = loadMigrations(migrationsDir);
      if (loaded) {
        rawDb.exec('PRAGMA foreign_keys = ON;');
        for (const sql of loaded.sqlStatements) {
          rawDb.exec(sql);
        }
      }
    }
  }

  rawDb.exec('PRAGMA foreign_keys = ON;');
  return new MockD1Database(rawDb);
}
