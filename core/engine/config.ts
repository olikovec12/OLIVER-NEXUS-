import { NexusError } from "./errors.ts";
import { REDACTED } from "./redaction.ts";

export type ConfigFieldType = "string" | "number" | "boolean";

interface FieldTypeMap {
  string: string;
  number: number;
  boolean: boolean;
}

export interface TypedConfigField<T extends ConfigFieldType> {
  readonly type: T;
  readonly default?: FieldTypeMap[T];
  readonly required?: boolean;
  /** Sensitive values are never included in snapshots, errors or logs. */
  readonly sensitive?: boolean;
  /** Explicit environment variable name; defaults to PREFIX + UPPER_SNAKE_CASE key. */
  readonly env?: string;
  readonly description?: string;
  /** Returns `true` when valid, or a message describing the problem. */
  readonly validate?: (value: FieldTypeMap[T]) => true | string;
}

/** Discriminated by `type`, so `default` and `validate` are typed to match it. */
export type ConfigField = { [T in ConfigFieldType]: TypedConfigField<T> }[ConfigFieldType];

export type ConfigSchema = Readonly<Record<string, ConfigField>>;

export type ConfigValue<F extends ConfigField> = FieldTypeMap[F["type"]];

export type ConfigValues<S extends ConfigSchema> = { [K in keyof S]?: ConfigValue<S[K]> };

export interface ConfigReader<S extends ConfigSchema = ConfigSchema> {
  get<K extends keyof S & string>(key: K): ConfigValue<S[K]> | undefined;
  has(key: keyof S & string): boolean;
}

export interface ConfigIssue {
  readonly key: string;
  readonly message: string;
}

/** Defines a schema while preserving literal field types for inference. */
export function defineConfigSchema<const S extends ConfigSchema>(schema: S): S {
  return schema;
}

function toEnvName(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toUpperCase();
}

/**
 * Typed, validated configuration. Values come from schema defaults, then
 * `load()` and `loadFromEnv()` in call order, then `set()`. Unknown keys and
 * invalid values are rejected; sensitive values never appear in errors or
 * snapshots.
 */
export class ConfigManager<S extends ConfigSchema = ConfigSchema> implements ConfigReader<S> {
  readonly schema: S;
  readonly #values = new Map<string, string | number | boolean>();
  #frozen = false;

  constructor(schema: S) {
    for (const [key, field] of Object.entries(schema)) {
      if (!["string", "number", "boolean"].includes(field.type)) {
        throw new NexusError("CONFIG_INVALID", `Config field "${key}" has unsupported type`, { details: { key } });
      }
      if (field.default !== undefined) {
        const issue = this.#check(key, field, field.default);
        if (issue) throw new NexusError("CONFIG_INVALID", `Invalid default for "${key}": ${issue}`, { details: { key } });
      }
    }
    this.schema = schema;
  }

  get frozen(): boolean {
    return this.#frozen;
  }

  get<K extends keyof S & string>(key: K): ConfigValue<S[K]> | undefined {
    const field = this.#field(key);
    const value = this.#values.has(key) ? this.#values.get(key) : field.default;
    return value as ConfigValue<S[K]> | undefined;
  }

  /** Like `get`, but throws when the value is not set. */
  require<K extends keyof S & string>(key: K): ConfigValue<S[K]> {
    const value = this.get(key);
    if (value === undefined) {
      throw new NexusError("CONFIG_INVALID", `Config value "${key}" is required but not set`, { details: { key } });
    }
    return value;
  }

  has(key: keyof S & string): boolean {
    return this.get(key) !== undefined;
  }

  set<K extends keyof S & string>(key: K, value: ConfigValue<S[K]>): void {
    this.load({ [key]: value } as ConfigValues<S>);
  }

