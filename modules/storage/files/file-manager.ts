import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import { PathResolver, mapFsError, type ResolvedPath } from "./paths.ts";
import type {
  CopyMoveOptions,
  CreateDirectoryOptions,
  DestructiveConfirmation,
  FileContent,
  FileInfo,
  FileManagerOptions,
  SearchDirectoryOptions,
  SearchQuery,
  WriteFileOptions,
} from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidOption(message: string, details: Readonly<Record<string, unknown>> = {}): NexusError {
  return new NexusError("FILE_INVALID_OPTION", message, { details });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function assertSimpleName(name: unknown): asserts name is string {
  if (
    typeof name !== "string" ||
    name.length === 0 ||
    name.length > 255 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0")
  ) {
    throw new NexusError("FILE_INVALID_PATH", `Invalid file or directory name: ${String(name)}`, { details: { name } });
  }
}

/**
 * Modular file management system. Every operation is restricted to one
 * approved root directory: absolute paths, path traversal and symlink escapes
 * are rejected, destructive operations require explicit confirmation and
 * existing files are never overwritten unless the caller asks for it.
 */
export class FileManager {
  readonly #paths: PathResolver;
  readonly #logger: Logger;

  constructor(options: FileManagerOptions) {
    if (!isRecord(options)) throw invalidOption("FileManager options must be an object");
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw invalidOption("logger must be a Logger instance");
    }
    if (options.clock !== undefined && typeof (options.clock as unknown) !== "function") {
      throw invalidOption("clock must be a function");
    }
    this.#paths = new PathResolver(options.rootDirectory);
    this.#logger = options.logger === undefined ? new Logger({ scope: "files" }) : options.logger.child("files");
  }

  /** Absolute path of the approved root directory. */
  get rootDirectory(): string {
    return this.#paths.root;
  }

  // ---------------------------------------------------------------- info

  getFileInfo(relativePath: string): FileInfo {
    const resolved = this.#paths.resolve(relativePath);
    const target = this.#inspect(resolved, "get file info");
    if (!target.exists || target.stat === undefined) {
      throw new NexusError("FILE_NOT_FOUND", `File or directory not found: ${resolved.relativePath}`, {
        details: { operation: "get file info", path: resolved.relativePath },
      });
    }
    return this.#info(resolved, target.stat);
  }

  exists(relativePath: string): boolean {
    const resolved = this.#paths.resolve(relativePath);
    try {
      return this.#inspect(resolved, "check existence").exists;
    } catch (error) {
      if (isNexusError(error, "FILE_NOT_FOUND")) return false;
      throw error;
    }
  }

  // ---------------------------------------------------------------- file operations

  createFile(relativePath: string, content: FileContent = "", options: WriteFileOptions = {}): FileInfo {
    this.#assertWriteOptions(options);
    this.#assertContent(content);
    const resolved = this.#paths.resolve(relativePath);
    if (resolved.relativePath === ".") {
      throw new NexusError("FILE_NOT_A_FILE", "The approved root directory is not a file", { details: { path: "." } });
    }
    this.#prepareParent(resolved, options.createParents === true, "create file");
    const target = this.#inspect(resolved, "create file");
    if (target.exists) {
      if (target.stat === undefined || !target.stat.isFile()) {
        throw new NexusError("FILE_NOT_A_FILE", `Target is not a file: ${resolved.relativePath}`, {
          details: { operation: "create file", path: resolved.relativePath },
        });
      }
      if (options.overwrite !== true) {
        throw new NexusError("FILE_ALREADY_EXISTS", `File already exists: ${resolved.relativePath}`, {
          details: { operation: "create file", path: resolved.relativePath },
        });
      }
    }
    try {
      writeFileSync(resolved.absolutePath, content, { flag: options.overwrite === true ? "w" : "wx" });
    } catch (cause) {
      throw mapFsError(cause, "create file", resolved.relativePath);
    }
    this.#logger.debug(`File created: ${resolved.relativePath}`, { path: resolved.relativePath, overwrite: options.overwrite === true });
    return this.getFileInfo(resolved.relativePath);
  }

  readFile(relativePath: string): string {
    const resolved = this.#paths.resolve(relativePath);
    this.#requireFile(resolved, "read file");
    try {
      return readFileSync(resolved.absolutePath, "utf8");
    } catch (cause) {
      throw mapFsError(cause, "read file", resolved.relativePath);
    }
  }

  readFileBytes(relativePath: string): Buffer {
    const resolved = this.#paths.resolve(relativePath);
    this.#requireFile(resolved, "read file");
    try {
      return readFileSync(resolved.absolutePath);
    } catch (cause) {
      throw mapFsError(cause, "read file", resolved.relativePath);
    }
  }

  updateFile(relativePath: string, content: FileContent): FileInfo {
    this.#assertContent(content);
    const resolved = this.#paths.resolve(relativePath);
    this.#requireFile(resolved, "update file");
    try {
      writeFileSync(resolved.absolutePath, content);
    } catch (cause) {
      throw mapFsError(cause, "update file", resolved.relativePath);
    }
    this.#logger.debug(`File updated: ${resolved.relativePath}`, { path: resolved.relativePath });
    return this.getFileInfo(resolved.relativePath);
  }

  deleteFile(relativePath: string, confirmation?: DestructiveConfirmation): void {
    this.#assertConfirmed("delete file", relativePath, confirmation);
    const resolved = this.#paths.resolve(relativePath);
    this.#requireFile(resolved, "delete file");
    try {
      unlinkSync(resolved.absolutePath);
    } catch (cause) {
      throw mapFsError(cause, "delete file", resolved.relativePath);
    }
    this.#logger.info(`File deleted: ${resolved.relativePath}`, { path: resolved.relativePath });
  }

  copyFile(sourcePath: string, destinationPath: string, options: CopyMoveOptions = {}): FileInfo {
    this.#assertCopyMoveOptions(options);
    const source = this.#paths.resolve(sourcePath);
    const destination = this.#paths.resolve(destinationPath);
    if (source.absolutePath === destination.absolutePath) {
      throw new NexusError("FILE_INVALID_PATH", "Source and destination must be different", { details: { path: source.relativePath } });
    }
    this.#requireFile(source, "copy file");
    this.#prepareParent(destination, options.createParents === true, "copy file");
    const target = this.#inspect(destination, "copy file");
    if (target.exists) {
      if (target.stat === undefined || !target.stat.isFile()) {
        throw new NexusError("FILE_NOT_A_FILE", `Destination is not a file: ${destination.relativePath}`, {
          details: { operation: "copy file", path: destination.relativePath },
        });
      }
      if (options.overwrite !== true) {
        throw new NexusError("FILE_ALREADY_EXISTS", `Destination already exists: ${destination.relativePath}`, {
          details: { operation: "copy file", path: destination.relativePath },
        });
      }
    }
    try {
      copyFileSync(source.absolutePath, destination.absolutePath, target.exists ? 0 : constants.COPYFILE_EXCL);
    } catch (cause) {
      throw mapFsError(cause, "copy file", destination.relativePath);
    }
    this.#logger.debug(`File copied: ${source.relativePath} -> ${destination.relativePath}`, {
      source: source.relativePath,
      destination: destination.relativePath,
    });
    return this.getFileInfo(destination.relativePath);
  }

  moveFile(sourcePath: string, destinationPath: string, options: CopyMoveOptions = {}): FileInfo {
    this.#assertCopyMoveOptions(options);
    const source = this.#paths.resolve(sourcePath);
    const destination = this.#paths.resolve(destinationPath);
    if (source.absolutePath === destination.absolutePath) {
      throw new NexusError("FILE_INVALID_PATH", "Source and destination must be different", { details: { path: source.relativePath } });
    }
    this.#requireFile(source, "move file");
    this.#prepareParent(destination, options.createParents === true, "move file");
    const target = this.#inspect(destination, "move file");
    if (target.exists) {
      if (target.stat === undefined || !target.stat.isFile()) {
        throw new NexusError("FILE_NOT_A_FILE", `Destination is not a file: ${destination.relativePath}`, {
          details: { operation: "move file", path: destination.relativePath },
        });
      }
      if (options.overwrite !== true) {
        throw new NexusError("FILE_ALREADY_EXISTS", `Destination already exists: ${destination.relativePath}`, {
          details: { operation: "move file", path: destination.relativePath },
        });
      }
      try {
        unlinkSync(destination.absolutePath);
      } catch (cause) {
        throw mapFsError(cause, "move file", destination.relativePath);
      }
    }
    try {
      renameSync(source.absolutePath, destination.absolutePath);
    } catch (cause) {
      const code = (cause as { code?: unknown }).code;
      if (code === "EXDEV") {
        try {
          copyFileSync(source.absolutePath, destination.absolutePath, constants.COPYFILE_EXCL);
          unlinkSync(source.absolutePath);
        } catch (fallbackCause) {
          throw mapFsError(fallbackCause, "move file", destination.relativePath);
        }
      } else {
        throw mapFsError(cause, "move file", source.relativePath);
      }
    }
    this.#logger.debug(`File moved: ${source.relativePath} -> ${destination.relativePath}`, {
      source: source.relativePath,
      destination: destination.relativePath,
    });
    return this.getFileInfo(destination.relativePath);
  }

  renameFile(relativePath: string, newName: string, options: CopyMoveOptions = {}): FileInfo {
    assertSimpleName(newName);
    const source = this.#paths.resolve(relativePath);
    if (source.relativePath === ".") {
      throw new NexusError("FILE_NOT_A_FILE", "The approved root directory is not a file", { details: { path: "." } });
    }
    this.#requireFile(source, "rename file");
    const directory = posix.dirname(source.relativePath);
    const destination = directory === "." ? newName : `${directory}/${newName}`;
    return this.moveFile(source.relativePath, destination, options);
  }

  // ---------------------------------------------------------------- directory operations

  createDirectory(relativePath: string, options: CreateDirectoryOptions = {}): FileInfo {
    if (!isRecord(options)) throw invalidOption("createDirectory options must be an object");
    if (options.recursive !== undefined && typeof options.recursive !== "boolean") {
      throw invalidOption("recursive must be a boolean", { field: "recursive" });
    }
    const resolved = this.#paths.resolve(relativePath);
    if (resolved.relativePath === ".") {
      throw new NexusError("FILE_ALREADY_EXISTS", "The approved root directory already exists", { details: { path: "." } });
    }
    const recursive = options.recursive === true;
    if (recursive) {
      this.#paths.assertAncestorContained(resolved.absolutePath, resolved.relativePath);
    } else {
      this.#prepareParent(resolved, false, "create directory");
    }
    const target = this.#inspect(resolved, "create directory");
    if (target.exists) {
      throw new NexusError("FILE_ALREADY_EXISTS", `Directory or file already exists: ${resolved.relativePath}`, {
        details: { operation: "create directory", path: resolved.relativePath },
      });
    }
    try {
      mkdirSync(resolved.absolutePath, { recursive });
    } catch (cause) {
      throw mapFsError(cause, "create directory", resolved.relativePath);
    }
    this.#logger.debug(`Directory created: ${resolved.relativePath}`, { path: resolved.relativePath, recursive });
    return this.getFileInfo(resolved.relativePath);
  }

  listDirectory(relativePath = "."): FileInfo[] {
    const resolved = this.#paths.resolve(relativePath);
    this.#requireDirectory(resolved, "list directory");
    let entries;
    try {
      entries = readdirSync(resolved.absolutePath, { withFileTypes: true });
    } catch (cause) {
      throw mapFsError(cause, "list directory", resolved.relativePath);
    }
    const result: FileInfo[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const childRelative = resolved.relativePath === "." ? entry.name : `${resolved.relativePath}/${entry.name}`;
      const childAbsolute = join(resolved.absolutePath, entry.name);
      try {
        const stat = statSync(childAbsolute);
        result.push(this.#info({ absolutePath: childAbsolute, relativePath: childRelative }, stat));
      } catch (cause) {
        if (isNexusError(cause)) throw cause;
        const code = (cause as { code?: unknown }).code;
        if (code === "EACCES" || code === "EPERM") throw mapFsError(cause, "list directory", childRelative);
        // Skip entries that vanished or are unsafe symlinks.
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  searchDirectory(relativeDirectory: string, query: SearchQuery, options: SearchDirectoryOptions = {}): FileInfo[] {
    if (!isRecord(options)) throw invalidOption("searchDirectory options must be an object");
    let pattern: RegExp;
    if (typeof query === "string") {
      if (query.length === 0) throw invalidOption("Search query must not be empty", { field: "query" });
      pattern = new RegExp(escapeRegExp(query), "i");
    } else if (query instanceof RegExp) {
      pattern = new RegExp(query.source, query.flags.replace(/g/g, ""));
    } else {
      throw invalidOption("Search query must be a string or RegExp", { field: "query" });
    }
    const recursive = options.recursive ?? true;
    if (typeof recursive !== "boolean") throw invalidOption("recursive must be a boolean", { field: "recursive" });
    const maxResults = options.maxResults ?? 1000;
    if (typeof maxResults !== "number" || !Number.isInteger(maxResults) || maxResults <= 0) {
      throw invalidOption("maxResults must be a positive integer", { field: "maxResults" });
    }
    const type = options.type ?? "all";
    if (type !== "file" && type !== "directory" && type !== "all") {
      throw invalidOption('type must be "file", "directory" or "all"', { field: "type" });
    }
    const resolved = this.#paths.resolve(relativeDirectory);
    this.#requireDirectory(resolved, "search directory");
    const results: FileInfo[] = [];

    const visit = (directory: ResolvedPath): void => {
      if (results.length >= maxResults) return;
      let entries;
      try {
        entries = readdirSync(directory.absolutePath, { withFileTypes: true });
      } catch (cause) {
        throw mapFsError(cause, "search directory", directory.relativePath);
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (results.length >= maxResults) return;
        if (entry.isSymbolicLink()) continue;
        const childRelative = directory.relativePath === "." ? entry.name : `${directory.relativePath}/${entry.name}`;
        const childAbsolute = join(directory.absolutePath, entry.name);
        let info: FileInfo;
        try {
          info = this.#info({ absolutePath: childAbsolute, relativePath: childRelative }, statSync(childAbsolute));
        } catch (cause) {
          const code = (cause as { code?: unknown }).code;
          if (code === "EACCES" || code === "EPERM") throw mapFsError(cause, "search directory", childRelative);
          continue;
        }
        if ((type === "all" || info.type === type) && pattern.test(info.name)) results.push(info);
        if (recursive && entry.isDirectory()) visit({ absolutePath: childAbsolute, relativePath: childRelative });
      }
    };

    visit(resolved);
    return results;
  }

  renameDirectory(relativePath: string, newName: string): FileInfo {
    assertSimpleName(newName);
    const source = this.#paths.resolve(relativePath);
    if (source.relativePath === ".") {
      throw new NexusError("FILE_INVALID_PATH", "The approved root directory cannot be renamed", { details: { path: "." } });
    }
    this.#requireDirectory(source, "rename directory");
    const directory = posix.dirname(source.relativePath);
    const destinationRelative = directory === "." ? newName : `${directory}/${newName}`;
    const destination = this.#paths.resolve(destinationRelative);
    this.#paths.assertAncestorContained(destination.absolutePath, destination.relativePath);
    const target = this.#inspect(destination, "rename directory");
    if (target.exists) {
      throw new NexusError("FILE_ALREADY_EXISTS", `Destination already exists: ${destination.relativePath}`, {
        details: { operation: "rename directory", path: destination.relativePath },
      });
    }
    try {
      renameSync(source.absolutePath, destination.absolutePath);
    } catch (cause) {
      throw mapFsError(cause, "rename directory", source.relativePath);
    }
    this.#logger.debug(`Directory renamed: ${source.relativePath} -> ${destination.relativePath}`, {
      source: source.relativePath,
      destination: destination.relativePath,
    });
    return this.getFileInfo(destination.relativePath);
  }

  deleteDirectory(relativePath: string, confirmation?: DestructiveConfirmation): void {
    this.#assertConfirmed("delete directory", relativePath, confirmation);
    const resolved = this.#paths.resolve(relativePath);
    if (resolved.relativePath === ".") {
      throw new NexusError("FILE_INVALID_PATH", "The approved root directory cannot be deleted", { details: { path: "." } });
    }
    this.#requireDirectory(resolved, "delete directory");
    let entries;
    try {
      entries = readdirSync(resolved.absolutePath);
    } catch (cause) {
      throw mapFsError(cause, "delete directory", resolved.relativePath);
    }
    if (entries.length > 0) {
      throw new NexusError("FILE_DIRECTORY_NOT_EMPTY", `Directory is not empty: ${resolved.relativePath}`, {
        details: { operation: "delete directory", path: resolved.relativePath },
      });
    }
    try {
      rmdirSync(resolved.absolutePath);
    } catch (cause) {
      throw mapFsError(cause, "delete directory", resolved.relativePath);
    }
    this.#logger.info(`Directory deleted: ${resolved.relativePath}`, { path: resolved.relativePath });
  }

  // ---------------------------------------------------------------- internals

  #info(resolved: ResolvedPath, stat: Stats): FileInfo {
    const directory = stat.isDirectory();
    const name = resolved.relativePath === "." ? posix.basename(this.#paths.root) : posix.basename(resolved.relativePath);
    const createdAt = Number.isFinite(stat.birthtimeMs) && stat.birthtimeMs > 0 ? stat.birthtime.toISOString() : undefined;
    return {
      path: resolved.relativePath,
      name,
      extension: directory ? "" : posix.extname(name).replace(/^\./, ""),
      size: directory ? 0 : stat.size,
      createdAt,
      modifiedAt: stat.mtime.toISOString(),
      type: directory ? "directory" : "file",
    };
  }

  #inspect(resolved: ResolvedPath, operation: string): { exists: boolean; stat: Stats | undefined } {
    let lstat;
    try {
      lstat = lstatSync(resolved.absolutePath);
    } catch (cause) {
      if ((cause as { code?: unknown }).code === "ENOENT") return { exists: false, stat: undefined };
      throw mapFsError(cause, operation, resolved.relativePath);
    }
    void lstat;
    this.#paths.assertContained(resolved.absolutePath, resolved.relativePath);
    try {
      return { exists: true, stat: statSync(resolved.absolutePath) };
    } catch (cause) {
      throw mapFsError(cause, operation, resolved.relativePath);
    }
  }

  #requireFile(resolved: ResolvedPath, operation: string): Stats {
    const target = this.#inspect(resolved, operation);
    if (!target.exists || target.stat === undefined) {
      throw new NexusError("FILE_NOT_FOUND", `File not found: ${resolved.relativePath}`, {
        details: { operation, path: resolved.relativePath },
      });
    }
    if (!target.stat.isFile()) {
      throw new NexusError("FILE_NOT_A_FILE", `Path is not a file: ${resolved.relativePath}`, {
        details: { operation, path: resolved.relativePath },
      });
    }
    return target.stat;
  }

  #requireDirectory(resolved: ResolvedPath, operation: string): Stats {
    const target = this.#inspect(resolved, operation);
    if (!target.exists || target.stat === undefined) {
      throw new NexusError("FILE_NOT_FOUND", `Directory not found: ${resolved.relativePath}`, {
        details: { operation, path: resolved.relativePath },
      });
    }
    if (!target.stat.isDirectory()) {
      throw new NexusError("FILE_NOT_A_DIRECTORY", `Path is not a directory: ${resolved.relativePath}`, {
        details: { operation, path: resolved.relativePath },
      });
    }
    return target.stat;
  }

  #prepareParent(resolved: ResolvedPath, createParents: boolean, operation: string): void {
    if (resolved.relativePath === ".") return;
    const parent = dirname(resolved.absolutePath);
    if (createParents) {
      this.#paths.assertAncestorContained(resolved.absolutePath, resolved.relativePath);
      try {
        mkdirSync(parent, { recursive: true });
      } catch (cause) {
        throw mapFsError(cause, operation, resolved.relativePath);
      }
      this.#paths.assertContained(parent, resolved.relativePath);
      return;
    }
    let stat;
    try {
      stat = statSync(parent);
    } catch (cause) {
      if ((cause as { code?: unknown }).code === "ENOENT") {
        throw new NexusError("FILE_NOT_FOUND", `Parent directory does not exist: ${resolved.relativePath}`, {
          cause,
          details: { operation, path: resolved.relativePath },
        });
      }
      throw mapFsError(cause, operation, resolved.relativePath);
    }
    if (!stat.isDirectory()) {
      throw new NexusError("FILE_NOT_A_DIRECTORY", `Parent path is not a directory: ${resolved.relativePath}`, {
        details: { operation, path: resolved.relativePath },
      });
    }
    this.#paths.assertContained(parent, resolved.relativePath);
  }

  #assertConfirmed(operation: string, relativePath: string, confirmation: DestructiveConfirmation | undefined): void {
    if (confirmation === undefined || !isRecord(confirmation) || confirmation["confirm"] !== true) {
      throw new NexusError("FILE_AUTHORIZATION_REQUIRED", `Explicit confirmation is required to ${operation}: ${relativePath}`, {
        details: { operation, path: relativePath },
      });
    }
  }

  #assertContent(content: unknown): asserts content is FileContent {
    if (typeof content !== "string" && !(content instanceof Uint8Array)) {
      throw invalidOption("File content must be a string or Uint8Array", { field: "content" });
    }
  }

  #assertWriteOptions(options: unknown): asserts options is WriteFileOptions {
    if (!isRecord(options)) throw invalidOption("Options must be an object");
    for (const key of Object.keys(options)) {
      if (key !== "overwrite" && key !== "createParents") throw invalidOption(`Unknown option: ${key}`, { field: key });
      if (typeof options[key] !== "boolean") throw invalidOption(`${key} must be a boolean`, { field: key });
    }
  }

  #assertCopyMoveOptions(options: unknown): asserts options is CopyMoveOptions {
    this.#assertWriteOptions(options);
  }
}

export function createFileManager(options: FileManagerOptions): FileManager {
  return new FileManager(options);
}
