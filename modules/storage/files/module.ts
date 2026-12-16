import { defineModule, type ModuleContext, type NexusModule } from "../../../core/engine/index.ts";
import { createFileManager, type FileManager } from "./file-manager.ts";
import type { FileManagerOptions } from "./types.ts";

export interface FileModuleOptions extends Omit<FileManagerOptions, "logger"> {
  /** Module id, default `"storage.files"`. */
  readonly id?: string;
  /** Called during `initialize` after the file manager is ready. */
  readonly onReady?: (manager: FileManager, context: ModuleContext) => void;
}

/**
 * NEXUS CORE module wrapper for the file management system. The core supplies
 * the scoped module logger; the manager is available through `onReady`.
 */
export function createFileModule(options: FileModuleOptions): NexusModule {
  return defineModule({
    id: options.id ?? "storage.files",
    description: "File management system rooted at an approved directory.",
    initialize(context: ModuleContext) {
      const manager = createFileManager({
        rootDirectory: options.rootDirectory,
        logger: context.logger,
        ...(options.clock === undefined ? {} : { clock: options.clock }),
      });
      options.onReady?.(manager, context);
      context.logger.debug("File module ready", { rootDirectory: manager.rootDirectory });
    },
  });
}
