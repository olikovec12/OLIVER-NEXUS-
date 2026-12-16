import { isNexusError, NexusError } from "../../../core/engine/index.ts";
import type { Project, ProjectFileRecord, ProjectMetadata, ProjectSearchOptions, ProjectStatus } from "../projects/index.ts";
import {
  cloneMetadata,
  isRecord,
  requireProjectId,
  requireProjectName,
  requireProjectType,
  requireStatus,
  normalizeDirectory,
} from "../projects/validation.ts";
import type { NexusDatabase } from "./database.ts";
import { parseJson, serializeJson } from "./json.ts";

interface ProjectRow {
  id: string;
  name: string;
  type: string;
  directory: string;
  status: string;
  created_at: string;
  updated_at: string;
  last_modified_at: string;
  archived_at: string | null;
}

interface MetadataRow {
  key: string;
  value: string;
}

interface FileRow {
  path: string;
  name: string;
  extension: string;
  size: number;
  modified_at: string;
  tracked_at: string;
}

interface ValidatedProject {
  id: string;
  name: string;
  type: string;
  directory: string;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  lastModifiedAt: string;
  archivedAt: string | null;
  metadata: ProjectMetadata;
  files: readonly ProjectFileRecord[];
}

function validateProject(value: unknown): ValidatedProject {
  try {
    return validateProjectFields(value);
  } catch (error) {
    if (isNexusError(error, "DB_INVALID_RECORD") || isNexusError(error, "DB_INVALID_OPTION")) throw error;
    if (isNexusError(error)) {
      throw new NexusError("DB_INVALID_RECORD", error.message, { cause: error, details: error.details });
    }
    throw error;
  }
}

function validateProjectFields(value: unknown): ValidatedProject {
  if (!isRecord(value)) {
    throw new NexusError("DB_INVALID_RECORD", "Project record must be an object");
  }
  const id = requireProjectId(value["id"]);
  const name = requireProjectName(value["name"]);
  const type = requireProjectType(value["type"]);
  const directory = normalizeDirectory(value["directory"]);
  const status = requireStatus(value["status"]);
  const dates: Record<"createdAt" | "updatedAt" | "lastModifiedAt", string> = {
    createdAt: "",
    updatedAt: "",
    lastModifiedAt: "",
  };
  for (const field of ["createdAt", "updatedAt", "lastModifiedAt"] as const) {
    const raw = value[field];
    if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) {
      throw new NexusError("DB_INVALID_RECORD", `Project ${field} must be an ISO date string`, {
        details: { field },
      });
    }
    dates[field] = raw;
  }
  let archivedAt: string | null = null;
  if (value["archivedAt"] !== undefined && value["archivedAt"] !== null) {
    if (typeof value["archivedAt"] !== "string" || Number.isNaN(Date.parse(value["archivedAt"]))) {
      throw new NexusError("DB_INVALID_RECORD", "Project archivedAt must be an ISO date string", {
        details: { field: "archivedAt" },
      });
    }
    archivedAt = value["archivedAt"];
  }
  let metadata: ProjectMetadata;
  try {
    metadata = cloneMetadata(value["metadata"]);
  } catch {
    throw new NexusError("DB_INVALID_RECORD", "Project metadata must be a JSON object", { details: { field: "metadata" } });
  }
  const rawFiles = value["files"] ?? [];
  if (!Array.isArray(rawFiles)) {
    throw new NexusError("DB_INVALID_RECORD", "Project files must be an array", { details: { field: "files" } });
  }
  const files: ProjectFileRecord[] = rawFiles.map((entry, index) => {
    if (
      !isRecord(entry) ||
      typeof entry["path"] !== "string" ||
      typeof entry["name"] !== "string" ||
      typeof entry["extension"] !== "string" ||
      typeof entry["size"] !== "number" ||
      typeof entry["modifiedAt"] !== "string" ||
      typeof entry["trackedAt"] !== "string"
    ) {
      throw new NexusError("DB_INVALID_RECORD", `Project file at index ${index} is invalid`, {
        details: { field: "files", index },
      });
    }
    return Object.freeze({
      path: entry["path"],
      name: entry["name"],
      extension: entry["extension"],
      size: entry["size"],
      modifiedAt: entry["modifiedAt"],
      trackedAt: entry["trackedAt"],
    });
  });
  return {
    id,
    name,
    type,
    directory,
    status,
    ...dates,
    archivedAt,
    metadata,
    files: Object.freeze(files),
  };
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** SQLite CRUD and search for projects, project metadata and file metadata. */
export class ProjectRepository {
  readonly #db: NexusDatabase;

  constructor(db: NexusDatabase) {
    this.#db = db;
  }

