import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { isNexusError, Logger, NexusError, toError } from "../../../core/engine/index.ts";
import { ConfigRepository } from "./config-store.ts";
import { OperationHistoryRepository } from "./history-store.ts";
import { DEFAULT_MIGRATIONS, validateMigrations } from "./migrations.ts";
import type {
  AppliedMigration,
  BackupInfo,
  DatabaseInitialization,
  DatabaseOptions,
  DbRunResult,
  DbValue,
  IntegrityReport,
  Migration,
  MigrationConnection,
} from "./types.ts";

interface MigrationRow {
  version: number;
  name: string;
  applied_at: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * SQLite database engine for OLIVER NEXUS, built on the built-in `node:sqlite`
 * module (no extra dependency). Handles connection management, migrations,
 * transactions, integrity checks, backup/restore and consistent `DB_*` errors.
 */
export class NexusDatabase implements MigrationConnection {
  readonly #path: string;
  readonly #logger: Logger;
  readonly #clock: () => Date;
  readonly #migrations: Migration[];
  readonly #config: ConfigRepository;
  readonly #history: OperationHistoryRepository;
  #db: DatabaseSync | undefined;
  #depth = 0;

  constructor(options: DatabaseOptions) {
    if (!isRecord(options)) {
      throw new NexusError("DB_INVALID_OPTION", "Database options must be an object");
    }
    if (typeof options.path !== "string" || options.path.trim().length === 0 || options.path.includes("\0")) {
      throw new NexusError("DB_INVALID_OPTION", "Database path must be a non-empty string", {
        details: { field: "path" },
      });
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("DB_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.clock !== undefined && typeof (options.clock as unknown) !== "function") {
      throw new NexusError("DB_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    this.#path = options.path === ":memory:" ? ":memory:" : resolve(options.path);
    this.#logger = options.logger === undefined ? new Logger({ scope: "database" }) : options.logger.child("database");
    this.#clock = options.clock ?? (() => new Date());
    this.#migrations = validateMigrations(options.migrations ?? DEFAULT_MIGRATIONS);
    this.#config = new ConfigRepository(this);
    this.#history = new OperationHistoryRepository(this);
  }

  get path(): string {
    return this.#path;
  }

  get isOpen(): boolean {
    return this.#db !== undefined;
  }

  /** Application configuration repository. */
  get config(): ConfigRepository {
    return this.#config;
  }

  /** Operation history repository. */
  get history(): OperationHistoryRepository {
    return this.#history;
  }

  now(): string {
    const date = this.#clock();
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      throw new NexusError("DB_INVALID_OPTION", "clock must return a valid Date");
    }
    return date.toISOString();
  }

  // ---------------------------------------------------------------- connection

  /** Opens the SQLite connection. Throws `DB_ALREADY_OPEN` when already open. */
  open(): void {
    if (this.#db !== undefined) {
      throw new NexusError("DB_ALREADY_OPEN", `Database is already open: ${this.#path}`, { details: { path: this.#path } });
    }
    if (this.#path !== ":memory:") {
      try {
        mkdirSync(dirname(this.#path), { recursive: true });
      } catch (cause) {
        throw new NexusError("DB_CONNECTION_FAILED", `Cannot create database directory for ${this.#path}`, {
          cause: toError(cause),
          details: { path: this.#path },
        });
      }
    }
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.#path, { timeout: 5000, enableForeignKeyConstraints: true });
      db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
      if (this.#path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
    } catch (cause) {
      try {
        db?.close();
      } catch {
        // Keep the original connection error.
      }
      throw new NexusError("DB_CONNECTION_FAILED", `Cannot open database: ${this.#path}`, {
        cause: toError(cause),
        details: { path: this.#path },
      });
    }
    this.#db = db;
    this.#logger.debug("Database opened", { path: this.#path });
  }

  /** Opens the connection when needed and applies pending migrations. */
  initialize(): DatabaseInitialization {
    if (!this.isOpen) this.open();
    const appliedVersions = this.migrate();
    const schemaVersion = this.getSchemaVersion();
    this.#logger.info("Database initialized", { path: this.#path, schemaVersion });
    return { appliedVersions, schemaVersion };
  }

  /** Closes the connection. Throws `DB_NOT_OPEN` when closed. */
  close(): void {
    const db = this.#requireDb();
    try {
      db.close();
    } catch (cause) {
      throw new NexusError("DB_CONNECTION_FAILED", `Cannot close database: ${this.#path}`, {
        cause: toError(cause),
        details: { path: this.#path },
      });
    } finally {
      this.#db = undefined;
      this.#depth = 0;
    }
    this.#logger.debug("Database closed", { path: this.#path });
  }

  // ---------------------------------------------------------------- low-level access

  exec(sql: string): void {
    const db = this.#requireDb();
    if (typeof sql !== "string" || sql.length === 0) {
      throw new NexusError("DB_INVALID_OPTION", "SQL must be a non-empty string", { details: { field: "sql" } });
    }
    try {
      db.exec(sql);
    } catch (cause) {
      throw this.#mapQueryError(cause, "exec");
    }
  }

  run(sql: string, params: readonly DbValue[] = []): DbRunResult {
    const db = this.#requireDb();
    try {
      const statement = db.prepare(sql);
      const result = statement.run(...(params as SQLInputValue[]));
      return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
    } catch (cause) {
      throw this.#mapQueryError(cause, "run");
    }
  }

  get<T = Record<string, unknown>>(sql: string, params: readonly DbValue[] = []): T | undefined {
    const db = this.#requireDb();
    try {
      return db.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
    } catch (cause) {
      throw this.#mapQueryError(cause, "get");
    }
  }

  all<T = Record<string, unknown>>(sql: string, params: readonly DbValue[] = []): T[] {
    const db = this.#requireDb();
    try {
      return db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
    } catch (cause) {
      throw this.#mapQueryError(cause, "all");
    }
  }

  // ---------------------------------------------------------------- transactions

  /** Runs `fn` in a transaction. Nested calls use savepoints. `fn` must be synchronous. */
  transaction<T>(fn: (database: NexusDatabase) => T): T {
    if (typeof fn !== "function") {
      throw new NexusError("DB_INVALID_OPTION", "Transaction callback must be a function", { details: { field: "fn" } });
    }
    const db = this.#requireDb();
    const depth = this.#depth;
    const savepoint = `nexus_sp_${depth}`;
    try {
      if (depth === 0) db.exec("BEGIN IMMEDIATE");
      else db.exec(`SAVEPOINT ${savepoint}`);
    } catch (cause) {
      throw new NexusError("DB_TRANSACTION_FAILED", "Could not start transaction", {
        cause: toError(cause),
        details: { depth },
      });
    }
    this.#depth = depth + 1;
    try {
      const result = fn(this);
      const maybeThen = (result as unknown as { then?: unknown } | null)?.then;
      if (typeof maybeThen === "function") {
        throw new NexusError("DB_TRANSACTION_FAILED", "Transaction callback must be synchronous");
      }
      if (depth === 0) db.exec("COMMIT");
      else db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      return result;
    } catch (cause) {
      try {
        if (depth === 0) db.exec("ROLLBACK");
        else {
          db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        }
      } catch {
        // Rollback errors must not hide the original failure.
      }
      if (isNexusError(cause)) throw cause;
      throw new NexusError("DB_TRANSACTION_FAILED", `Transaction failed: ${toError(cause).message}`, {
        cause: cause instanceof Error ? cause : toError(cause),
        details: { depth },
      });
    } finally {
      this.#depth = depth;
    }
  }

  // ---------------------------------------------------------------- migrations

  /** Applies all pending migrations and returns their versions. */
  migrate(): number[] {
    this.#requireDb();
    this.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
    const applied = new Set(this.getAppliedMigrations().map((entry) => entry.version));
    const appliedVersions: number[] = [];
    for (const migration of this.#migrations) {
      if (applied.has(migration.version)) continue;
      const appliedAt = this.now();
      try {
        this.transaction((database) => {
          migration.up(database);
          database.run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", [
            migration.version,
            migration.name,
            appliedAt,
          ]);
        });
      } catch (cause) {
        throw new NexusError(
          "DB_MIGRATION_FAILED",
          `Migration ${migration.version} (${migration.name}) failed: ${toError(cause).message}`,
          { cause, details: { version: migration.version, name: migration.name } },
        );
      }
      appliedVersions.push(migration.version);
      this.#logger.info(`Migration applied: ${migration.version} ${migration.name}`, {
        version: migration.version,
        name: migration.name,
      });
    }
    return appliedVersions;
  }

  getAppliedMigrations(): AppliedMigration[] {
    this.#requireDb();
    const table = this.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    );
    if (table === undefined) return [];
    const rows = this.all<MigrationRow>("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC");
    return rows.map((row) => Object.freeze({ version: Number(row.version), name: row.name, appliedAt: row.applied_at }));
  }

  getSchemaVersion(): number {
    const applied = this.getAppliedMigrations();
    return applied.length === 0 ? 0 : (applied[applied.length - 1]?.version ?? 0);
  }

  /** Returns migrations that have not been applied yet. */
  getPendingMigrations(): Migration[] {
    const applied = new Set(this.getAppliedMigrations().map((entry) => entry.version));
    return this.#migrations.filter((migration) => !applied.has(migration.version));
  }

  /**
   * Rolls back applied migrations with a version greater than `targetVersion`.
   * Returns the rolled back versions in descending order.
   */
  rollbackMigration(targetVersion = 0): number[] {
    this.#requireDb();
    if (!Number.isInteger(targetVersion) || targetVersion < 0) {
      throw new NexusError("DB_INVALID_OPTION", "targetVersion must be a non-negative integer", {
        details: { field: "targetVersion" },
      });
    }
    const byVersion = new Map(this.#migrations.map((migration) => [migration.version, migration]));
    const applied = this.getAppliedMigrations().sort((a, b) => b.version - a.version);
    const rolledBack: number[] = [];
    for (const entry of applied) {
      if (entry.version <= targetVersion) continue;
      const migration = byVersion.get(entry.version);
      if (migration === undefined) {
        throw new NexusError("DB_MIGRATION_FAILED", `Migration definition not found for version ${entry.version}`, {
          details: { version: entry.version },
        });
      }
      try {
        this.transaction((database) => {
          migration.down(database);
          database.run("DELETE FROM schema_migrations WHERE version = ?", [entry.version]);
        });
      } catch (cause) {
        throw new NexusError(
          "DB_MIGRATION_FAILED",
          `Rollback of migration ${entry.version} (${entry.name}) failed: ${toError(cause).message}`,
          { cause, details: { version: entry.version, name: entry.name } },
        );
      }
      rolledBack.push(entry.version);
      this.#logger.info(`Migration rolled back: ${entry.version} ${entry.name}`, {
        version: entry.version,
        name: entry.name,
      });
    }
    return rolledBack;
  }

  // ---------------------------------------------------------------- reliability

  checkIntegrity(): IntegrityReport {
    this.#requireDb();
    try {
      const rows = this.all<Record<string, unknown>>("PRAGMA integrity_check");
      const messages = rows.map((row) => String(Object.values(row)[0]));
      let ok = messages.length === 1 && messages[0]?.toLowerCase() === "ok";
      const foreignKeys = this.all<Record<string, unknown>>("PRAGMA foreign_key_check");
      for (const row of foreignKeys) messages.push(`foreign_key_violation: ${JSON.stringify(row)}`);
      if (foreignKeys.length > 0) ok = false;
      return Object.freeze({ ok, messages, checkedAt: this.now() });
    } catch (cause) {
      if (isNexusError(cause, "DB_NOT_OPEN") || isNexusError(cause, "DB_INVALID_OPTION")) throw cause;
      throw new NexusError("DB_INTEGRITY_FAILED", `Integrity check failed: ${toError(cause).message}`, { cause });
    }
  }

  /** Creates a consistent copy of the database at `destinationPath` (must not exist). */
  backup(destinationPath: string): BackupInfo {
    if (typeof destinationPath !== "string" || destinationPath.trim().length === 0 || destinationPath.includes("\0")) {
      throw new NexusError("DB_INVALID_OPTION", "Backup path must be a non-empty string", {
        details: { field: "destinationPath" },
      });
    }
    if (this.#path === ":memory:") {
      throw new NexusError("DB_INVALID_OPTION", "In-memory databases cannot be backed up to a file");
    }
    const destination = resolve(destinationPath);
    if (destination === this.#path) {
      throw new NexusError("DB_INVALID_OPTION", "Backup path must differ from the database path");
    }
    this.#requireDb();
    try {
      if (existsSync(destination)) {
        throw new NexusError("DB_BACKUP_FAILED", `Backup destination already exists: ${destination}`, {
          details: { path: destination },
        });
      }
      mkdirSync(dirname(destination), { recursive: true });
      this.run("VACUUM INTO ?", [destination]);
      const info: BackupInfo = Object.freeze({
        path: destination,
        createdAt: this.now(),
        size: statSync(destination).size,
      });
      this.#logger.info("Database backup created", { path: destination, size: info.size });
      return info;
    } catch (cause) {
      if (isNexusError(cause, "DB_BACKUP_FAILED") || isNexusError(cause, "DB_INVALID_OPTION") || isNexusError(cause, "DB_NOT_OPEN")) {
        throw cause;
      }
      throw new NexusError("DB_BACKUP_FAILED", `Backup failed: ${toError(cause).message}`, {
        cause: toError(cause),
        details: { path: destination },
      });
    }
  }

  /** Validates a backup file and replaces the current database file with it. */
  restore(backupPath: string): void {
    if (typeof backupPath !== "string" || backupPath.trim().length === 0 || backupPath.includes("\0")) {
      throw new NexusError("DB_INVALID_OPTION", "Backup path must be a non-empty string", {
        details: { field: "backupPath" },
      });
    }
    if (this.#path === ":memory:") {
      throw new NexusError("DB_INVALID_OPTION", "In-memory databases cannot be restored from a file");
    }
    const source = resolve(backupPath);
    if (source === this.#path) {
      throw new NexusError("DB_INVALID_OPTION", "Backup path must differ from the database path");
    }
    if (!existsSync(source)) {
      throw new NexusError("DB_RESTORE_FAILED", `Backup file not found: ${source}`, { details: { path: source } });
    }
    let probe: DatabaseSync | undefined;
    try {
      probe = new DatabaseSync(source, { readOnly: true, timeout: 5000 });
      const rows = probe.prepare("PRAGMA integrity_check").all() as Record<string, unknown>[];
      const first = rows.length === 1 ? String(Object.values(rows[0] ?? {})[0]).toLowerCase() : "";
      if (first !== "ok") {
        throw new NexusError("DB_RESTORE_FAILED", "Backup file failed the integrity check", { details: { path: source } });
      }
    } catch (cause) {
      if (isNexusError(cause, "DB_RESTORE_FAILED")) throw cause;
      throw new NexusError("DB_RESTORE_FAILED", `Backup file is not a valid database: ${source}`, {
        cause: toError(cause),
        details: { path: source },
      });
    } finally {
      try {
        probe?.close();
      } catch {
        // Ignore probe close errors.
      }
    }
    const wasOpen = this.#db !== undefined;
    try {
      if (this.#db !== undefined) {
        this.#db.close();
        this.#db = undefined;
        this.#depth = 0;
      }
      for (const suffix of ["-wal", "-shm"]) rmSync(`${this.#path}${suffix}`, { force: true });
      copyFileSync(source, this.#path);
    } catch (cause) {
      if (wasOpen) {
        try {
          this.open();
        } catch {
          // The connection is left closed when it cannot be reopened.
        }
      }
      throw new NexusError("DB_RESTORE_FAILED", `Restore failed: ${toError(cause).message}`, {
        cause: toError(cause),
        details: { path: source },
      });
    }
    if (wasOpen) {
      try {
        this.open();
      } catch (cause) {
        throw new NexusError("DB_RESTORE_FAILED", "Database could not be reopened after restore", {
          cause: toError(cause),
          details: { path: source },
        });
      }
      const integrity = this.checkIntegrity();
      if (!integrity.ok) {
        throw new NexusError("DB_RESTORE_FAILED", "Restored database failed the integrity check", {
          details: { path: source, messages: integrity.messages },
        });
      }
    }
    this.#logger.info("Database restored", { path: source });
  }

  // ---------------------------------------------------------------- internals

  #requireDb(): DatabaseSync {
    if (this.#db === undefined) {
      throw new NexusError("DB_NOT_OPEN", `Database is not open: ${this.#path}`, { details: { path: this.#path } });
    }
    return this.#db;
  }

  #mapQueryError(cause: unknown, operation: string): NexusError {
    if (cause instanceof NexusError) return cause;
    const error = toError(cause);
    const upper = error.message.toUpperCase();
    const code = upper.includes("UNIQUE CONSTRAINT") || upper.includes("PRIMARY KEY")
      ? "DB_DUPLICATE"
      : upper.includes("FOREIGN KEY") || upper.includes("CHECK CONSTRAINT") || upper.includes("NOT NULL")
        ? "DB_INVALID_RECORD"
        : "DB_QUERY_FAILED";
    return new NexusError(code, `Database ${operation} failed: ${error.message}`, {
      cause: cause instanceof Error ? cause : error,
      details: { operation },
    });
  }
}

export function createDatabase(options: DatabaseOptions): NexusDatabase {
  return new NexusDatabase(options);
}
