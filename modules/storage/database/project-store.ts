import { Logger, NexusError } from "../../../core/engine/index.ts";
import type { Project, ProjectStore } from "../projects/index.ts";
import type { NexusDatabase } from "./database.ts";
import { ProjectRepository } from "./project-repository.ts";

export interface SqliteProjectStoreOptions {
  readonly logger?: Logger;
  /** Record project saves and removals in `operation_history`. Defaults to `true`. */
  readonly recordHistory?: boolean;
}

/** SQLite-backed `ProjectStore` for the Project Management System (Task 6 integration). */
export class SqliteProjectStore implements ProjectStore {
  readonly #db: NexusDatabase;
  readonly #repository: ProjectRepository;
  readonly #logger: Logger;
  readonly #recordHistory: boolean;

  constructor(db: NexusDatabase, options: SqliteProjectStoreOptions = {}) {
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      throw new NexusError("DB_INVALID_OPTION", "SqliteProjectStore options must be an object");
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("DB_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.recordHistory !== undefined && typeof options.recordHistory !== "boolean") {
      throw new NexusError("DB_INVALID_OPTION", "recordHistory must be a boolean", { details: { field: "recordHistory" } });
    }
    this.#db = db;
    this.#repository = new ProjectRepository(db);
    this.#logger = options.logger === undefined ? new Logger({ scope: "project-store" }) : options.logger.child("project-store");
    this.#recordHistory = options.recordHistory ?? true;
  }

  /** Direct access to project CRUD and search. */
  get repository(): ProjectRepository {
    return this.#repository;
  }

  loadAll(): Project[] {
    return this.#repository.loadAll();
  }

  save(project: Project): void {
    this.#repository.save(project);
    if (this.#recordHistory) {
      this.#db.history.record("project.save", "project", project.id, { name: project.name, status: project.status });
    }
    this.#logger.debug(`Project persisted: ${project.id}`, { id: project.id });
  }

  remove(id: string): void {
    const removed = this.#repository.delete(id);
    if (!removed) return;
    if (this.#recordHistory) {
      this.#db.history.record("project.remove", "project", id);
    }
    this.#logger.debug(`Project removed: ${id}`, { id });
  }
}
