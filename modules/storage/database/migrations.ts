import { NexusError } from "../../../core/engine/index.ts";
import type { Migration } from "./types.ts";

/** Initial schema: projects, project metadata, file metadata, configuration and operation history. */
export const initialSchemaMigration: Migration = {
  version: 1,
  name: "initial_schema",
  up(db) {
    db.exec(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        directory TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'archived')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_modified_at TEXT NOT NULL,
        archived_at TEXT
      );
      CREATE INDEX idx_projects_name ON projects (name);
      CREATE INDEX idx_projects_status ON projects (status);

      CREATE TABLE project_metadata (
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, key)
      );

      CREATE TABLE file_metadata (
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        extension TEXT NOT NULL,
        size INTEGER NOT NULL,
        modified_at TEXT NOT NULL,
        tracked_at TEXT NOT NULL,
        PRIMARY KEY (project_id, path)
      );

      CREATE TABLE app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE operation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        operation TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        details TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_operation_history_created_at ON operation_history (created_at);
      CREATE INDEX idx_operation_history_entity ON operation_history (entity_type, entity_id);
    `);
  },
  down(db) {
    db.exec(`
      DROP TABLE IF EXISTS operation_history;
      DROP TABLE IF EXISTS app_config;
      DROP TABLE IF EXISTS file_metadata;
      DROP TABLE IF EXISTS project_metadata;
      DROP TABLE IF EXISTS projects;
    `);
  },
};

export const DEFAULT_MIGRATIONS: readonly Migration[] = Object.freeze([initialSchemaMigration]);

/** Validates migration definitions and returns them sorted by version. */
export function validateMigrations(migrations: readonly Migration[]): Migration[] {
  if (!Array.isArray(migrations)) {
    throw new NexusError("DB_INVALID_OPTION", "migrations must be an array", { details: { field: "migrations" } });
  }
  const seen = new Set<number>();
  const result: Migration[] = [];
  for (const migration of migrations) {
    if (migration === null || typeof migration !== "object") {
      throw new NexusError("DB_INVALID_OPTION", "Each migration must be an object", { details: { field: "migrations" } });
    }
    if (!Number.isInteger(migration.version) || migration.version < 1) {
      throw new NexusError("DB_INVALID_OPTION", "Migration version must be a positive integer", {
        details: { field: "version" },
      });
    }
    if (seen.has(migration.version)) {
      throw new NexusError("DB_INVALID_OPTION", `Duplicate migration version: ${migration.version}`, {
        details: { field: "version", version: migration.version },
      });
    }
    if (typeof migration.name !== "string" || migration.name.trim().length === 0) {
      throw new NexusError("DB_INVALID_OPTION", "Migration name must be a non-empty string", {
        details: { field: "name", version: migration.version },
      });
    }
    if (typeof migration.up !== "function" || typeof migration.down !== "function") {
      throw new NexusError("DB_INVALID_OPTION", "Migration must provide up and down functions", {
        details: { field: "migration", version: migration.version },
      });
    }
    seen.add(migration.version);
    result.push(migration);
  }
  return result.sort((a, b) => a.version - b.version);
}
