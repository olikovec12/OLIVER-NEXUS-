import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { dirname } from "node:path";
import { NexusError, toError, type Logger } from "../engine/index.ts";
import { assertOptionsObject, invalidOption, validateFunction, validateName } from "./validation.ts";

const SECRET_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;
const MAX_SECRET_LENGTH = 1024 * 1024;

export interface SecretMetadata {
  readonly name: string;
  readonly description?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SecretSetOptions {
  readonly description?: string;
}

export interface SecretChangeEvent {
  readonly action: "secret.created" | "secret.updated" | "secret.deleted" | "secret.cleared";
  readonly name?: string;
}

export interface SecretManagerOptions {
  /** Encrypted file used for persistence. Without it, secrets live in memory only. */
  readonly filePath?: string;
  /** Master key for file encryption. Required when `filePath` is set. Never stored by the manager. */
  readonly masterKey?: string;
  readonly clock?: () => Date;
  readonly logger?: Logger;
  readonly onChange?: (event: SecretChangeEvent) => void;
}

interface SecretRecord {
  readonly value: string;
  readonly description?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface EncryptedPayload {
  readonly version: 1;
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}

interface PlainPayload {
  readonly version: 1;
  readonly secrets: Record<string, { value: string; description?: string; createdAt: string; updatedAt: string }>;
}

function validateSecretName(name: unknown): string {
  if (typeof name !== "string" || !SECRET_NAME_PATTERN.test(name)) {
    throw invalidOption("Secret name must start with a letter and use letters, digits, '.', '_' or '-' (at most 128 characters)", {
      field: "name",
    });
  }
  return name;
}

function validateSecretValue(value: unknown, field = "value"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SECRET_LENGTH) {
    throw invalidOption(`${field} must be a non-empty string of at most ${MAX_SECRET_LENGTH} characters`, { field });
  }
  return value;
}

function encryptPayload(plaintext: string, masterKey: string, salt: Buffer): EncryptedPayload {
  const key = scryptSync(masterKey, salt, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: data.toString("base64"),
  };
}

function decryptPayload(payload: EncryptedPayload, masterKey: string): string {
  const salt = Buffer.from(payload.salt, "base64");
  const iv = Buffer.from(payload.iv, "base64");
  const tag = Buffer.from(payload.tag, "base64");
  const data = Buffer.from(payload.data, "base64");
  const key = scryptSync(masterKey, salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    record["version"] === 1 &&
    typeof record["salt"] === "string" &&
    typeof record["iv"] === "string" &&
    typeof record["tag"] === "string" &&
    typeof record["data"] === "string"
  );
}

function metadataFor(record: SecretRecord, name: string): SecretMetadata {
  return Object.freeze({
    name,
    ...(record.description === undefined ? {} : { description: record.description }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

function writeFilePrivate(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(tempPath, filePath);
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // chmod is best effort on platforms that do not support POSIX modes.
    }
  } catch (error) {
    try {
      if (existsSync(tempPath)) unlinkSync(tempPath);
    } catch {
      // Ignore cleanup errors and keep the original failure.
    }
    throw error;
  }
}

/**
 * Secret key manager. Values are kept in memory and, when `filePath` is set,
 * encrypted at rest with AES-256-GCM using a key derived from `masterKey`
 * with scrypt. Secret values are never logged, listed or returned by metadata.
 */
export class SecretManager {
  readonly #records = new Map<string, SecretRecord>();
  readonly #filePath: string | undefined;
  readonly #masterKey: string | undefined;
  readonly #clock: () => Date;
  readonly #logger: Logger | undefined;
  readonly #onChange: ((event: SecretChangeEvent) => void) | undefined;

  constructor(options: SecretManagerOptions = {}) {
    const opts = assertOptionsObject(options);
    const filePath = opts["filePath"];
    if (filePath !== undefined) {
      if (typeof filePath !== "string" || filePath.trim().length === 0 || filePath.includes("\0")) {
        throw invalidOption("filePath must be a non-empty path string", { field: "filePath" });
      }
    }
    const masterKey = opts["masterKey"];
    if (masterKey !== undefined && (typeof masterKey !== "string" || masterKey.length === 0)) {
      throw invalidOption("masterKey must be a non-empty string", { field: "masterKey" });
    }
    if (filePath !== undefined && masterKey === undefined) {
      throw invalidOption("masterKey is required when filePath is set", { field: "masterKey" });
    }
    if (opts["clock"] !== undefined) validateFunction(opts["clock"], "clock");
    if (opts["onChange"] !== undefined) validateFunction(opts["onChange"], "onChange");
    if (opts["logger"] !== undefined && (typeof opts["logger"] !== "object" || opts["logger"] === null)) {
      throw invalidOption("logger must be a Logger", { field: "logger" });
    }
    this.#filePath = filePath as string | undefined;
    this.#masterKey = masterKey as string | undefined;
    this.#clock = (opts["clock"] as (() => Date) | undefined) ?? (() => new Date());
    this.#logger = opts["logger"] as Logger | undefined;
    this.#onChange = opts["onChange"] as ((event: SecretChangeEvent) => void) | undefined;
    if (this.#filePath !== undefined) this.#load();
  }

  get size(): number {
    return this.#records.size;
  }

  get encryptedAtRest(): boolean {
    return this.#filePath !== undefined;
  }

  get filePath(): string | undefined {
    return this.#filePath;
  }

  set(name: string, value: string, options?: SecretSetOptions): SecretMetadata {
    const validName = validateSecretName(name);
    const validValue = validateSecretValue(value);
    let description: string | undefined;
    if (options !== undefined) {
      if (typeof options !== "object" || options === null || Array.isArray(options)) {
        throw invalidOption("options must be an object", { field: "options" });
      }
      if (options.description !== undefined) description = validateName(options.description, "description", 256);
    }
    const existing = this.#records.get(validName);
    const timestamp = this.#clock().toISOString();
    const record: SecretRecord = {
      value: validValue,
      ...(description !== undefined ? { description } : existing?.description !== undefined ? { description: existing.description } : {}),
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };
    this.#mutate(validName, record);
    this.#logger?.info(existing === undefined ? "Secret stored" : "Secret updated", { name: validName });
    this.#onChange?.({ action: existing === undefined ? "secret.created" : "secret.updated", name: validName });
    return metadataFor(record, validName);
  }

  get(name: string): string {
    const validName = validateSecretName(name);
    const record = this.#records.get(validName);
    if (record === undefined) {
      throw new NexusError("SEC_SECRET_NOT_FOUND", `Secret not found: ${validName}`, { details: { name: validName } });
    }
    return record.value;
  }

  getOptional(name: string): string | undefined {
    const validName = validateSecretName(name);
    return this.#records.get(validName)?.value;
  }

  has(name: string): boolean {
    return this.getOptional(name) !== undefined;
  }

  require(name: string): string {
    return this.get(name);
  }

  rotate(name: string, newValue: string): SecretMetadata {
    const validName = validateSecretName(name);
    if (!this.#records.has(validName)) {
      throw new NexusError("SEC_SECRET_NOT_FOUND", `Secret not found: ${validName}`, { details: { name: validName } });
    }
    return this.set(validName, newValue);
  }

  delete(name: string): boolean {
    const validName = validateSecretName(name);
    if (!this.#records.has(validName)) return false;
    this.#mutate(validName);
    this.#logger?.info("Secret deleted", { name: validName });
    this.#onChange?.({ action: "secret.deleted", name: validName });
    return true;
  }

  /** Returns metadata only. Values are never included. */
  list(prefix?: string): SecretMetadata[] {
    if (prefix !== undefined && typeof prefix !== "string") {
      throw invalidOption("prefix must be a string", { field: "prefix" });
    }
    const result: SecretMetadata[] = [];
    for (const [name, record] of this.#records) {
      if (prefix !== undefined && !name.startsWith(prefix)) continue;
      result.push(metadataFor(record, name));
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  clear(): number {
    const count = this.#records.size;
    if (count === 0) return 0;
    const snapshot = new Map(this.#records);
    this.#records.clear();
    try {
      this.#persist();
    } catch (error) {
      this.#records.clear();
      for (const [name, record] of snapshot) this.#records.set(name, record);
      throw error;
    }
    this.#logger?.info("Secret store cleared");
    this.#onChange?.({ action: "secret.cleared" });
    return count;
  }

  #mutate(name: string, record?: SecretRecord): void {
    const previous = this.#records.get(name);
    if (record === undefined) this.#records.delete(name);
    else this.#records.set(name, record);
    try {
      this.#persist();
    } catch (error) {
      if (previous === undefined) this.#records.delete(name);
      else this.#records.set(name, previous);
      throw error;
    }
  }

  #load(): void {
    const filePath = this.#filePath;
    const masterKey = this.#masterKey;
    if (filePath === undefined || masterKey === undefined) return;
    if (!existsSync(filePath)) return;
    try {
      const raw = readFileSync(filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (!isEncryptedPayload(parsed)) throw new Error("Unsupported secret store format");
      const plaintext = decryptPayload(parsed, masterKey);
      const data: unknown = JSON.parse(plaintext);
      if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("Invalid secret store payload");
      const payload = data as Partial<PlainPayload>;
      if (payload.version !== 1 || typeof payload.secrets !== "object" || payload.secrets === null || Array.isArray(payload.secrets)) {
        throw new Error("Invalid secret store payload");
      }
      for (const [name, entry] of Object.entries(payload.secrets)) {
        validateSecretName(name);
        if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error(`Invalid secret entry: ${name}`);
        const record = entry as Record<string, unknown>;
        if (typeof record["value"] !== "string" || record["value"].length === 0) throw new Error(`Invalid secret value: ${name}`);
        if (typeof record["createdAt"] !== "string" || typeof record["updatedAt"] !== "string") {
          throw new Error(`Invalid secret timestamps: ${name}`);
        }
        if (record["description"] !== undefined && typeof record["description"] !== "string") {
          throw new Error(`Invalid secret description: ${name}`);
        }
        this.#records.set(name, {
          value: record["value"],
          ...(record["description"] === undefined ? {} : { description: record["description"] }),
          createdAt: record["createdAt"],
          updatedAt: record["updatedAt"],
        });
      }
    } catch (cause) {
      this.#records.clear();
      throw new NexusError("SEC_SECRET_STORE_FAILED", "Failed to load the secret store. Check the file and the master key.", {
        cause: toError(cause),
        details: { filePath },
      });
    }
  }

  #persist(): void {
    const filePath = this.#filePath;
    const masterKey = this.#masterKey;
    if (filePath === undefined || masterKey === undefined) return;
    try {
      const secrets: PlainPayload["secrets"] = {};
      for (const [name, record] of this.#records) {
        secrets[name] = {
          value: record.value,
          ...(record.description === undefined ? {} : { description: record.description }),
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        };
      }
      const plaintext = JSON.stringify({ version: 1, secrets } satisfies PlainPayload);
      const encrypted = encryptPayload(plaintext, masterKey, randomBytes(16));
      writeFilePrivate(filePath, JSON.stringify(encrypted));
    } catch (cause) {
      throw new NexusError("SEC_SECRET_STORE_FAILED", "Failed to write the secret store.", {
        cause: toError(cause),
        details: { filePath },
      });
    }
  }
}

export function createSecretManager(options?: SecretManagerOptions): SecretManager {
  return new SecretManager(options);
}
