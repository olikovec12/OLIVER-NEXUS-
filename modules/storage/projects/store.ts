import type { Project, ProjectStore } from "./types.ts";

/** In-memory project store. Task 6 adds a SQLite-backed store. */
export class InMemoryProjectStore implements ProjectStore {
  readonly #projects = new Map<string, Project>();

  loadAll(): Project[] {
    return [...this.#projects.values()];
  }

  save(project: Project): void {
    this.#projects.set(project.id, project);
  }

  remove(id: string): void {
    this.#projects.delete(id);
  }
}
