import { lstatSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { NexusError, toError } from "../../../core/engine/index.ts";

export interface ResolvedPath {
  /** Absolute path under the approved root. */
  readonly absolutePath: string;
  /** Normalized path relative to the root, using `/`; `"."` means the root itself. */
  readonly relativePath: string;
}

function invalidPath(message: string, details: Readonly<Record<string, unknown>> = {}): NexusError {
  return new NexusError("FILE_INVALID_PATH", message, { details });
}

function outsideRoot(relativeInput: string): NexusError {
  return new NexusError("FILE_OUTSIDE_ROOT", `Path escapes the approved root directory: ${relativeInput}`, {
    details: { path: relativeInput },
  });
}

function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + sep);
}

/**
 * Resolves every path relative to one approved root directory and checks that
 * it stays inside that root. Absolute paths, NUL bytes and `..` paths that
 * escape the root are rejected. Symlinks are checked separately by the caller.
 */
export class PathResolver {
  readonly root: string;
  readonly realRoot: string;

  constructor(rootDirectory: string) {
    if (typeof rootDirectory !== "string" || rootDirectory.length === 0 || rootDirectory.includes("\0")) {
      throw new NexusError("FILE_INVALID_OPTION", "rootDirectory must be a non-empty path string");
    }
    const root = resolve(rootDirectory);
    let stat;
    try {
      stat = statSync(root);
    } catch (cause) {
      throw new NexusError("FILE_NOT_FOUND", `Approved root directory does not exist: ${rootDirectory}`, {
        cause,
        details: { rootDirectory },
      });
    }
    if (!stat.isDirectory()) {
      throw new NexusError("FILE_NOT_A_DIRECTORY", `Approved root is not a directory: ${rootDirectory}`, {
        details: { rootDirectory },
      });
    }
    this.root = root;
    this.realRoot = realpathSync(root);
  }

  resolve(input: string): ResolvedPath {
    if (typeof input !== "string" || input.length === 0 || input.includes("\0")) {
      throw invalidPath("Path must be a non-empty string without NUL bytes", { path: input });
    }
    const portable = input.replace(/\\/g, "/");
    if (portable.startsWith("/") || isAbsolute(input) || /^[A-Za-z]:\//.test(portable)) {
      throw invalidPath("Path must be relative to the approved root directory", { path: input });
    }
    const absolutePath = resolve(this.root, portable);
    if (!isInside(this.root, absolutePath)) throw outsideRoot(input);
    const relativePath = relative(this.root, absolutePath).split(sep).join("/") || ".";
    return { absolutePath, relativePath };
  }

  /** Checks that an existing path resolves (following symlinks) inside the approved root. */
  assertContained(absolutePath: string, relativeInput: string): void {
    let real: string;
    try {
      real = realpathSync(absolutePath);
    } catch (cause) {
      throw mapFsError(cause, "resolve", relativeInput);
    }
    if (!isInside(this.realRoot, real)) throw outsideRoot(relativeInput);
  }

  /**
   * Checks that the nearest existing ancestor of a new path is a real directory
   * inside the approved root, so a symlinked parent cannot lead outside.
   */
  assertAncestorContained(absolutePath: string, relativeInput: string): void {
    let current = dirname(absolutePath);
    while (!safeLstat(current)) {
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    let real: string;
    try {
      real = realpathSync(current);
    } catch (cause) {
      throw mapFsError(cause, "resolve", relativeInput);
    }
    if (!isInside(this.realRoot, real)) throw outsideRoot(relativeInput);
  }
}

function safeLstat(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Maps Node.js file system errors to stable NEXUS `FILE_*` error codes. */
export function mapFsError(cause: unknown, operation: string, path: string): NexusError {
  if (cause instanceof NexusError) return cause;
  const error = toError(cause);
  const code = (error as { code?: unknown }).code;
  const details = { operation, path };
  const message = `${operation} failed for "${path}": ${error.message}`;
  switch (code) {
    case "ENOENT":
      return new NexusError("FILE_NOT_FOUND", message, { cause, details });
    case "EACCES":
    case "EPERM":
      return new NexusError("FILE_PERMISSION_DENIED", message, { cause, details });
    case "EEXIST":
      return new NexusError("FILE_ALREADY_EXISTS", message, { cause, details });
    case "ENOTEMPTY":
      return new NexusError("FILE_DIRECTORY_NOT_EMPTY", message, { cause, details });
    case "EISDIR":
      return new NexusError("FILE_NOT_A_FILE", message, { cause, details });
    case "ENOTDIR":
      return new NexusError("FILE_NOT_A_DIRECTORY", message, { cause, details });
    default:
      return new NexusError("FILE_OPERATION_FAILED", message, { cause, details });
  }
}
