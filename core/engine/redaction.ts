export const REDACTED = "[REDACTED]";

/**
 * Key fragments that mark a value as sensitive. Keys are compared after
 * lower-casing and removing `-`, `_`, `.` and spaces, so `API_KEY`, `apiKey`
 * and `api-key` all match `apikey`.
 */
export const DEFAULT_SENSITIVE_KEYS: readonly string[] = [
  "password",
  "passwd",
  "passphrase",
  "secret",
  "token",
  "apikey",
  "authorization",
  "auth",
  "cookie",
  "privatekey",
  "credential",
  "accesskey",
  "sessionid",
  "signature",
];

/** Patterns that reveal secrets embedded inside free text, such as log messages. */
const DEFAULT_VALUE_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\bBasic\s+[A-Za-z0-9+/]{8,}=*/g,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** `password=hunter2`, `"token": "abc"` and similar key/value pairs inside strings. */
const KEY_VALUE_PATTERN =
  /(["']?)([A-Za-z0-9_.-]*(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|session[_-]?id)[A-Za-z0-9_.-]*)\1(\s*[:=]\s*)(["']?)([^"'\s,;&}]+)\4/gi;

/** Credentials embedded in URLs, e.g. `https://user:pass@host`. */
const URL_CREDENTIALS_PATTERN = /\b([a-z][a-z0-9+.-]*:\/\/)([^:/?#@\s]+):([^@/?#\s]+)@/gi;

export interface RedactionOptions {
  /** Additional key fragments to treat as sensitive. */
  readonly sensitiveKeys?: readonly string[];
  /** Additional patterns to redact inside strings. Must use the `g` flag. */
  readonly patterns?: readonly RegExp[];
  /** Maximum nesting depth before values are replaced with `[Truncated]`. */
  readonly maxDepth?: number;
}

export type Redactor = (value: unknown) => unknown;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_.\s]/g, "");
}

export function createRedactor(options: RedactionOptions = {}): Redactor {
  const keys = [...DEFAULT_SENSITIVE_KEYS, ...(options.sensitiveKeys ?? [])].map(normalizeKey);
  for (const pattern of options.patterns ?? []) {
    if (!pattern.global) throw new TypeError(`Redaction pattern ${String(pattern)} must use the "g" flag`);
  }
  const patterns = [...DEFAULT_VALUE_PATTERNS, ...(options.patterns ?? [])];
  const maxDepth = options.maxDepth ?? 10;

  const isSensitiveKey = (key: string): boolean => {
    const normalized = normalizeKey(key);
    return keys.some((fragment) => normalized.includes(fragment));
  };

  const redactString = (input: string): string => {
    let output = input.replace(URL_CREDENTIALS_PATTERN, `$1$2:${REDACTED}@`);
    output = output.replace(KEY_VALUE_PATTERN, `$1$2$1$3$4${REDACTED}$4`);
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      output = output.replace(pattern, REDACTED);
    }
    return output;
  };

  const visit = (value: unknown, depth: number, seen: WeakSet<object>): unknown => {
    if (typeof value === "string") return redactString(value);
    if (value === null || typeof value !== "object") {
      return typeof value === "bigint" ? value.toString() : value;
    }
    if (seen.has(value)) return "[Circular]";
    if (depth >= maxDepth) return "[Truncated]";
    seen.add(value);
    try {
      if (value instanceof Date) return value.toISOString();
      if (value instanceof Error) {
        const result: Record<string, unknown> = { name: value.name, message: redactString(value.message) };
        const code = (value as { code?: unknown }).code;
        if (code !== undefined) result["code"] = visit(code, depth + 1, seen);
        const details = (value as { details?: unknown }).details;
        if (details !== undefined) result["details"] = visit(details, depth + 1, seen);
        if (value.stack) result["stack"] = redactString(value.stack);
        if (value.cause !== undefined) result["cause"] = visit(value.cause, depth + 1, seen);
        return result;
      }
      if (Array.isArray(value)) return value.map((item) => visit(item, depth + 1, seen));
      if (value instanceof Map) {
        const result: Record<string, unknown> = {};
        for (const [key, item] of value) {
          const name = String(key);
          result[name] = isSensitiveKey(name) ? REDACTED : visit(item, depth + 1, seen);
        }
        return result;
      }
      if (value instanceof Set) return [...value].map((item) => visit(item, depth + 1, seen));
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        result[key] = isSensitiveKey(key) ? REDACTED : visit(item, depth + 1, seen);
      }
      return result;
    } finally {
      seen.delete(value);
    }
  };

  return (value: unknown) => visit(value, 0, new WeakSet());
}

const defaultRedactor = createRedactor();

/** Returns a deep copy of `value` with sensitive keys and embedded secrets replaced by `[REDACTED]`. */
export function redact(value: unknown): unknown {
  return defaultRedactor(value);
}

export function redactText(text: string): string {
  return defaultRedactor(text) as string;
}
