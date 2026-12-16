import { NexusError } from "../../../core/engine/index.ts";

export type CloudConnectionState = "disconnected" | "connected";

/** Input for one cloud storage connection. Credentials are env variable names, never values. */
export interface CloudConnectionInput {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly baseUrl: string;
  /** Relative folder on the remote storage. Empty means the base folder. */
  readonly rootPath?: string;
  readonly usernameEnv?: string;
  readonly passwordEnv?: string;
  readonly tokenEnv?: string;
}

export interface CloudConnection extends CloudConnectionInput {
  readonly rootPath: string;
  readonly state: CloudConnectionState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CloudCredentials {
  readonly username?: string;
  readonly password?: string;
  readonly token?: string;
}

export interface CloudConnectionsOptions {
  /** Connections to load at start. */
  readonly connections?: readonly CloudConnectionInput[];
  /** Environment used to read credentials. Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly clock?: () => Date;
}

export interface CloudConnectionFilter {
  readonly provider?: string;
  readonly state?: CloudConnectionState;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PROVIDER_PATTERN = /^[a-z][a-z0-9_-]*$/;
const ENV_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const STATES: readonly CloudConnectionState[] = ["disconnected", "connected"];

function invalidConnection(message: string, details?: Record<string, unknown>): NexusError {
  return new NexusError("CLOUD_INVALID", message, details === undefined ? {} : { details });
}

function validateEnvName(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !ENV_PATTERN.test(value)) {
    throw invalidConnection(`${field} must be an upper-case environment variable name`, { field });
  }
  return value;
}

function validateRootPath(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.includes("\0") || value.includes("\\")) {
    throw invalidConnection("rootPath must be a relative path without backslashes", { field: "rootPath" });
  }
  const trimmed = value.replace(/\/+$/, "");
  if (trimmed.length === 0) return "";
  if (trimmed.startsWith("/")) {
    throw invalidConnection("rootPath must be a relative path", { field: "rootPath" });
  }
  const parts = trimmed.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw invalidConnection("rootPath must not contain empty, . or .. segments", { field: "rootPath" });
  }
  return parts.join("/");
}

function validateBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalidConnection("baseUrl must be a non-empty string", { field: "baseUrl" });
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalidConnection("baseUrl must be a valid URL", { field: "baseUrl" });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw invalidConnection("baseUrl must use http or https", { field: "baseUrl" });
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw invalidConnection("baseUrl must not contain credentials", { field: "baseUrl" });
  }
  return value.trim().replace(/\/+$/, "");
}

function validateInput(input: unknown): Required<CloudConnectionInput> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw invalidConnection("Connection must be an object");
  }
  const value = input as Record<string, unknown>;
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) {
    throw invalidConnection("id must match /^[a-z0-9][a-z0-9_-]*$/", { field: "id" });
  }
  if (typeof value.name !== "string" || value.name.trim().length === 0) {
    throw invalidConnection("name must be a non-empty string", { field: "name" });
  }
  if (typeof value.provider !== "string" || !PROVIDER_PATTERN.test(value.provider)) {
    throw invalidConnection("provider must match /^[a-z][a-z0-9_-]*$/", { field: "provider" });
  }
  const usernameEnv = validateEnvName(value.usernameEnv, "usernameEnv");
  const passwordEnv = validateEnvName(value.passwordEnv, "passwordEnv");
  const tokenEnv = validateEnvName(value.tokenEnv, "tokenEnv");
  if ((usernameEnv === undefined) !== (passwordEnv === undefined)) {
    throw invalidConnection("usernameEnv and passwordEnv must be set together", { field: "usernameEnv" });
  }
  if (usernameEnv === undefined && tokenEnv === undefined) {
    throw invalidConnection("Set tokenEnv or usernameEnv and passwordEnv", { field: "tokenEnv" });
  }
  return {
    id: value.id,
    name: value.name.trim(),
    provider: value.provider,
    baseUrl: validateBaseUrl(value.baseUrl),
    rootPath: validateRootPath(value.rootPath),
    usernameEnv: usernameEnv ?? "",
    passwordEnv: passwordEnv ?? "",
    tokenEnv: tokenEnv ?? "",
  };
}

/** Registry of cloud storage connections. It stores env variable names, not secrets. */
export class CloudConnectionsImpl {
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #clock: () => Date;
  readonly #connections = new Map<string, CloudConnection>();

