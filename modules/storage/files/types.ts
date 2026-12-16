import type { Logger } from "../../../core/engine/index.ts";

export type FileType = "file" | "directory";

/** Information about a file or directory inside the approved root directory. */
export interface FileInfo {
  /** Path relative to the approved root, using `/` as separator (`"."` is the root). */
  readonly path: string;
  readonly name: string;
  /** Extension without the leading dot. Empty for directories and files without an extension. */
  readonly extension: string;
  /** Size in bytes. Directories report `0`. */
  readonly size: number;
  /** Creation date (ISO 8601) when the platform provides it. */
  readonly createdAt: string | undefined;
  /** Last modification date (ISO 8601). */
  readonly modifiedAt: string;
  readonly type: FileType;
}

export interface FileManagerOptions {
  /** Approved root directory. All paths are resolved relative to this directory. */
  readonly rootDirectory: string;
  /** Logger, defaults to a logger with scope `"files"`. */
  readonly logger?: Logger;
  readonly clock?: () => Date;
}

/** Explicit confirmation required by destructive operations. */
export interface DestructiveConfirmation {
  readonly confirm: true;
}

/** Pass this to destructive operations to confirm the action. */
export const CONFIRM_DESTRUCTIVE: DestructiveConfirmation = Object.freeze({ confirm: true });

export interface WriteFileOptions {
  /** Replace an existing file. Defaults to `false`; existing files are never overwritten by accident. */
  readonly overwrite?: boolean;
  /** Create missing parent directories. Defaults to `false`. */
  readonly createParents?: boolean;
}

export interface CreateDirectoryOptions {
  /** Create missing parent directories. Defaults to `false`. */
  readonly recursive?: boolean;
}

export interface CopyMoveOptions {
  /** Replace an existing destination file. Defaults to `false`. */
  readonly overwrite?: boolean;
  /** Create missing destination parent directories. Defaults to `false`. */
  readonly createParents?: boolean;
}

export interface SearchDirectoryOptions {
  /** Search subdirectories too. Defaults to `true`. */
  readonly recursive?: boolean;
  /** Maximum number of results. Defaults to `1000`. */
  readonly maxResults?: number;
  /** Restrict results to files, directories or both. Defaults to `"all"`. */
  readonly type?: FileType | "all";
}

export type SearchQuery = string | RegExp;
export type FileContent = string | Uint8Array;
