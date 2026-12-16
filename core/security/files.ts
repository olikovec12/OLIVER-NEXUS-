import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { NexusError, toError, type Logger } from "../engine/index.ts";
import { assertOptionsObject, invalidOption } from "./validation.ts";

export interface FileConfirmationPrompt {
  readonly operation: string;
  readonly resource: string;
}

export type FileConfirmFunction = (prompt: FileConfirmationPrompt) => boolean | Promise<boolean>;

export interface SafeFileGuardEvent {
  readonly action: "file.read" | "file.write" | "file.mkdir" | "file.delete";
  readonly path: string;
  readonly success: boolean;
  readonly confirmed?: boolean;
}

export interface SafeFileGuardOptions {
  /** Absolute directories the guard may access. Symbolic links may not escape them. */
  readonly allowedRoots: readonly string[];
  /** Called for destructive operations. Return `true` to confirm. Without it, deletion is refused. */
  readonly confirm?: FileConfirmFunction;
  readonly logger?: Logger;
  readonly onChange?: (event: SafeFileGuardEvent) => void;
}

interface RootInfo {
  readonly root: string;
  readonly realRoot: string;
}

function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + sep);
}

function insecure(message: string, path: string): NexusError {
  return new NexusError("SEC_INSECURE_PATH", message, { details: { path } });
}

