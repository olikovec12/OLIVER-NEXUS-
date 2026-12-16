import { NexusError } from "../../../core/engine/index.ts";
import type { NexusDatabase } from "./database.ts";
import { parseJson, serializeJson } from "./json.ts";
import type { AppConfigEntry } from "./types.ts";

interface ConfigRow {
  key: string;
  value: string;
  updated_at: string;
}

function validateKey(key: unknown): string {
  if (typeof key !== "string" || key.trim().length === 0 || key.length > 255 || key.includes("\0")) {
    throw new NexusError("DB_INVALID_OPTION", "Config key must be a non-empty string of at most 255 characters", {
      details: { field: "key" },
    });
  }
  return key;
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function mapRow(row: ConfigRow): AppConfigEntry {
  return Object.freeze({ key: row.key, value: parseJson(row.value, `config value for "${row.key}"`), updatedAt: row.updated_at });
}

/** CRUD and search for application configuration values stored in SQLite. */
export class ConfigRepository {
  readonly #db: NexusDatabase;

  constructor(db: NexusDatabase) {
    this.#db = db;
  }

  set(key: string, value: unknown): AppConfigEntry {
    const validKey = validateKey(key);
    const serialized = serializeJson(value, "value");
    const updatedAt = this.#db.now();
    this.#db.run(
      "INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [validKey, serialized, updatedAt],
    );
    return Object.freeze({ key: validKey, value: parseJson(serialized, "value"), updatedAt });
  }

  get(key: string): AppConfigEntry | undefined {
    const row = this.#db.get<ConfigRow>("SELECT key, value, updated_at FROM app_config WHERE key = ?", [validateKey(key)]);
    return row === undefined ? undefined : mapRow(row);
  }

  require(key: string): AppConfigEntry {
    const entry = this.get(key);
    if (entry === undefined) {
      throw new NexusError("DB_NOT_FOUND", `Config entry not found: ${key}`, { details: { key } });
    }
    return entry;
  }

  delete(key: string): boolean {
    const result = this.#db.run("DELETE FROM app_config WHERE key = ?", [validateKey(key)]);
    return result.changes > 0;
  }

  list(prefix?: string): AppConfigEntry[] {
    if (prefix === undefined) {
      return this.#db.all<ConfigRow>("SELECT key, value, updated_at FROM app_config ORDER BY key").map(mapRow);
    }
    if (typeof prefix !== "string") {
      throw new NexusError("DB_INVALID_OPTION", "prefix must be a string", { details: { field: "prefix" } });
    }
    if (prefix.length === 0) return this.list();
    return this.#db
      .all<ConfigRow>("SELECT key, value, updated_at FROM app_config WHERE substr(key, 1, ?) = ? ORDER BY key", [
        prefix.length,
        prefix,
      ])
      .map(mapRow);
  }

  /** Case-insensitive search in config keys and serialized values. */
  search(query: string): AppConfigEntry[] {
    if (typeof query !== "string") {
      throw new NexusError("DB_INVALID_OPTION", "query must be a string", { details: { field: "query" } });
    }
    const needle = query.trim();
    if (needle.length === 0) return this.list();
    const pattern = `%${escapeLike(needle.toLowerCase())}%`;
    return this.#db
      .all<ConfigRow>(
        "SELECT key, value, updated_at FROM app_config " +
          "WHERE lower(key) LIKE ? ESCAPE '\\' OR lower(value) LIKE ? ESCAPE '\\' ORDER BY key",
        [pattern, pattern],
      )
      .map(mapRow);
  }

  count(): number {
    const row = this.#db.get<{ total: number }>("SELECT COUNT(*) AS total FROM app_config");
    return Number(row?.total ?? 0);
  }
}
