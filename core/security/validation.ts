import { NexusError } from "../engine/index.ts";
import { PERMISSION_PATTERN, SECURITY_ID_PATTERN } from "./types.ts";

export function invalidOption(message: string, details: Readonly<Record<string, unknown>> = {}): NexusError {
  return new NexusError("SEC_INVALID_OPTION", message, { details });
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

export function assertOptionsObject(value: unknown, name = "options"): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw invalidOption(`${name} must be a plain object`, { field: name });
  return value;
}

export function validateId(value: unknown, field: string): string {
  if (typeof value !== "string" || !SECURITY_ID_PATTERN.test(value)) {
    throw invalidOption(`${field} must match ${String(SECURITY_ID_PATTERN)}`, { field });
  }
  return value;
}

export function validateName(value: unknown, field: string, maxLength = 128): string {
  if (typeof value !== "string") throw invalidOption(`${field} must be a string`, { field });
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw invalidOption(`${field} must be a non-empty string of at most ${maxLength} characters`, { field });
  }
  return trimmed;
}

export function validateText(value: unknown, field: string, maxLength = 1024): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw invalidOption(`${field} must be a non-empty string of at most ${maxLength} characters`, { field });
  }
  return value;
}

export function validatePermission(value: unknown, field = "permission"): string {
  if (typeof value !== "string" || !PERMISSION_PATTERN.test(value)) {
    throw invalidOption(`${field} must be a permission name such as "files.read", "files.*" or "*"`, { field });
  }
  return value;
}

export function validatePermissionList(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value)) throw invalidOption(`${field} must be an array of permissions`, { field });
  const unique: string[] = [];
  for (const item of value) {
    const permission = validatePermission(item, field);
    if (!unique.includes(permission)) unique.push(permission);
  }
  return Object.freeze(unique);
}

export function validatePositiveNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw invalidOption(`${field} must be a positive finite number`, { field });
  }
  return value;
}

export function validateNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw invalidOption(`${field} must be a non-negative integer`, { field });
  }
  return value;
}

export function validateFunction(value: unknown, field: string): (...args: never[]) => unknown {
  if (typeof value !== "function") throw invalidOption(`${field} must be a function`, { field });
  return value as (...args: never[]) => unknown;
}
