import { NexusError } from "../../../core/engine/index.ts";
import type { NexusDatabase } from "./database.ts";
import { parseJson, serializeJson } from "./json.ts";
import type { HistoryQuery, OperationHistoryEntry } from "./types.ts";

interface HistoryRow {
  id: number;
  operation: string;
  entity_type: string;
  entity_id: string | null;
  details: string | null;
  created_at: string;
}

function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new NexusError("DB_INVALID_OPTION", `${field} must be a non-empty string of at most ${maxLength} characters`, {
      details: { field },
    });
  }
  return value;
}

function requireId(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new NexusError("DB_INVALID_OPTION", "History id must be a positive integer", { details: { field: "id" } });
  }
  return value;
}

function mapRow(row: HistoryRow): OperationHistoryEntry {
  return Object.freeze({
    id: Number(row.id),
    operation: row.operation,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details: row.details === null ? null : parseJson(row.details, "operation details"),
    createdAt: row.created_at,
  });
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** Records and searches operation history entries in SQLite. */
export class OperationHistoryRepository {
  readonly #db: NexusDatabase;

  constructor(db: NexusDatabase) {
    this.#db = db;
  }

  record(operation: string, entityType: string, entityId: string | null = null, details?: unknown): OperationHistoryEntry {
    const op = requireText(operation, "operation", 120);
    const type = requireText(entityType, "entityType", 120);
    if (entityId !== null && (typeof entityId !== "string" || entityId.length === 0 || entityId.length > 255)) {
      throw new NexusError("DB_INVALID_OPTION", "entityId must be null or a non-empty string of at most 255 characters", {
        details: { field: "entityId" },
      });
    }
    const serializedDetails = details === undefined ? null : serializeJson(details, "details");
    const createdAt = this.#db.now();
    const result = this.#db.run(
      "INSERT INTO operation_history (operation, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?)",
      [op, type, entityId, serializedDetails, createdAt],
    );
    return Object.freeze({
      id: Number(result.lastInsertRowid),
      operation: op,
      entityType: type,
      entityId,
      details: details === undefined ? null : parseJson(serializedDetails as string, "details"),
      createdAt,
    });
  }

  get(id: number): OperationHistoryEntry | undefined {
    const row = this.#db.get<HistoryRow>(
      "SELECT id, operation, entity_type, entity_id, details, created_at FROM operation_history WHERE id = ?",
      [requireId(id)],
    );
    return row === undefined ? undefined : mapRow(row);
  }

  require(id: number): OperationHistoryEntry {
    const entry = this.get(id);
    if (entry === undefined) {
      throw new NexusError("DB_NOT_FOUND", `Operation history entry not found: ${id}`, { details: { id } });
    }
    return entry;
  }

  list(query: HistoryQuery = {}): OperationHistoryEntry[] {
    if (query === null || typeof query !== "object" || Array.isArray(query)) {
      throw new NexusError("DB_INVALID_OPTION", "History query must be an object", { details: { field: "query" } });
    }
    const limit = query.limit ?? 1000;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0 || limit > 10000) {
      throw new NexusError("DB_INVALID_OPTION", "limit must be an integer from 1 to 10000", { details: { field: "limit" } });
    }
    const offset = query.offset ?? 0;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0) {
      throw new NexusError("DB_INVALID_OPTION", "offset must be a non-negative integer", { details: { field: "offset" } });
    }
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (query.operation !== undefined) {
      clauses.push("operation = ?");
      params.push(requireText(query.operation, "operation", 120));
    }
    if (query.entityType !== undefined) {
      clauses.push("entity_type = ?");
      params.push(requireText(query.entityType, "entityType", 120));
    }
    if (query.entityId !== undefined) {
      clauses.push("entity_id = ?");
      params.push(requireText(query.entityId, "entityId", 255));
    }
    if (query.text !== undefined) {
      if (typeof query.text !== "string") {
        throw new NexusError("DB_INVALID_OPTION", "text must be a string", { details: { field: "text" } });
      }
      const needle = query.text.trim();
      if (needle.length > 0) {
        const pattern = `%${escapeLike(needle.toLowerCase())}%`;
        clauses.push(
          "(lower(operation) LIKE ? ESCAPE '\\' OR lower(entity_type) LIKE ? ESCAPE '\\' " +
            "OR lower(coalesce(entity_id, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(details, '')) LIKE ? ESCAPE '\\')",
        );
        params.push(pattern, pattern, pattern, pattern);
      }
    }
    const where = clauses.length === 0 ? "" : ` WHERE ${clauses.join(" AND ")}`;
    params.push(limit, offset);
    return this.#db
      .all<HistoryRow>(
        "SELECT id, operation, entity_type, entity_id, details, created_at FROM operation_history" +
          `${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
        params,
      )
      .map(mapRow);
  }

  search(text: string, query: Omit<HistoryQuery, "text"> = {}): OperationHistoryEntry[] {
    if (typeof text !== "string") {
      throw new NexusError("DB_INVALID_OPTION", "text must be a string", { details: { field: "text" } });
    }
    return this.list({ ...query, text });
  }

  delete(id: number): boolean {
    const result = this.#db.run("DELETE FROM operation_history WHERE id = ?", [requireId(id)]);
    return result.changes > 0;
  }

  clear(): number {
    return this.#db.run("DELETE FROM operation_history").changes;
  }

  count(): number {
    const row = this.#db.get<{ total: number }>("SELECT COUNT(*) AS total FROM operation_history");
    return Number(row?.total ?? 0);
  }
}
