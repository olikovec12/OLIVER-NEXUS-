import { randomBytes } from "node:crypto";
import { NexusError } from "../engine/index.ts";
import { RoleRegistry } from "./roles.ts";
import type { CreateUserInput, UpdateUserInput, User } from "./types.ts";
import {
  assertOptionsObject,
  invalidOption,
  validateFunction,
  validateId,
  validateName,
} from "./validation.ts";

export interface UserManagerOptions {
  readonly roles: RoleRegistry;
  readonly clock?: () => Date;
  readonly generateId?: () => string;
  readonly onChange?: (event: UserChangeEvent) => void;
}

export interface UserChangeEvent {
  readonly action: "user.created" | "user.updated" | "user.deleted";
  readonly userId: string;
}

export interface UserManagerDependencies {
  readonly clock: () => Date;
  readonly generateId: (() => string) | undefined;
  readonly onChange: ((event: UserChangeEvent) => void) | undefined;
}

function validateRoles(value: unknown, roles: RoleRegistry): readonly string[] {
  if (!Array.isArray(value)) throw invalidOption("roles must be an array of role ids", { field: "roles" });
  const unique: string[] = [];
  for (const item of value) {
    const roleId = validateId(item, "roles");
    if (!roles.hasRole(roleId)) {
      throw new NexusError("SEC_ROLE_NOT_FOUND", `Role not found: ${roleId}`, { details: { roleId } });
    }
    if (!unique.includes(roleId)) unique.push(roleId);
  }
  return Object.freeze(unique);
}

function freezeUser(user: User): User {
  return Object.freeze({
    id: user.id,
    name: user.name,
    roles: Object.freeze([...user.roles]),
    disabled: user.disabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  });
}

/** User accounts and their role assignments. Authentication and sessions are handled by `SecurityManager`. */
export class UserManager {
  readonly #users = new Map<string, User>();
  readonly #roles: RoleRegistry;
  readonly #clock: () => Date;
  readonly #generateId: () => string;
  readonly #onChange: ((event: UserChangeEvent) => void) | undefined;

  constructor(options: UserManagerOptions) {
    const opts = assertOptionsObject(options);
    const roles = opts["roles"];
    if (!(roles instanceof RoleRegistry)) {
      throw invalidOption("roles must be a RoleRegistry instance", { field: "roles" });
    }
    if (opts["clock"] !== undefined && typeof opts["clock"] !== "function") {
      throw invalidOption("clock must be a function", { field: "clock" });
    }
    if (opts["generateId"] !== undefined) validateFunction(opts["generateId"], "generateId");
    if (opts["onChange"] !== undefined) validateFunction(opts["onChange"], "onChange");
    this.#roles = roles;
    this.#clock = (opts["clock"] as (() => Date) | undefined) ?? (() => new Date());
    this.#generateId = (opts["generateId"] as (() => string) | undefined) ?? (() => `user-${randomBytes(6).toString("hex")}`);
    this.#onChange = opts["onChange"] as ((event: UserChangeEvent) => void) | undefined;
  }

  createUser(input: CreateUserInput): User {
    if (typeof input !== "object" || input === null) throw invalidOption("User input must be an object", { field: "user" });
    const id = input.id === undefined ? validateId(this.#generateId(), "id") : validateId(input.id, "id");
    if (this.#users.has(id)) {
      throw new NexusError("SEC_USER_EXISTS", `User already exists: ${id}`, { details: { userId: id } });
    }
    const name = validateName(input.name, "name");
    const roleIds = input.roles === undefined ? [] : validateRoles(input.roles, this.#roles);
    if (input.disabled !== undefined && typeof input.disabled !== "boolean") {
      throw invalidOption("disabled must be a boolean", { field: "disabled" });
    }
    const timestamp = this.#clock().toISOString();
    const user = freezeUser({
      id,
      name,
      roles: roleIds,
      disabled: input.disabled ?? false,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    this.#users.set(id, user);
    this.#onChange?.({ action: "user.created", userId: id });
    return user;
  }

  getUser(userId: string): User | undefined {
    return typeof userId === "string" ? this.#users.get(userId) : undefined;
  }

  requireUser(userId: string): User {
    const user = this.getUser(userId);
    if (user === undefined) {
      throw new NexusError("SEC_USER_NOT_FOUND", `User not found: ${String(userId)}`, { details: { userId } });
    }
    return user;
  }

  listUsers(): User[] {
    return [...this.#users.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  updateUser(userId: string, changes: UpdateUserInput): User {
    const existing = this.requireUser(userId);
    if (typeof changes !== "object" || changes === null || Array.isArray(changes)) {
      throw invalidOption("changes must be an object", { field: "changes" });
    }
    const name = changes.name === undefined ? existing.name : validateName(changes.name, "name");
    const roleIds = changes.roles === undefined ? existing.roles : validateRoles(changes.roles, this.#roles);
    if (changes.disabled !== undefined && typeof changes.disabled !== "boolean") {
      throw invalidOption("disabled must be a boolean", { field: "disabled" });
    }
    const updated = freezeUser({
      ...existing,
      name,
      roles: roleIds,
      disabled: changes.disabled ?? existing.disabled,
      updatedAt: this.#clock().toISOString(),
    });
    this.#users.set(userId, updated);
    this.#onChange?.({ action: "user.updated", userId });
    return updated;
  }

  assignRole(userId: string, roleId: string): User {
    const existing = this.requireUser(userId);
    const validRoleId = validateId(roleId, "roleId");
    if (!this.#roles.hasRole(validRoleId)) {
      throw new NexusError("SEC_ROLE_NOT_FOUND", `Role not found: ${validRoleId}`, { details: { roleId: validRoleId } });
    }
    if (existing.roles.includes(validRoleId)) return existing;
    return this.updateUser(userId, { roles: [...existing.roles, validRoleId] });
  }

  revokeRole(userId: string, roleId: string): User {
    const existing = this.requireUser(userId);
    const validRoleId = validateId(roleId, "roleId");
    if (!existing.roles.includes(validRoleId)) return existing;
    return this.updateUser(userId, { roles: existing.roles.filter((role) => role !== validRoleId) });
  }

  deleteUser(userId: string): boolean {
    const existing = this.getUser(userId);
    if (existing === undefined) return false;
    this.#users.delete(userId);
    this.#onChange?.({ action: "user.deleted", userId });
    return true;
  }
}
