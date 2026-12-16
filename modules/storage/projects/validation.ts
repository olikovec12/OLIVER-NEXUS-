import { posix } from "node:path";
import { NexusError, type NexusErrorDetails } from "../../../core/engine/index.ts";
import type { ProjectMetadata, ProjectMetadataValue, ProjectStatus } from "./types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function projectError(
  code: ConstructorParameters<typeof NexusError>[0],
  message: string,
  details: NexusErrorDetails = {},
  cause?: unknown,
): NexusError {
  return new NexusError(code, message, cause === undefined ? { details } : { cause, details });
}

export function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") {
    throw projectError("PROJECT_INVALID_OPTION", `${field} must be a string`, { field });
  }
  const text = value.trim();
  if (text.length === 0 || text.length > maxLength) {
    throw projectError("PROJECT_INVALID_OPTION", `${field} must be 1 to ${maxLength} characters`, { field });
  }
  return text;
}

export function requireProjectId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
    throw projectError("PROJECT_INVALID_OPTION", "Project id must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/", {
      field: "id",
    });
  }
  return value;
}

export function requireProjectType(value: unknown): string {
  return requireText(value, "type", 60);
}

export function requireProjectName(value: unknown): string {
  return requireText(value, "name", 120);
}

export function requireStatus(value: unknown): ProjectStatus {
  if (value !== "open" && value !== "closed" && value !== "archived") {
    throw projectError("PROJECT_INVALID_OPTION", 'status must be "open", "closed" or "archived"', { field: "status" });
  }
  return value;
}

/** Normalizes a project directory to a safe relative path with `/` separators. */
export function normalizeDirectory(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    throw projectError("PROJECT_INVALID_OPTION", "directory must be a non-empty relative path", { field: "directory" });
  }
  const portable = value.replace(/\\/g, "/");
  if (portable.startsWith("/") || /^[A-Za-z]:\//.test(portable)) {
    throw projectError("PROJECT_INVALID_OPTION", "directory must be relative to the projects root", {
      field: "directory",
    });
  }
  const normalized = posix.normalize(portable).replace(/\/+$/, "");
  if (normalized === "" || normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw projectError("PROJECT_INVALID_OPTION", "directory must stay inside the projects root", {
      field: "directory",
    });
  }
  return normalized;
}

function cloneJsonValue(value: unknown, path: string): ProjectMetadataValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw projectError("PROJECT_INVALID_OPTION", `metadata at ${path} must be a finite number`, { field: "metadata" });
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => cloneJsonValue(item, `${path}[${index}]`));
  }
  if (isRecord(value)) {
    const result: Record<string, ProjectMetadataValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key.length === 0) {
        throw projectError("PROJECT_INVALID_OPTION", "metadata keys must not be empty", { field: "metadata" });
      }
      result[key] = cloneJsonValue(entry, `${path}.${key}`);
    }
    return result;
  }
  throw projectError("PROJECT_INVALID_OPTION", `metadata at ${path} is not JSON serializable`, { field: "metadata" });
}

/** Validates and clones project metadata. Only JSON values are accepted. */
export function cloneMetadata(value: unknown, field = "metadata"): ProjectMetadata {
  if (value === undefined) return Object.freeze({});
  if (!isRecord(value)) {
    throw projectError("PROJECT_INVALID_OPTION", `${field} must be an object`, { field });
  }
  const result: Record<string, ProjectMetadataValue> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key.length === 0) {
      throw projectError("PROJECT_INVALID_OPTION", "metadata keys must not be empty", { field });
    }
    result[key] = cloneJsonValue(entry, `${field}.${key}`);
  }
  return Object.freeze(result);
}

export function isoNow(clock: () => Date): string {
  const date = clock();
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw projectError("PROJECT_INVALID_OPTION", "clock must return a valid Date");
  }
  return date.toISOString();
}
