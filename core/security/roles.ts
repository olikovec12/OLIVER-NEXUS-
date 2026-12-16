import { NexusError } from "../engine/index.ts";
import type { Role, RoleInput } from "./types.ts";
import {
  assertOptionsObject,
  invalidOption,
  validateId,
  validateName,
  validatePermissionList,
} from "./validation.ts";

/** Built-in roles. Their permissions are fixed. */
export const BUILT_IN_ROLES: readonly RoleInput[] = Object.freeze([
  {
    id: "admin",
    name: "Administrator",
    description: "Full access to every part of the platform, including security settings.",
    permissions: ["*"],
  },
  {
    id: "operator",
    name: "Operator",
    description: "Runs automated operations, manages projects, connectors, workflows and cloud data.",
    permissions: [
      "files.*",
      "projects.manage",
      "database.manage",
      "connectors.*",
      "ai.use",
      "workflow.*",
      "cloud.manage",
      "system.confirm",
    ],
  },
  {
    id: "user",
    name: "User",
    description: "Works with files, projects, workflows and approved connectors.",
    permissions: [
      "files.read",
      "files.write",
      "files.delete",
      "projects.manage",
      "connectors.execute",
      "ai.use",
      "workflow.manage",
      "workflow.run",
      "cloud.manage",
      "system.confirm",
    ],
  },
  {
    id: "viewer",
    name: "Viewer",
    description: "Reads files only.",
    permissions: ["files.read"],
  },
]);

export interface RoleChangeEvent {
  readonly action: "role.created" | "role.updated" | "role.deleted";
  readonly roleId: string;
}

export interface RoleRegistryOptions {
  /** Extra roles defined at startup. They cannot replace built-in role ids. */
  readonly roles?: readonly RoleInput[];
  readonly onChange?: (event: RoleChangeEvent) => void;
}

/** Returns `true` when `granted` covers `required`. Supports `*` and namespace wildcards such as `files.*`. */
export function permissionMatches(granted: string, required: string): boolean {
  if (granted === "*" || granted === required) return true;
  if (granted.endsWith(".*")) return required.startsWith(granted.slice(0, -1));
  return false;
}

export function permissionsCover(granted: readonly string[], required: readonly string[]): boolean {
  return required.every((permission) => granted.some((candidate) => permissionMatches(candidate, permission)));
}

function freezeRole(input: RoleInput, builtIn: boolean): Role {
  return Object.freeze({
    id: input.id,
    name: input.name,
    ...(input.description === undefined ? {} : { description: input.description }),
    permissions: Object.freeze([...input.permissions]),
    builtIn,
  });
}

function normalizeRole(input: RoleInput, builtIn: boolean): Role {
  if (typeof input !== "object" || input === null) throw invalidOption("Role must be an object", { field: "role" });
  const id = validateId(input.id, "id");
  const name = validateName(input.name, "name");
  const permissions = validatePermissionList(input.permissions, "permissions");
  const description = input.description === undefined ? undefined : validateName(input.description, "description", 512);
  return freezeRole({ id, name, ...(description === undefined ? {} : { description }), permissions }, builtIn);
}

/** Named roles with permission lists. Built-in roles are read-only; custom roles can be added and changed. */
export class RoleRegistry {
  readonly #roles = new Map<string, Role>();
  readonly #onChange: ((event: RoleChangeEvent) => void) | undefined;

  constructor(options: RoleRegistryOptions = {}) {
    const opts = assertOptionsObject(options);
    if (opts["onChange"] !== undefined && typeof opts["onChange"] !== "function") {
      throw invalidOption("onChange must be a function", { field: "onChange" });
    }
    this.#onChange = opts["onChange"] as ((event: RoleChangeEvent) => void) | undefined;
    for (const role of BUILT_IN_ROLES) {
      this.#roles.set(role.id, normalizeRole(role, true));
    }
    const extra = opts["roles"];
    if (extra !== undefined) {
      if (!Array.isArray(extra)) throw invalidOption("roles must be an array", { field: "roles" });
      for (const item of extra as readonly RoleInput[]) {
        const role = normalizeRole(item, false);
        if (this.#roles.has(role.id)) throw new NexusError("SEC_ROLE_EXISTS", `Role already exists: ${role.id}`, { details: { roleId: role.id } });
        this.#roles.set(role.id, role);
      }
    }
  }

  hasRole(roleId: string): boolean {
    return typeof roleId === "string" && this.#roles.has(roleId);
  }

  getRole(roleId: string): Role | undefined {
    return typeof roleId === "string" ? this.#roles.get(roleId) : undefined;
  }

  requireRole(roleId: string): Role {
    const role = this.getRole(roleId);
    if (role === undefined) {
      throw new NexusError("SEC_ROLE_NOT_FOUND", `Role not found: ${String(roleId)}`, { details: { roleId } });
    }
    return role;
  }

  listRoles(): Role[] {
    return [...this.#roles.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  createRole(input: RoleInput): Role {
    const role = normalizeRole(input, false);
    if (this.#roles.has(role.id)) {
      throw new NexusError("SEC_ROLE_EXISTS", `Role already exists: ${role.id}`, { details: { roleId: role.id } });
    }
    this.#roles.set(role.id, role);
    this.#onChange?.({ action: "role.created", roleId: role.id });
    return role;
  }

  updateRole(roleId: string, changes: { name?: string; description?: string; permissions?: readonly string[] }): Role {
    const existing = this.requireRole(roleId);
    if (existing.builtIn) {
      throw invalidOption(`Built-in role cannot be changed: ${roleId}`, { roleId });
    }
    if (typeof changes !== "object" || changes === null || Array.isArray(changes)) {
      throw invalidOption("changes must be an object", { field: "changes" });
    }
    const name = changes.name === undefined ? existing.name : validateName(changes.name, "name");
    const description =
      changes.description === undefined ? existing.description : validateName(changes.description, "description", 512);
    const permissions =
      changes.permissions === undefined ? existing.permissions : validatePermissionList(changes.permissions, "permissions");
    const updated = freezeRole(
      { id: existing.id, name, ...(description === undefined ? {} : { description }), permissions },
      false,
    );
    this.#roles.set(roleId, updated);
    this.#onChange?.({ action: "role.updated", roleId });
    return updated;
  }

  deleteRole(roleId: string): boolean {
    const existing = this.getRole(roleId);
    if (existing === undefined) return false;
    if (existing.builtIn) throw invalidOption(`Built-in role cannot be deleted: ${roleId}`, { roleId });
    this.#roles.delete(roleId);
    this.#onChange?.({ action: "role.deleted", roleId });
    return true;
  }

  /** Resolves role ids into one de-duplicated permission list. Unknown role ids throw `SEC_ROLE_NOT_FOUND`. */
  resolvePermissions(roleIds: readonly string[]): string[] {
    const permissions: string[] = [];
    for (const roleId of roleIds) {
      const role = this.requireRole(roleId);
      for (const permission of role.permissions) {
        if (!permissions.includes(permission)) permissions.push(permission);
      }
    }
    return permissions;
  }
}

export function createRoleRegistry(options?: RoleRegistryOptions): RoleRegistry {
  return new RoleRegistry(options);
}
