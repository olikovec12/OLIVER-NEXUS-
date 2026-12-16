import { defineModule, type ModuleContext, type NexusModule } from "../../../core/engine/index.ts";
import { createProjectManager, type ProjectManager } from "./project-manager.ts";
import type { ProjectManagerOptions } from "./types.ts";

export interface ProjectModuleOptions extends Omit<ProjectManagerOptions, "logger"> {
  /** Module id, default `"storage.projects"`. */
  readonly id?: string;
  /** Called during `initialize` after the project manager is ready. */
  readonly onReady?: (manager: ProjectManager, context: ModuleContext) => void;
}

/** NEXUS CORE module wrapper for the project management system. */
export function createProjectModule(options: ProjectModuleOptions): NexusModule {
  return defineModule({
    id: options.id ?? "storage.projects",
    description: "Project management system using the file management system.",
    initialize(context: ModuleContext) {
      const manager = createProjectManager({
        projectsRoot: options.projectsRoot,
        logger: context.logger,
        ...(options.registry === undefined ? {} : { registry: options.registry }),
        ...(options.store === undefined ? {} : { store: options.store }),
        ...(options.clock === undefined ? {} : { clock: options.clock }),
        ...(options.idGenerator === undefined ? {} : { idGenerator: options.idGenerator }),
      });
      options.onReady?.(manager, context);
      context.logger.debug("Project module ready", { projectsRoot: manager.projectsRoot });
    },
  });
}
