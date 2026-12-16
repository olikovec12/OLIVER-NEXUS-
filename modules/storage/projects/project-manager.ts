import { randomUUID } from "node:crypto";
import { join, posix } from "node:path";
import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import { createFileManager, type FileManager } from "../files/index.ts";
import { ProjectRegistry } from "./registry.ts";
import { InMemoryProjectStore } from "./store.ts";
import type {
  CreateProjectInput,
  Project,
  ProjectFileRecord,
  ProjectManagerOptions,
  ProjectMetadata,
  ProjectRegistryLike,
  ProjectSearchOptions,
  ProjectStatus,
  ProjectUpdates,
} from "./types.ts";
import {
  cloneMetadata,
  isRecord,
  isoNow,
  normalizeDirectory,
  projectError,
  requireProjectId,
  requireProjectName,
  requireProjectType,
  requireStatus,
} from "./validation.ts";

function defaultIdGenerator(): string {
  return `prj_${randomUUID()}`;
}

function isRegistryLike(value: unknown): value is ProjectRegistryLike {
  if (!isRecord(value)) return false;
  return ["register", "update", "unregister", "findById", "get", "list", "searchByName"].every(
    (key) => typeof value[key] === "function",
  );
}

function normalizeRelativeFilePath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    throw projectError("PROJECT_INVALID_OPTION", "path must be a non-empty relative path", { field: "path" });
  }
  const portable = value.replace(/\\/g, "/");
  if (portable.startsWith("/") || /^[A-Za-z]:\//.test(portable)) {
    throw projectError("PROJECT_INVALID_OPTION", "path must be relative to the project directory", { field: "path" });
  }
  const normalized = posix.normalize(portable).replace(/^\.\//, "");
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw projectError("PROJECT_INVALID_OPTION", "path must stay inside the project directory", { field: "path" });
  }
  return normalized;
}

/**
 * Project management system. Projects live in directories under one approved
 * projects root. Uses the File Management System for disk access, NEXUS CORE
 * logging and errors, and a `ProjectStore` so Task 6 can persist projects in
 * SQLite without changing this API.
 */
export class ProjectManager {
  readonly #files: FileManager;
  readonly #registry: ProjectRegistryLike;
  readonly #logger: Logger;
  readonly #clock: () => Date;
  readonly #idGenerator: () => string;

  constructor(options: ProjectManagerOptions) {
    if (!isRecord(options)) {
      throw projectError("PROJECT_INVALID_OPTION", "ProjectManager options must be an object");
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw projectError("PROJECT_INVALID_OPTION", "logger must be a Logger instance", { field: "logger" });
    }
    if (options.clock !== undefined && typeof (options.clock as unknown) !== "function") {
      throw projectError("PROJECT_INVALID_OPTION", "clock must be a function", { field: "clock" });
    }
    if (options.idGenerator !== undefined && typeof (options.idGenerator as unknown) !== "function") {
      throw projectError("PROJECT_INVALID_OPTION", "idGenerator must be a function", { field: "idGenerator" });
    }
    if (options.registry !== undefined && !isRegistryLike(options.registry)) {
      throw projectError("PROJECT_INVALID_OPTION", "registry must be a ProjectRegistry", { field: "registry" });
    }
    if (options.store !== undefined && !isRecord(options.store)) {
      throw projectError("PROJECT_INVALID_OPTION", "store must be a ProjectStore", { field: "store" });
    }
    this.#logger = options.logger === undefined ? new Logger({ scope: "projects" }) : options.logger.child("projects");
    this.#files = createFileManager({ rootDirectory: options.projectsRoot, logger: this.#logger });
    this.#registry = options.registry ?? new ProjectRegistry(options.store ?? new InMemoryProjectStore());
    this.#clock = options.clock ?? (() => new Date());
    this.#idGenerator = options.idGenerator ?? defaultIdGenerator;
  }

  /** Absolute path of the approved projects root directory. */
  get projectsRoot(): string {
    return this.#files.rootDirectory;
  }

  /** Registry used by this manager. */
  get registry(): ProjectRegistryLike {
    return this.#registry;
  }

  // ---------------------------------------------------------------- project lifecycle