  constructor(options: CloudConnectionsOptions = {}) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Cloud connection options must be an object");
    }
    if (options.env !== undefined && (typeof options.env !== "object" || options.env === null || Array.isArray(options.env))) {
      throw new NexusError("CLOUD_INVALID_OPTION", "env must be an object", { details: { field: "env" } });
    }
    if (options.clock !== undefined && typeof options.clock !== "function") {
      throw new NexusError("CLOUD_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    if (options.connections !== undefined && !Array.isArray(options.connections)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "connections must be an array", { details: { field: "connections" } });
    }
    this.#env = options.env ?? process.env;
    this.#clock = options.clock ?? (() => new Date());
    for (const input of options.connections ?? []) {
      this.add(input);
    }
  }

  add(input: CloudConnectionInput): CloudConnection {
    const valid = validateInput(input);
    if (this.#connections.has(valid.id)) {
      throw new NexusError("CLOUD_DUPLICATE", `Cloud connection already exists: ${valid.id}`, { details: { id: valid.id } });
    }
    const now = this.#clock().toISOString();
    const connection: CloudConnection = Object.freeze({ ...valid, state: "disconnected" as const, createdAt: now, updatedAt: now });
    this.#connections.set(valid.id, connection);
    return connection;
  }

  get(id: string): CloudConnection {
    const connection = typeof id === "string" ? this.#connections.get(id) : undefined;
    if (connection === undefined) {
      throw new NexusError("CLOUD_NOT_FOUND", `Cloud connection not found: ${String(id)}`, { details: { id } });
    }
    return connection;
  }

  list(filter: CloudConnectionFilter = {}): CloudConnection[] {
    if (typeof filter !== "object" || filter === null || Array.isArray(filter)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "Filter must be an object");
    }
    if (filter.provider !== undefined && typeof filter.provider !== "string") {
      throw new NexusError("CLOUD_INVALID_OPTION", "provider filter must be a string", { details: { field: "provider" } });
    }
    if (filter.state !== undefined && !STATES.includes(filter.state)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "state filter must be disconnected or connected", { details: { field: "state" } });
    }
    return [...this.#connections.values()].filter(
      (connection) =>
        (filter.provider === undefined || connection.provider === filter.provider) &&
        (filter.state === undefined || connection.state === filter.state),
    );
  }

  remove(id: string): void {
    if (typeof id !== "string" || !this.#connections.has(id)) {
      throw new NexusError("CLOUD_NOT_FOUND", `Cloud connection not found: ${String(id)}`, { details: { id } });
    }
    this.#connections.delete(id);
  }

  /** Reads credentials from env variable names. Returns only the fields that are configured. */
  credentials(id: string, env: Readonly<Record<string, string | undefined>> = this.#env): CloudCredentials {
    const connection = this.get(id);
    if (typeof env !== "object" || env === null || Array.isArray(env)) {
      throw new NexusError("CLOUD_INVALID_OPTION", "env must be an object", { details: { field: "env" } });
    }
    const token = connection.tokenEnv ? env[connection.tokenEnv] : undefined;
    const username = connection.usernameEnv ? env[connection.usernameEnv] : undefined;
    const password = connection.passwordEnv ? env[connection.passwordEnv] : undefined;
    const result: { username?: string; password?: string; token?: string } = {};
    if (typeof token === "string" && token.length > 0) result.token = token;
    if (typeof username === "string" && username.length > 0) result.username = username;
    if (typeof password === "string" && password.length > 0) result.password = password;
    return Object.freeze(result);
  }

  /** Marks the connection as connected after credentials were found in env. */
  connect(id: string): CloudConnection {
    const connection = this.get(id);
    const credentials = this.credentials(id);
    const hasToken = credentials.token !== undefined;
    const hasBasic = credentials.username !== undefined && credentials.password !== undefined;
    if (!hasToken && !hasBasic) {
      throw new NexusError("CLOUD_AUTH_FAILED", `No cloud credentials found in environment for: ${connection.id}`, {
        details: { id: connection.id },
      });
    }
    return this.#setState(connection, "connected");
  }

  disconnect(id: string): CloudConnection {
    return this.#setState(this.get(id), "disconnected");
  }

  isConnected(id: string): boolean {
    return this.get(id).state === "connected";
  }

  #setState(connection: CloudConnection, state: CloudConnectionState): CloudConnection {
    const updated: CloudConnection = Object.freeze({ ...connection, state, updatedAt: this.#clock().toISOString() });
    this.#connections.set(connection.id, updated);
    return updated;
  }
}

export function createCloudConnections(options: CloudConnectionsOptions = {}): CloudConnectionsImpl {
  return new CloudConnectionsImpl(options);
}
