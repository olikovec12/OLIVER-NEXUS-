import type { ConfigReader } from "./config.ts";
import type { EventBus, EventMap } from "./event-bus.ts";
import type { Logger } from "./logger.ts";

export const MODULE_STATES = ["registered", "initializing", "ready", "stopping", "stopped", "failed"] as const;
export type ModuleState = (typeof MODULE_STATES)[number];

/** Everything a module receives from the core. Modules never import each other. */
export interface ModuleContext {
  readonly moduleId: string;
  readonly coreName: string;
  readonly logger: Logger;
  readonly events: EventBus<EventMap>;
  readonly config: ConfigReader;
}

export interface NexusModule {
  /** Lower-case id, optionally dotted: `storage`, `connectors.blender`. */
  readonly id: string;
  readonly version?: string;
  readonly description?: string;
  /** Ids of modules that must be initialized before this one. */
  readonly dependencies?: readonly string[];
  initialize?(context: ModuleContext): void | Promise<void>;
  shutdown?(context: ModuleContext): void | Promise<void>;
}

export interface ModuleInfo {
  readonly id: string;
  readonly version: string | undefined;
  readonly dependencies: readonly string[];
  readonly state: ModuleState;
}

/** Identity helper that gives module literals full type checking. */
export function defineModule<M extends NexusModule>(module: M): M {
  return module;
}