  createProject(input: CreateProjectInput): Project {
    if (!isRecord(input)) {
      throw projectError("PROJECT_INVALID_OPTION", "Project input must be an object");
    }
    const name = requireProjectName(input.name);
    const type = requireProjectType(input.type);
    const rawId = input.id === undefined ? this.#idGenerator() : input.id;
    const id = requireProjectId(rawId);
    if (this.#registry.findById(id) !== undefined) {
      throw projectError("PROJECT_DUPLICATE", `Project id already exists: ${id}`, { id });
    }
    const directory = input.directory === undefined ? id : normalizeDirectory(input.directory);
    const metadata = cloneMetadata(input.metadata);
    if (this.#directoryExistsForCreate(directory)) {
      throw projectError("PROJECT_DIRECTORY_EXISTS", `Project directory already exists: ${directory}`, { directory });
    }
    try {
      this.#files.createDirectory(directory, { recursive: true });
    } catch (error) {
      if (isNexusError(error, "FILE_ALREADY_EXISTS")) {
        throw projectError("PROJECT_DIRECTORY_EXISTS", `Project directory already exists: ${directory}`, { directory });
      }
      throw error;
    }
    const now = isoNow(this.#clock);
    const project: Project = Object.freeze({
      id,
      name,
      type,
      directory,
      status: "closed" as const,
      createdAt: now,
      updatedAt: now,
      lastModifiedAt: now,
      metadata,
      files: Object.freeze([]),
    });
    this.#registry.register(project);
    this.#logger.info(`Project created: ${id}`, { id, name, type, directory });
    return project;
  }

  openProject(id: string): Project {
    const project = this.#require(id);
    if (project.status !== "closed") {
      throw projectError("PROJECT_INVALID_STATE", `Cannot open project in state "${project.status}": ${id}`, {
        id,
        status: project.status,
      });
    }
    this.#ensureDirectory(project);
    const updated = this.#update(id, { status: "open" });
    this.#logger.info(`Project opened: ${id}`, { id });
    return updated;
  }

  closeProject(id: string): Project {
    const project = this.#require(id);
    if (project.status !== "open") {
      throw projectError("PROJECT_INVALID_STATE", `Cannot close project in state "${project.status}": ${id}`, {
        id,
        status: project.status,
      });
    }
    const updated = this.#update(id, { status: "closed" });
    this.#logger.info(`Project closed: ${id}`, { id });
    return updated;
  }

  renameProject(id: string, newName: string): Project {
    return this.updateProject(id, { name: newName });
  }

  updateProject(id: string, updates: ProjectUpdates): Project {
    if (!isRecord(updates)) {
      throw projectError("PROJECT_INVALID_OPTION", "Project updates must be an object");
    }
    const project = this.#require(id);
    const allowedKeys = new Set(["name", "type", "metadata"]);
    for (const key of Object.keys(updates)) {
      if (!allowedKeys.has(key)) {
        throw projectError("PROJECT_INVALID_OPTION", `Unknown project field: ${key}`, { field: key });
      }
    }
    const changes: { name?: string; type?: string; metadata?: ProjectMetadata } = {};
    if (updates.name !== undefined) changes.name = requireProjectName(updates.name);
    if (updates.type !== undefined) changes.type = requireProjectType(updates.type);
    let mergedMetadata = project.metadata;
    if (updates.metadata !== undefined) {
      mergedMetadata = cloneMetadata({ ...project.metadata, ...cloneMetadata(updates.metadata) });
    }
    changes.metadata = mergedMetadata;
    const updated = this.#update(id, changes);
    this.#logger.info(`Project updated: ${id}`, { id, fields: Object.keys(updates) });
    return updated;
  }

  updateProjectMetadata(id: string, metadata: Readonly<Record<string, unknown>>): Project {
    return this.updateProject(id, { metadata });
  }

  archiveProject(id: string): Project {
    const project = this.#require(id);
    if (project.status === "archived") {
      throw projectError("PROJECT_INVALID_STATE", `Project is already archived: ${id}`, { id, status: project.status });
    }
    const now = isoNow(this.#clock);
    const updated = this.#update(id, { status: "archived", archivedAt: now }, now);
    this.#logger.info(`Project archived: ${id}`, { id });
    return updated;
  }

  restoreProject(id: string): Project {
    const project = this.#require(id);
    if (project.status !== "archived") {
      throw projectError("PROJECT_INVALID_STATE", `Project is not archived: ${id}`, { id, status: project.status });
    }
    const now = isoNow(this.#clock);
    const restored: Project = Object.freeze({
      ...project,
      status: "closed" as const,
      archivedAt: undefined,
      updatedAt: now,
      lastModifiedAt: now,
    });
    this.#registry.update(restored);
    this.#logger.info(`Project restored: ${id}`, { id });
    return restored;
  }

  // ---------------------------------------------------------------- registry

  registerProject(project: Project): Project {
    const validated = this.#validateProjectRecord(project);
    const registered = this.#registry.register(validated);
    this.#logger.info(`Project registered: ${validated.id}`, { id: validated.id });
    return registered;
  }

  unregisterProject(id: string): Project {
    const removed = this.#registry.unregister(id);
    this.#logger.info(`Project unregistered: ${id}`, { id });
    return removed;
  }

  listProjects(options: ProjectSearchOptions = {}): Project[] {
    if (options === undefined || Object.keys(options).length === 0) return this.#registry.list();
    return this.#registry.searchByName("", options);
  }

  findProject(id: string): Project | undefined {
    if (typeof id !== "string" || id.length === 0) {
      throw projectError("PROJECT_INVALID_OPTION", "Project id must be a non-empty string", { field: "id" });
    }
    return this.#registry.findById(id);
  }

  getProject(id: string): Project {
    return this.#require(id);
  }

  searchProjectsByName(query: string, options: ProjectSearchOptions = {}): Project[] {
    return this.#registry.searchByName(query, options);
  }

  /** Returns projects whose directories are missing or not a directory. */
  detectMissingDirectories(): Project[] {
    return this.#registry.list().filter((project) => !this.#directoryIsValid(project.directory));
  }

  // ---------------------------------------------------------------- files and metadata

  /** Re-scans the project directory and updates the tracked file list. */
  syncProjectFiles(id: string): Project {
    const project = this.#require(id);
    this.#ensureDirectory(project);
    const entries = this.#files.searchDirectory(project.directory, /.*/, {
      recursive: true,
      type: "file",
      maxResults: 100000,
    });
    const prefix = `${project.directory}/`;
    const previous = new Map(project.files.map((file) => [file.path, file]));
    const now = isoNow(this.#clock);
    const files: ProjectFileRecord[] = entries.map((info) => {
      const relativePath = info.path.startsWith(prefix) ? info.path.slice(prefix.length) : info.path;
      return Object.freeze({
        path: relativePath,
        name: info.name,
        extension: info.extension,
        size: info.size,
        modifiedAt: info.modifiedAt,
        trackedAt: previous.get(relativePath)?.trackedAt ?? now,
      });
    });
    files.sort((a, b) => a.path.localeCompare(b.path));
    return this.#update(id, { files: Object.freeze(files) }, now);
  }

  trackProjectFile(id: string, relativePath: string): ProjectFileRecord {
    const project = this.#require(id);
    const normalized = normalizeRelativeFilePath(relativePath);
    this.#ensureDirectory(project);
    let info;
    try {
      info = this.#files.getFileInfo(`${project.directory}/${normalized}`);
    } catch (error) {
      if (isNexusError(error, "FILE_OUTSIDE_ROOT") || isNexusError(error, "FILE_INVALID_PATH")) {
        throw projectError("PROJECT_INVALID_OPTION", "path must stay inside the project directory", { field: "path" });
      }
      throw error;
    }
    if (info.type !== "file") {
      throw projectError("PROJECT_INVALID_OPTION", `Path is not a file: ${relativePath}`, { field: "path" });
    }
    const filePath = info.path.slice(`${project.directory}/`.length);
    const now = isoNow(this.#clock);
    const existing = project.files.find((file) => file.path === filePath);
    const record: ProjectFileRecord = Object.freeze({
      path: filePath,
      name: info.name,
      extension: info.extension,
      size: info.size,
      modifiedAt: info.modifiedAt,
      trackedAt: existing?.trackedAt ?? now,
    });
    const files = [...project.files.filter((file) => file.path !== filePath), record].sort((a, b) =>
      a.path.localeCompare(b.path),
    );
    this.#registry.update(Object.freeze({ ...project, files: Object.freeze(files), updatedAt: now, lastModifiedAt: now }));
    return record;
  }

  untrackProjectFile(id: string, relativePath: string): Project {
    const project = this.#require(id);
    const normalized = normalizeRelativeFilePath(relativePath);
    if (!project.files.some((file) => file.path === normalized)) {
      throw projectError("PROJECT_NOT_FOUND", `Project file is not tracked: ${normalized}`, { id, path: normalized });
    }
    return this.#update(id, { files: Object.freeze(project.files.filter((file) => file.path !== normalized)) });
  }

  /** Absolute path of a project directory inside the approved projects root. */
  getProjectDirectoryPath(id: string): string {
    const project = this.#require(id);
    return join(this.#files.rootDirectory, project.directory);
  }

  // ---------------------------------------------------------------- internals

  #require(id: string): Project {
    if (typeof id !== "string" || id.length === 0) {
      throw projectError("PROJECT_INVALID_OPTION", "Project id must be a non-empty string", { field: "id" });
    }
    const project = this.#registry.findById(id);
    if (project === undefined) {
      throw new NexusError("PROJECT_NOT_FOUND", `Project not found: ${id}`, { details: { id } });
    }
    return project;
  }

  #update(id: string, changes: Partial<Project>, timestamp?: string): Project {
    const project = this.#require(id);
    const now = timestamp ?? isoNow(this.#clock);
    const updated: Project = Object.freeze({
      ...project,
      ...changes,
      updatedAt: now,
      lastModifiedAt: now,
    });
    this.#registry.update(updated);
    return updated;
  }

  #directoryExistsForCreate(directory: string): boolean {
    try {
      return this.#files.exists(directory);
    } catch (error) {
      if (
        isNexusError(error, "FILE_INVALID_PATH") ||
        isNexusError(error, "FILE_OUTSIDE_ROOT") ||
        isNexusError(error, "FILE_INVALID_OPTION")
      ) {
        throw projectError("PROJECT_INVALID_OPTION", `Invalid project directory: ${directory}`, { field: "directory" });
      }
      throw error;
    }
  }

  #directoryIsValid(directory: string): boolean {
    try {
      return this.#files.getFileInfo(directory).type === "directory";
    } catch (error) {
      if (isNexusError(error, "FILE_NOT_FOUND") || isNexusError(error, "FILE_NOT_A_DIRECTORY")) return false;
      if (
        isNexusError(error, "FILE_INVALID_PATH") ||
        isNexusError(error, "FILE_OUTSIDE_ROOT") ||
        isNexusError(error, "FILE_INVALID_OPTION")
      ) {
        return false;
      }
      throw error;
    }
  }

  #ensureDirectory(project: Project): void {
    if (!this.#directoryIsValid(project.directory)) {
      throw projectError("PROJECT_DIRECTORY_MISSING", `Project directory is missing: ${project.directory}`, {
        id: project.id,
        directory: project.directory,
      });
    }
  }

