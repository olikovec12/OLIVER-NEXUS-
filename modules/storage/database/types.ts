import type { Logger } from "../../../core/engine/index.ts";
import type { ProjectSearchOptions, ProjectStatus } from "../projects/index.ts";

/** Values accepted as SQLite bind parameters. */
export type DbValue = string | number | bigint | null | Uint8Array;

export interface DbRunResult {
  readonly changes: number;
  readonly lastInsertRowid: number | bigint;
}

/** Subset of the database API given to migration `up` and `down` functions. */
export interface MigrationConnection {
  exec(sql: string): void;
  run(sql: string, params?: readonly DbValue[]): DbRunResult;
  get<T = Record<string, unknown>>(sql: string, params?: readonly DbValue[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, params?: readonly DbValue[]): T[];
}

export interface Migration {
  /** Positive integer, unique and strictly increasing. */
  readonly version: number;
  readonly name: string;
  up(db: MigrationConnection): void;
  down(db: MigrationConnection): void;
}

export interface AppliedMigration {
  readonly version: number;
  readonly name: string;
  readonly appliedAt: string;
}

export interface DatabaseOptions {
  /** Database file path or `":memory:"`. */
  readonly path: string;
  readonly logger?: Logger;
  readonly clock?: () => Date;
  /** Migrations to use instead of the built-in schema migration. */
  readonly migrations?: readonly Migration[];
}

export interface DatabaseInitialization {
  readonly appliedVersions: number[];
  readonly schemaVersion: number;
}

export interface IntegrityReport {
  readonly ok: boolean;
  readonly messages: string[];
  readonly checkedAt: string;
}

export interface BackupInfo {
  readonly path: string;
  readonly createdAt: string;
  readonly size: number;
}

export interface AppConfigEntry {
  readonly key: string;
  readonly value: unknown;
  readonly updatedAt: string;
}

export interface OperationHistoryEntry {
  readonly id: number;
  readonly operation: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly details: unknown;
  readonly createdAt: string;
}

export interface HistoryQuery {
  readonly limit?: number;
  readonly offset?: number;
  readonly operation?: string;
  readonly entityType?: string;
  readonly entityId?: string;
  /** Case-insensitive text search over operation, entity type, entity id and details. */
  readonly text?: string;
}

export interface ProjectSearchFilter extends ProjectSearchOptions {
  /** Case-insensitive part of the project name. */
  readonly query?: string;
}

export type { ProjectStatus };
