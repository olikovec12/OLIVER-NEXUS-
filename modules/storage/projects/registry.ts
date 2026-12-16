import { NexusError } from "../../../core/engine/index.ts";
import { InMemoryProjectStore } from "./store.ts";
import type { Project, ProjectRegistryLike, ProjectSearchOptions, ProjectStore } from "./types.ts";
import { projectError } from "./validation.ts";

/** In-memory project registry backed by a `ProjectStore` for persistence. */
export class ProjectRegistry implements ProjectRegistryLike {
  readonly #projects = new Map<string, Project>();
  readonly #store: ProjectStore;

  constructor(store: ProjectStore = new InMemoryProjectStore()) {
    this.#store = store;
    for (const project of store.loadAll()) {
      this.#projects.set(project.id, project);
    }
  }

  register(project: Project): Project {
    if (this.#projects.has(project.id)) {
      throw new NexusError("PROJECT_DUPLICATE", `Project already registered: ${project.id}`, {
        details: { id: project.id },
      });
    }
    this.#store.save(project);
    this.#projects.set(project.id, project);
    return project;
  }

  update(project: Project): Project {
    this.#require(project.id);
    this.#store.save(project);
    this.#projects.set(project.id, project);
    return project;
  }

  unregister(id: string): Project {
    const project = this.#require(id);
    this.#store.remove(id);
    this.#projects.delete(id);
    return project;
  }

  findById(id: string): Project | undefined {
    return this.#projects.get(id);
  }

  get(id: string): Project {
    return this.#require(id);
  }

  has(id: string): boolean {
    return this.#projects.has(id);
  }

  list(): Project[] {
    return [...this.#projects.values()].sort((a, b) => {
      const byDate = a.createdAt.localeCompare(b.createdAt);
      return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
    });
  }

  searchByName(query: string, options: ProjectSearchOptions = {}): Project[] {
    if (typeof query !== "string") {
      throw projectError("PROJECT_INVALID_OPTION", "query must be a string", { field: "query" });
    }
    if (options.status !== undefined && options.status !== "open" && options.status !== "closed" && options.status !== "archived") {
      throw projectError("PROJECT_INVALID_OPTION", 'status must be "open", "closed" or "archived"', { field: "status" });
    }
    const needle = query.trim().toLowerCase();
    return this.list().filter((project) => {
      if (options.status !== undefined && project.status !== options.status) return false;
      if (options.type !== undefined && project.type !== options.type) return false;
      return needle.length === 0 || project.name.toLowerCase().includes(needle);
    });
  }

  /** Returns projects whose directories are reported as missing by `directoryExists`. */
  detectMissingDirectories(directoryExists: (directory: string) => boolean): Project[] {
    if (typeof directoryExists !== "function") {
      throw projectError("PROJECT_INVALID_OPTION", "directoryExists must be a function", { field: "directoryExists" });
    }
    return this.list().filter((project) => !directoryExists(project.directory));
  }

  #require(id: string): Project {
    if (typeof id !== "string" || id.length === 0) {
      throw projectError("PROJECT_INVALID_OPTION", "Project id must be a non-empty string", { field: "id" });
    }
    const project = this.#projects.get(id);
    if (project === undefined) {
      throw new NexusError("PROJECT_NOT_FOUND", `Project not found: ${id}`, { details: { id } });
    }
    return project;
  }
}

export function createProjectRegistry(store?: ProjectStore): ProjectRegistry {
  return new ProjectRegistry(store);
}
