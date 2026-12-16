import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { DEFAULT_SENSITIVE_KEYS, NexusError, REDACTED, toError, type Logger } from "../engine/index.ts";
import type { SecretManager } from "./secrets.ts";
import { assertOptionsObject, invalidOption, validateFunction } from "./validation.ts";

const CONFIG_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;
const SECRET_CONFIG_PREFIX = "config.";

export interface SecureConfigOptions {
  /** Optional JSON file for non-sensitive entries. Sensitive entries are never written in plain text. */
  readonly filePath?: string;
  /** Secret manager for sensitive entries. Without it, sensitive entries stay in memory only. */
  readonly secrets?: SecretManager;
  readonly sensitiveKeys?: readonly string[];
  readonly clock?: () => Date;
  readonly logger?: Logger;
  readonly onChange?: (event: SecureConfigChangeEvent) => void;
}

export interface SecureConfigChangeEvent {
  readonly action: "config.set" | "config.deleted";
  readonly key: string;
  readonly sensitive: boolean;
}

export interface SecureConfigEntry {
  readonly key: string;
  /** Real value for normal entries; `[REDACTED]` for sensitive entries. */
  readonly value: unknown;
  readonly sensitive: boolean;
  readonly updatedAt: string;
}

export interface SecureConfigSetOptions {
  /** Overrides automatic sensitivity detection for this key. */
  readonly sensitive?: boolean;
}

interface StoredConfigEntry {
  readonly value: unknown;
  readonly sensitive: boolean;
  readonly updatedAt: string;
}

interface PlainConfigFile {
  readonly version: 1;
  readonly entries: Record<string, { value: unknown; updatedAt: string }>;
}

function validateConfigKey(key: unknown): string {
  if (typeof key !== "string" || !CONFIG_KEY_PATTERN.test(key)) {
    throw invalidOption("Config key must start with a letter and use letters, digits, '.', '_' or '-' (at most 128 characters)", {
      field: "key",
    });
  }
  return key;
}

function serializeValue(value: unknown): string {
  if (value === undefined) throw invalidOption("Config value must be JSON-serializable (undefined is not allowed)", { field: "value" });
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch (cause) {
    throw new NexusError("SEC_INVALID_OPTION", "Config value must be JSON-serializable", {
      cause: toError(cause),
      details: { field: "value" },
    });
  }
  if (serialized === undefined) {
    throw invalidOption("Config value must be JSON-serializable", { field: "value" });
  }
  return serialized;
}

function cloneJson(value: unknown): unknown {
  return JSON.parse(serializeValue(value)) as unknown;
}

function writePrivateFile(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(tempPath, filePath);
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // Best effort on platforms without POSIX modes.
    }
  } catch (error) {
    try {
      if (existsSync(tempPath)) unlinkSync(tempPath);
    } catch {
      // Keep the original error.
    }
    throw error;
  }
}

/**
 * Configuration store with automatic secret classification. Sensitive keys are
 * stored encrypted through a `SecretManager` (or kept in memory when no secret
 * manager is given) and are always masked in listings and snapshots.
 */
export class SecureConfigStore {
  readonly #entries = new Map<string, StoredConfigEntry>();
  readonly #filePath: string | undefined;
  readonly #secrets: SecretManager | undefined;
  readonly #sensitiveKeys: readonly string[];
  readonly #clock: () => Date;
  readonly #logger: Logger | undefined;
  readonly #onChange: ((event: SecureConfigChangeEvent) => void) | undefined;