  #validateProjectRecord(input: unknown): Project {
    if (!isRecord(input)) {
      throw projectError("PROJECT_INVALID", "Project record must be an object");
    }
    const id = requireProjectId(input.id);
    const name = requireProjectName(input.name);
    const type = requireProjectType(input.type);
    const directory = normalizeDirectory(input.directory);
    const status: ProjectStatus = requireStatus(input.status);
    for (const field of ["createdAt", "updatedAt", "lastModifiedAt"] as const) {
      if (typeof input[field] !== "string" || Number.isNaN(Date.parse(input[field] as string))) {
        throw projectError("PROJECT_INVALID", `Project ${field} must be an ISO date string`, { field });
      }
    }
    if (input.archivedAt !== undefined && typeof input.archivedAt !== "string") {
      throw projectError("PROJECT_INVALID", "Project archivedAt must be an ISO date string", { field: "archivedAt" });
    }
    const metadata = cloneMetadata(input.metadata);
    const files = input.files ?? [];
    if (!Array.isArray(files)) {
      throw projectError("PROJECT_INVALID", "Project files must be an array", { field: "files" });
    }
    const validatedFiles: ProjectFileRecord[] = files.map((file, index) => {
      if (!isRecord(file) || typeof file["path"] !== "string" || typeof file["name"] !== "string") {
        throw projectError("PROJECT_INVALID", `Project file at index ${index} is invalid`, { field: "files" });
      }
      return Object.freeze({
        path: file["path"],
        name: file["name"],
        extension: typeof file["extension"] === "string" ? file["extension"] : "",
        size: typeof file["size"] === "number" && Number.isFinite(file["size"]) ? file["size"] : 0,
        modifiedAt: typeof file["modifiedAt"] === "string" ? file["modifiedAt"] : (input["lastModifiedAt"] as string),
        trackedAt: typeof file["trackedAt"] === "string" ? file["trackedAt"] : (input["createdAt"] as string),
      });
    });
    const project: Project = {
      id,
      name,
      type,
      directory,
      status,
      createdAt: input["createdAt"] as string,
      updatedAt: input["updatedAt"] as string,
      lastModifiedAt: input["lastModifiedAt"] as string,
      ...(typeof input["archivedAt"] === "string" ? { archivedAt: input["archivedAt"] } : {}),
      metadata,
      files: Object.freeze(validatedFiles),
    };
    return Object.freeze(project);
  }
}

export function createProjectManager(options: ProjectManagerOptions): ProjectManager {
  return new ProjectManager(options);
}
