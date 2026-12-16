import { defineModule, type ModuleContext, type NexusModule } from "../engine/index.ts";
import { SecurityManager, type SecurityManagerOptions } from "./security-manager.ts";

export interface SecurityModuleOptions extends Omit<SecurityManagerOptions, "logger" | "events"> {
  /** Module id, default `"security"`. */
  readonly id?: string;
  /** Called during `initialize` after the security manager is ready. */
  readonly onReady?: (manager: SecurityManager, context: ModuleContext) => void;
}

/** NEXUS CORE module wrapper for the security system. */
export function createSecurityModule(options: SecurityModuleOptions = {}): NexusModule {
  let manager: SecurityManager | undefined;
  return defineModule({
    id: options.id ?? "security",
    description: "Security system: users, roles, permissions, confirmations, audit, secrets and secure configuration.",
    initialize(context: ModuleContext) {
      const { id: _id, onReady, ...rest } = options;
      const created = new SecurityManager({
        ...rest,
        logger: context.logger,
        events: context.events,
      });
      manager = created;
      created.audit.record({
        type: "system",
        actor: "system",
        action: "security.initialized",
        success: true,
        message: "Security system initialized",
      });
      onReady?.(created, context);
      context.logger.debug("Security module ready");
    },
    shutdown() {
      try {
        manager?.dispose();
      } finally {
        manager = undefined;
      }
    },
  });
}