  constructor(options: SecureConfigOptions = {}) {
    const opts = assertOptionsObject(options);
    const filePath = opts["filePath"];
    if (filePath !== undefined && (typeof filePath !== "string" || filePath.trim().length === 0 || filePath.includes("\0"))) {
      throw invalidOption("filePath must be a non-empty path string", { field: "filePath" });
    }
    const secrets = opts["secrets"];
    if (secrets !== undefined && (typeof secrets !== "object" || secrets === null || typeof (secrets as SecretManager).get !== "function")) {
      throw invalidOption("secrets must be a SecretManager", { field: "secrets" });
    }
    const sensitiveKeys = opts["sensitiveKeys"];
    if (sensitiveKeys !== undefined && !Array.isArray(sensitiveKeys)) {
      throw invalidOption("sensitiveKeys must be an array of strings", { field: "sensitiveKeys" });
    }
    if (sensitiveKeys !== undefined && (sensitiveKeys as readonly unknown[]).some((key) => typeof key !== "string" || key.length === 0)) {
      throw invalidOption("sensitiveKeys must contain non-empty strings", { field: "sensitiveKeys" });
    }
    if (opts["clock"] !== undefined) validateFunction(opts["clock"], "clock");
    if (opts["onChange"] !== undefined) validateFunction(opts["onChange"], "onChange");
    this.#filePath = filePath as string | undefined;
    this.#secrets = secrets as SecretManager | undefined;
    const normalizer = (key: string): string => key.toLowerCase().replace(/[-_.\s]/g, "");
    this.#sensitiveKeys = [...DEFAULT_SENSITIVE_KEYS, ...((sensitiveKeys as readonly string[] | undefined) ?? [])].map(normalizer);
    this.#clock = (opts["clock"] as (() => Date) | undefined) ?? (() => new Date());
    this.#logger = opts["logger"] as Logger | undefined;
    this.#onChange = opts["onChange"] as ((event: SecureConfigChangeEvent) => void) | undefined;
    this.#load();
  }

  isSensitiveKey(key: string): boolean {
    const validKey = validateConfigKey(key);
    const normalized = validKey.toLowerCase().replace(/[-_.\s]/g, "");
    return this.#sensitiveKeys.some((fragment) => normalized.includes(fragment));
  }

