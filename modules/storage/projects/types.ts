import type { Logger } from "../../../core/engine/index.ts";

export type ProjectStatus = "open" | "closed" | "archived";

export type ProjectMetadataValue =
  | string
  | number
  | boolean
  | null
  | ProjectMetadataValue[]
  | { [key: string]: ProjectMetadataValue };

export type ProjectMetadata = Readonly<Record<string, ProjectMetadataValue>>;

/** A project file tracked inside the project directory. `path` is relative to the project directory. */
export interface ProjectFileRecord {
  readonly path: string;
  readonly name: string;
  readonly extension: string;
  readonly size: number;
  readonly modifiedAt: string;
  readonly trackedAt: string;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  /** Directory of the project, relative to the projects root. */
  readonly directory: string;
  readonly status: ProjectStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastModifiedAt: string;
  readonly archivedAt?: string;
  readonly metadata: ProjectMetadata;
  readonly files: readonly ProjectFileRecord[];
}

export interface CreateProjectInput {
  /** Optional custom id. Generated when omitted. */
  readonly id?: string;
  readonly name: string;
  readonly type: string;
  /** Directory relative to the projects root. Defaults to the project id. */
  readonly directory?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ProjectUpdates {
  readonly name?: string;
  readonly type?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ProjectSearchOptions {
  readonly status?: ProjectStatus;
  readonly type?: string;
}

/** Persistence boundary for projects. Task 6 provides a SQLite implementation. */
export interface ProjectStore {
  loadAll(): Project[];
  save(project: Project): void;
  remove(id: string): void;
}

export interface ProjectManagerOptions {
  /** Approved root directory for all project directories. */
  readonly projectsRoot: string;
  /** Optional registry. When omitted, a registry backed by `store` or memory is used. */
  readonly registry?: ProjectRegistryLike;
  /** Optional store used when no registry is given. */
  readonly store?: ProjectStore;
  readonly logger?: Logger;
  readonly clock?: () => Date;
  readonly idGenerator?: () => string;
}

/** Minimal registry interface used by the manager. */
export interface ProjectRegistryLike {
  register(project: Project): Project;
  update(project: Project): Project;
  unregister(id: string): Project;
  findById(id: string): Project | undefined;
  get(id: string): Project;
  list(): Project[];
  searchByName(query: string, options?: ProjectSearchOptions): Project[];
}
