import { isNexusError, NexusError } from "../../../core/engine/index.ts";
import { ProjectManager } from "./project-manager.ts";
import type { ProjectManagerOptions } from "./types.ts";

export { ProjectManager } from "./project-manager.ts";

/** Creates a ProjectManager and maps invalid projectsRoot options to PROJECT_INVALID_OPTION. */
export function createProjectManager(options: ProjectManagerOptions): ProjectManager {
  try {
    return new ProjectManager(options);
  } catch (error) {
    if (isNexusError(error) && error.code === "FILE_INVALID_OPTION" && (error.message.includes("rootDirectory") || error.message.includes("root directory"))) {
      throw new NexusError("PROJECT_INVALID_OPTION", error.message, { cause: error, details: { field: "projectsRoot" } });
    }
    throw error;
  }
}
export { createProjectModule } from "./module.ts";
export type { ProjectModuleOptions } from "./module.ts";
export { createProjectRegistry, ProjectRegistry } from "./registry.ts";
export { InMemoryProjectStore } from "./store.ts";
export type {
  CreateProjectInput,
  Project,
  ProjectFileRecord,
  ProjectManagerOptions,
  ProjectMetadata,
  ProjectMetadataValue,
  ProjectRegistryLike,
  ProjectSearchOptions,
  ProjectStatus,
  ProjectStore,
  ProjectUpdates,
} from "./types.ts";