function mapIoError(cause: unknown, operation: string, path: string): NexusError {
  if (cause instanceof NexusError) return cause;
  const error = toError(cause);
  const code = (error as { code?: unknown }).code;
  return new NexusError("SEC_OPERATION_FAILED", `${operation} failed for "${path}": ${error.message}`, {
    cause: error,
    details: { operation, path, ...(typeof code === "string" ? { code } : {}) },
  });
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safe file access limited to approved root directories. It rejects relative
 * paths, path traversal, NUL bytes and symbolic links that escape a root,
 * writes files atomically with private permissions and requires explicit
 * confirmation before deleting a file.
 */
export class SafeFileGuard {
  readonly #roots: readonly RootInfo[];
  readonly #confirm: FileConfirmFunction | undefined;
  readonly #logger: Logger | undefined;
  readonly #onChange: ((event: SafeFileGuardEvent) => void) | undefined;

  constructor(options: SafeFileGuardOptions) {
    const opts = assertOptionsObject(options);
    const roots = opts["allowedRoots"];
    if (!Array.isArray(roots)) throw invalidOption("allowedRoots must be an array of directory paths", { field: "allowedRoots" });
    if (opts["confirm"] !== undefined && typeof opts["confirm"] !== "function") {
      throw invalidOption("confirm must be a function", { field: "confirm" });
    }
    const parsed: RootInfo[] = [];
    for (const rootInput of roots as readonly unknown[]) {
      if (typeof rootInput !== "string" || rootInput.trim().length === 0 || rootInput.includes("\0")) {
        throw invalidOption("allowedRoots must contain non-empty path strings", { field: "allowedRoots" });
      }
      const root = resolve(rootInput);
      let stat;
      try {
        stat = statSync(root);
      } catch (cause) {
        throw new NexusError("SEC_INVALID_OPTION", `Allowed root does not exist: ${rootInput}`, {
          cause: toError(cause),
          details: { field: "allowedRoots", root: rootInput },
        });
      }
      if (!stat.isDirectory()) {
        throw new NexusError("SEC_INVALID_OPTION", `Allowed root is not a directory: ${rootInput}`, {
          details: { field: "allowedRoots", root: rootInput },
        });
      }
      parsed.push({ root, realRoot: realpathSync(root) });
    }
    this.#roots = Object.freeze(parsed);
    this.#confirm = opts["confirm"] as FileConfirmFunction | undefined;
    this.#logger = opts["logger"] as Logger | undefined;
    this.#onChange = opts["onChange"] as ((event: SafeFileGuardEvent) => void) | undefined;
  }

  get allowedRoots(): readonly string[] {
    return this.#roots.map((info) => info.root);
  }

  /** Checks that `input` is an absolute path inside an allowed root and is safe to use. */
  assertPath(input: string, options: { allowMissing?: boolean } = {}): string {
    if (typeof input !== "string" || input.length === 0 || input.includes("\0")) {
      throw insecure("Path must be a non-empty string without NUL bytes", String(input));
    }
    if (!isAbsolute(input)) throw insecure("Path must be absolute", input);
    const resolved = resolve(input);
    const root = this.#roots.find((info) => isInside(info.root, resolved));
    if (root === undefined) throw insecure("Path is outside the allowed roots", input);
    let real: string | undefined;
    try {
      real = realpathSync(resolved);
    } catch (cause) {
      const code = (toError(cause) as { code?: unknown }).code;
      if (code !== "ENOENT") throw mapIoError(cause, "resolve", input);
    }
    if (real !== undefined) {
      if (!isInside(root.realRoot, real)) throw insecure("Path resolves outside the allowed roots through a symbolic link", input);
      return resolved;
    }
    if (options.allowMissing !== true) {
      throw new NexusError("SEC_OPERATION_FAILED", `Path does not exist: ${input}`, {
        details: { operation: "resolve", path: input, code: "ENOENT" },
      });
    }
    let current = dirname(resolved);
    while (!exists(current)) {
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    let ancestorReal: string;
    try {
      ancestorReal = realpathSync(current);
    } catch (cause) {
      throw mapIoError(cause, "resolve", input);
    }
    if (!isInside(root.root, current) && current !== root.root) {
      throw insecure("Path is outside the allowed roots", input);
    }
    if (!isInside(root.realRoot, ancestorReal)) {
      throw insecure("Parent directory resolves outside the allowed roots through a symbolic link", input);
    }
    return resolved;
  }

  readText(path: string, encoding: BufferEncoding = "utf8"): string {
    const target = this.#run("file.read", path, () => {
      const valid = this.assertPath(path);
      try {
        return readFileSync(valid, encoding);
      } catch (cause) {
        throw mapIoError(cause, "read", path);
      }
    });
    return target;
  }

  readBytes(path: string): Buffer {
    return this.#run("file.read", path, () => {
      const valid = this.assertPath(path);
      try {
        return readFileSync(valid);
      } catch (cause) {
        throw mapIoError(cause, "read", path);
      }
    });
  }

  /** Writes a file atomically through a temporary file in the same directory. Default mode is `0600`. */
  writeFileAtomic(path: string, data: string | Uint8Array, options: { mode?: number } = {}): string {
    const mode = options.mode ?? 0o600;
    if (typeof mode !== "number" || !Number.isInteger(mode) || mode < 0 || mode > 0o777) {
      throw invalidOption("mode must be an integer between 0 and 0o777", { field: "mode" });
    }
    return this.#run("file.write", path, () => {
      const target = this.assertPath(path, { allowMissing: true });
      const parent = dirname(target);
      if (!exists(parent)) {
        throw new NexusError("SEC_OPERATION_FAILED", `Parent directory does not exist: ${parent}`, {
          details: { operation: "write", path, code: "ENOENT" },
        });
      }
      const tempPath = join(parent, `.${basename(target)}.${randomBytes(6).toString("hex")}.tmp`);
      try {
        writeFileSync(tempPath, data, { flag: "wx", mode });
        try {
          chmodSync(tempPath, mode);
        } catch {
          // Best effort on platforms without POSIX modes.
        }
        renameSync(tempPath, target);
      } catch (cause) {
        try {
          if (existsSync(tempPath)) unlinkSync(tempPath);
        } catch {
          // Keep the original failure.
        }
        throw mapIoError(cause, "write", path);
      }
      return target;
    });
  }

  createDirectory(path: string, options: { recursive?: boolean } = {}): string {
    return this.#run("file.mkdir", path, () => {
      const target = this.assertPath(path, { allowMissing: true });
      const recursive = options.recursive ?? false;
      if (recursive) {
        // Create missing parents one by one so every created directory stays inside the root.
        const root = this.#roots.find((info) => isInside(info.root, target));
        if (root === undefined) throw insecure("Path is outside the allowed roots", path);
        let current = target;
        const missing: string[] = [];
        while (!exists(current) && current !== root.root) {
          missing.push(current);
          current = dirname(current);
        }
        this.assertPath(current, { allowMissing: false });
        for (const dir of missing.reverse()) {
          try {
            mkdirSync(dir);
          } catch (cause) {
            throw mapIoError(cause, "mkdir", path);
          }
        }
        return target;
      }
      try {
        mkdirSync(target);
      } catch (cause) {
        throw mapIoError(cause, "mkdir", path);
      }
      return target;
    });
  }

  /** Deletes a single file after explicit confirmation. Directories are never removed. */
  async deleteFile(path: string, options: { confirm?: FileConfirmFunction } = {}): Promise<void> {
    const confirm = options.confirm ?? this.#confirm;
    let confirmed = false;
    try {
      const target = this.assertPath(path);
      const stat = lstatSync(target);
      if (!stat.isFile() && !stat.isSymbolicLink()) {
        throw new NexusError("SEC_OPERATION_FAILED", `Path is not a file: ${path}`, {
          details: { operation: "delete", path, code: "EISDIR" },
        });
      }
      if (confirm === undefined) {
        throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Deleting a file requires explicit user confirmation: ${path}`, {
          details: { operation: "files.delete", resource: path },
        });
      }
      let accepted: boolean;
      try {
        accepted = (await confirm({ operation: "files.delete", resource: path })) === true;
      } catch (cause) {
        throw cause instanceof NexusError ? cause : new NexusError("SEC_OPERATION_FAILED", "Confirmation callback failed", { cause: toError(cause) });
      }
      if (!accepted) {
        throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Deletion was not confirmed: ${path}`, {
          details: { operation: "files.delete", resource: path },
        });
      }
      confirmed = true;
      try {
        unlinkSync(target);
      } catch (cause) {
        throw mapIoError(cause, "delete", path);
      }
    } catch (error) {
      this.#onChange?.({ action: "file.delete", path, success: false, confirmed });
      throw error;
    }
    this.#logger?.info("File deleted after confirmation", { path });
    this.#onChange?.({ action: "file.delete", path, success: true, confirmed });
  }

  #run<T>(action: SafeFileGuardEvent["action"], path: string, operation: () => T): T {
    try {
      const result = operation();
      this.#onChange?.({ action, path, success: true });
      return result;
    } catch (error) {
      this.#onChange?.({ action, path, success: false });
      throw error;
    }
  }
}

export function createSafeFileGuard(options: SafeFileGuardOptions): SafeFileGuard {
  return new SafeFileGuard(options);
}
