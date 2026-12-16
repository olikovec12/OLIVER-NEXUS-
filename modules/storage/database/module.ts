import { defineModule, type ModuleContext, type NexusModule } from "../../../core/engine/index.ts";
import { NexusDatabase } from "./database.ts";
import type { DatabaseOptions } from "./types.ts";

export interface DatabaseModuleOptions extends Omit<DatabaseOptions, "logger"> {
  /** Module id, default `"storage.database"`. */
  readonly id?: string;
  /** Called during `initialize` after the database is open and migrated. */
  readonly onReady?: (database: NexusDatabase, context: ModuleContext) => void;
}

/** NEXUS CORE module wrapper for the SQLite database engine. */
export function createDatabaseModule(options: DatabaseModuleOptions): NexusModule {
  let database: NexusDatabase | undefined;
  return defineModule({
    id: options.id ?? "storage.database",
    description: "SQLite database engine with migrations, backup and restore.",
    initialize(context: ModuleContext) {
      const opened = new NexusDatabase({
        path: options.path,
        logger: context.logger,
        ...(options.clock === undefined ? {} : { clock: options.clock }),
        ...(options.migrations === undefined ? {} : { migrations: options.migrations }),
      });
      try {
        opened.initialize();
      } catch (error) {
        if (opened.isOpen) {
          try {
            opened.close();
          } catch {
            // Keep the initialization error.
          }
        }
        throw error;
      }
      database = opened;
      options.onReady?.(opened, context);
      context.logger.debug("Database module ready", { path: opened.path });
    },
    shutdown() {
      if (database !== undefined && database.isOpen) {
        try {
          database.close();
        } finally {
          database = undefined;
        }
      }
      database = undefined;
    },
  });
}