  save(project: Project): void {
    const p = validateProject(project);
    this.#db.transaction((database) => {
      database.run(
        "INSERT INTO projects (id, name, type, directory, status, created_at, updated_at, last_modified_at, archived_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT (id) DO UPDATE SET name = excluded.name, type = excluded.type, directory = excluded.directory, " +
          "status = excluded.status, created_at = excluded.created_at, updated_at = excluded.updated_at, " +
          "last_modified_at = excluded.last_modified_at, archived_at = excluded.archived_at",
        [p.id, p.name, p.type, p.directory, p.status, p.createdAt, p.updatedAt, p.lastModifiedAt, p.archivedAt],
      );
      database.run("DELETE FROM project_metadata WHERE project_id = ?", [p.id]);
      for (const [key, value] of Object.entries(p.metadata)) {
        database.run(
          "INSERT INTO project_metadata (project_id, key, value, updated_at) VALUES (?, ?, ?, ?)",
          [p.id, key, serializeJson(value, `metadata.${key}`), p.updatedAt],
        );
      }
      database.run("DELETE FROM file_metadata WHERE project_id = ?", [p.id]);
      for (const file of p.files) {
        database.run(
          "INSERT INTO file_metadata (project_id, path, name, extension, size, modified_at, tracked_at) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
          [p.id, file.path, file.name, file.extension, file.size, file.modifiedAt, file.trackedAt],
        );
      }
    });
  }

  loadAll(): Project[] {
    const rows = this.#db.all<ProjectRow>(
      "SELECT id, name, type, directory, status, created_at, updated_at, last_modified_at, archived_at " +
        "FROM projects ORDER BY created_at ASC, id ASC",
    );
    return rows.map((row) => this.#hydrate(row));
  }

  findById(id: string): Project | undefined {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new NexusError("DB_INVALID_OPTION", "Project id must be a non-empty string", { details: { field: "id" } });
    }
    const row = this.#db.get<ProjectRow>(
      "SELECT id, name, type, directory, status, created_at, updated_at, last_modified_at, archived_at " +
        "FROM projects WHERE id = ?",
      [id],
    );
    return row === undefined ? undefined : this.#hydrate(row);
  }

  searchByName(query: string, options: ProjectSearchOptions = {}): Project[] {
    if (typeof query !== "string") {
      throw new NexusError("DB_INVALID_OPTION", "query must be a string", { details: { field: "query" } });
    }
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      throw new NexusError("DB_INVALID_OPTION", "options must be an object", { details: { field: "options" } });
    }
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    const needle = query.trim();
    if (needle.length > 0) {
      clauses.push("lower(name) LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(needle.toLowerCase())}%`);
    }
    if (options.status !== undefined) {
      let status: ProjectStatus;
      try {
        status = requireStatus(options.status);
      } catch (error) {
        if (isNexusError(error)) {
          throw new NexusError("DB_INVALID_RECORD", error.message, { cause: error, details: error.details });
        }
        throw error;
      }
      clauses.push("status = ?");
      params.push(status);
    }
    if (options.type !== undefined) {
      if (typeof options.type !== "string" || options.type.trim().length === 0) {
        throw new NexusError("DB_INVALID_OPTION", "type must be a non-empty string", { details: { field: "type" } });
      }
      clauses.push("type = ?");
      params.push(options.type);
    }
    const where = clauses.length === 0 ? "" : ` WHERE ${clauses.join(" AND ")}`;
    const rows = this.#db.all<ProjectRow>(
      "SELECT id, name, type, directory, status, created_at, updated_at, last_modified_at, archived_at " +
        `FROM projects${where} ORDER BY created_at ASC, id ASC`,
      params,
    );
    return rows.map((row) => this.#hydrate(row));
  }

  delete(id: string): boolean {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new NexusError("DB_INVALID_OPTION", "Project id must be a non-empty string", { details: { field: "id" } });
    }
    const result = this.#db.run("DELETE FROM projects WHERE id = ?", [id]);
    return result.changes > 0;
  }

  count(): number {
    const row = this.#db.get<{ total: number }>("SELECT COUNT(*) AS total FROM projects");
    return Number(row?.total ?? 0);
  }

  #hydrate(row: ProjectRow): Project {
    const metadataRows = this.#db.all<MetadataRow>(
      "SELECT key, value FROM project_metadata WHERE project_id = ? ORDER BY key",
      [row.id],
    );
    const metadata: Record<string, unknown> = {};
    for (const entry of metadataRows) {
      metadata[entry.key] = parseJson(entry.value, `metadata value for "${row.id}.${entry.key}"`);
    }
    const fileRows = this.#db.all<FileRow>(
      "SELECT path, name, extension, size, modified_at, tracked_at FROM file_metadata WHERE project_id = ? ORDER BY path",
      [row.id],
    );
    const files: ProjectFileRecord[] = fileRows.map((file) =>
      Object.freeze({
        path: file.path,
        name: file.name,
        extension: file.extension,
        size: Number(file.size),
        modifiedAt: file.modified_at,
        trackedAt: file.tracked_at,
      }),
    );
    const status = row.status as ProjectStatus;
    const project: Project = {
      id: row.id,
      name: row.name,
      type: row.type,
      directory: row.directory,
      status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastModifiedAt: row.last_modified_at,
      ...(row.archived_at === null ? {} : { archivedAt: row.archived_at }),
      metadata: Object.freeze(metadata) as ProjectMetadata,
      files: Object.freeze(files),
    };
    return Object.freeze(project);
  }
}