  set(key: string, value: unknown, options?: SecureConfigSetOptions): SecureConfigEntry {
    const validKey = validateConfigKey(key);
    let explicit: boolean | undefined;
    if (options !== undefined) {
      if (typeof options !== "object" || options === null || Array.isArray(options)) {
        throw invalidOption("options must be an object", { field: "options" });
      }
      if (options.sensitive !== undefined) {
        if (typeof options.sensitive !== "boolean") throw invalidOption("sensitive must be a boolean", { field: "sensitive" });
        explicit = options.sensitive;
      }
    }
    const sensitive = explicit ?? this.isSensitiveKey(validKey);
    const serialized = serializeValue(value);
    const storedValue = JSON.parse(serialized) as unknown;
    const previous = this.#entries.get(validKey);
    const updatedAt = this.#clock().toISOString();
    const next: StoredConfigEntry = { value: storedValue, sensitive, updatedAt };

    try {
      if (sensitive && this.#secrets !== undefined) {
        this.#secrets.set(`${SECRET_CONFIG_PREFIX}${validKey}`, serialized, {
          description: `Secure configuration: ${validKey}`,
        });
      } else if (!sensitive && this.#secrets !== undefined && previous?.sensitive === true) {
        this.#secrets.delete(`${SECRET_CONFIG_PREFIX}${validKey}`);
      }
      this.#entries.set(validKey, next);
      this.#persist();
    } catch (error) {
      this.#restore(validKey, previous);
      throw error;
    }
    this.#logger?.debug("Secure configuration updated", { key: validKey, sensitive });
    this.#onChange?.({ action: "config.set", key: validKey, sensitive });
    return this.#entryView(validKey, next);
  }

  get(key: string): unknown {
    const validKey = validateConfigKey(key);
    const entry = this.#entries.get(validKey);
    return entry === undefined ? undefined : cloneJson(entry.value);
  }

  getEntry(key: string): SecureConfigEntry | undefined {
    const validKey = validateConfigKey(key);
    const entry = this.#entries.get(validKey);
    return entry === undefined ? undefined : this.#entryView(validKey, entry);
  }

  has(key: string): boolean {
    return this.#entries.has(validateConfigKey(key));
  }

  list(): SecureConfigEntry[] {
    return [...this.#entries.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => this.#entryView(key, entry));
  }

  snapshot(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of this.#entries) {
      result[key] = entry.sensitive ? REDACTED : cloneJson(entry.value);
    }
    return result;
  }

  delete(key: string): boolean {
    const validKey = validateConfigKey(key);
    const previous = this.#entries.get(validKey);
    if (previous === undefined) return false;
    try {
      if (previous.sensitive && this.#secrets !== undefined) {
        this.#secrets.delete(`${SECRET_CONFIG_PREFIX}${validKey}`);
      }
      this.#entries.delete(validKey);
      this.#persist();
    } catch (error) {
      this.#restore(validKey, previous);
      throw error;
    }
    this.#logger?.debug("Secure configuration deleted", { key: validKey, sensitive: previous.sensitive });
    this.#onChange?.({ action: "config.deleted", key: validKey, sensitive: previous.sensitive });
    return true;
  }

  #entryView(key: string, entry: StoredConfigEntry): SecureConfigEntry {
    return Object.freeze({
      key,
      value: entry.sensitive ? REDACTED : cloneJson(entry.value),
      sensitive: entry.sensitive,
      updatedAt: entry.updatedAt,
    });
  }

  #restore(key: string, previous: StoredConfigEntry | undefined): void {
    const secrets = this.#secrets;
    const secretName = `${SECRET_CONFIG_PREFIX}${key}`;
    if (secrets !== undefined) {
      try {
        if (previous?.sensitive === true) {
          secrets.set(secretName, serializeValue(previous.value), { description: `Secure configuration: ${key}` });
        } else {
          secrets.delete(secretName);
        }
      } catch {
        // Keep the original failure.
      }
    }
    if (previous === undefined) this.#entries.delete(key);
    else this.#entries.set(key, previous);
    try {
      this.#persist();
    } catch {
      // Keep the original failure.
    }
  }

  #load(): void {
    const filePath = this.#filePath;
    if (filePath !== undefined && existsSync(filePath)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("Invalid config file");
        const file = parsed as Partial<PlainConfigFile>;
        if (file.version !== 1 || typeof file.entries !== "object" || file.entries === null || Array.isArray(file.entries)) {
          throw new Error("Invalid config file");
        }
        for (const [key, value] of Object.entries(file.entries)) {
          validateConfigKey(key);
          if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`Invalid config entry: ${key}`);
          const record = value as Record<string, unknown>;
          if (typeof record["updatedAt"] !== "string") throw new Error(`Invalid config timestamp: ${key}`);
          this.#entries.set(key, {
            value: cloneJson(record["value"]),
            sensitive: this.isSensitiveKey(key),
            updatedAt: record["updatedAt"],
          });
        }
      } catch (cause) {
        this.#entries.clear();
        throw new NexusError("SEC_STORAGE_FAILED", "Failed to load the configuration store.", {
          cause: toError(cause),
          details: { filePath },
        });
      }
    }
    const secrets = this.#secrets;
    if (secrets !== undefined) {
      for (const metadata of secrets.list(SECRET_CONFIG_PREFIX)) {
        const key = metadata.name.slice(SECRET_CONFIG_PREFIX.length);
        if (!CONFIG_KEY_PATTERN.test(key)) continue;
        const raw = secrets.get(metadata.name);
        let value: unknown;
        try {
          value = JSON.parse(raw) as unknown;
        } catch (cause) {
          throw new NexusError("SEC_STORAGE_FAILED", `Failed to parse secure configuration value: ${key}`, {
            cause: toError(cause),
            details: { key },
          });
        }
        this.#entries.set(key, { value, sensitive: true, updatedAt: metadata.updatedAt });
      }
    }
  }

  #persist(): void {
    const filePath = this.#filePath;
    if (filePath === undefined) return;
    const entries: PlainConfigFile["entries"] = {};
    for (const [key, entry] of this.#entries) {
      if (entry.sensitive) continue;
      entries[key] = { value: entry.value, updatedAt: entry.updatedAt };
    }
    const payload: PlainConfigFile = { version: 1, entries };
    try {
      writePrivateFile(filePath, JSON.stringify(payload));
    } catch (cause) {
      throw new NexusError("SEC_STORAGE_FAILED", "Failed to save the configuration store.", {
        cause: toError(cause),
        details: { filePath },
      });
    }
  }
}

export function createSecureConfigStore(options?: SecureConfigOptions): SecureConfigStore {
  return new SecureConfigStore(options);
}