  /** Applies all values atomically: if any value is invalid, nothing changes. */
  load(values: Readonly<Record<string, unknown>>): void {
    this.#assertWritable();
    if (values === null || typeof values !== "object" || Array.isArray(values)) {
      throw new NexusError("CONFIG_INVALID", "Configuration must be an object");
    }
    const issues: ConfigIssue[] = [];
    const accepted: Array<[string, string | number | boolean]> = [];
    for (const [key, value] of Object.entries(values)) {
      const field = this.schema[key];
      if (!field) {
        throw new NexusError("CONFIG_UNKNOWN_KEY", `Unknown config key "${key}"`, { details: { key } });
      }
      if (value === undefined) continue;
      const issue = this.#check(key, field, value);
      if (issue) issues.push({ key, message: issue });
      else accepted.push([key, value as string | number | boolean]);
    }
    if (issues.length > 0) this.#fail(issues);
    for (const [key, value] of accepted) this.#values.set(key, value);
  }

  /** Reads matching variables, e.g. key `logLevel` with prefix `NEXUS_` reads `NEXUS_LOG_LEVEL`. */
  loadFromEnv(env: Readonly<Record<string, string | undefined>>, prefix = "NEXUS_"): void {
    const values: Record<string, unknown> = {};
    const issues: ConfigIssue[] = [];
    for (const [key, field] of Object.entries(this.schema)) {
      const raw = env[field.env ?? prefix + toEnvName(key)];
      if (raw === undefined) continue;
      const parsed = this.#parse(field.type, raw);
      if (parsed === undefined) issues.push({ key, message: `expected ${field.type}` });
      else values[key] = parsed;
    }
    if (issues.length > 0) this.#fail(issues);
    this.load(values);
  }

  /** Throws when a required value is missing. */
  validate(): void {
    const issues: ConfigIssue[] = [];
    for (const [key, field] of Object.entries(this.schema)) {
      if (field.required && this.get(key as keyof S & string) === undefined) {
        issues.push({ key, message: "is required" });
      }
    }
    if (issues.length > 0) this.#fail(issues);
  }

  freeze(): void {
    this.#frozen = true;
  }

  /** Current values with sensitive fields replaced by `[REDACTED]`. Safe to log. */
  snapshot(): Record<string, string | number | boolean | undefined> {
    const result: Record<string, string | number | boolean | undefined> = {};
    for (const [key, field] of Object.entries(this.schema)) {
      const value = this.get(key as keyof S & string) as string | number | boolean | undefined;
      result[key] = field.sensitive && value !== undefined ? REDACTED : value;
    }
    return result;
  }

  toJSON(): Record<string, string | number | boolean | undefined> {
    return this.snapshot();
  }

  #field(key: string): ConfigField {
    const field = this.schema[key];
    if (!field) throw new NexusError("CONFIG_UNKNOWN_KEY", `Unknown config key "${key}"`, { details: { key } });
    return field;
  }

  #assertWritable(): void {
    if (this.#frozen) throw new NexusError("CONFIG_FROZEN", "Configuration is frozen and cannot be changed");
  }

  #check(key: string, field: ConfigField, value: unknown): string | undefined {
    if (typeof value !== field.type || (field.type === "number" && !Number.isFinite(value))) {
      return `expected ${field.type}`;
    }
    if (field.validate) {
      let result: true | string;
      try {
        result = (field.validate as (v: unknown) => true | string)(value);
      } catch {
        result = "validator threw an error";
      }
      if (result !== true) return field.sensitive ? "is invalid" : String(result);
    }
    void key;
    return undefined;
  }

  #parse(type: ConfigFieldType, raw: string): string | number | boolean | undefined {
    if (type === "string") return raw;
    const trimmed = raw.trim();
    if (type === "number") {
      if (trimmed === "") return undefined;
      const number = Number(trimmed);
      return Number.isFinite(number) ? number : undefined;
    }
    const lower = trimmed.toLowerCase();
    if (["true", "1", "yes", "on"].includes(lower)) return true;
    if (["false", "0", "no", "off"].includes(lower)) return false;
    return undefined;
  }

  #fail(issues: readonly ConfigIssue[]): never {
    const summary = issues.map((issue) => `"${issue.key}" ${issue.message}`).join("; ");
    throw new NexusError("CONFIG_INVALID", `Invalid configuration: ${summary}`, { details: { issues } });
  }
}
