import { ConfigManager, type ConfigReader, type ConfigSchema } from "./config.ts";
import { NexusError, toError } from "./errors.ts";
import { EventBus, type EventMap } from "./event-bus.ts";
import { Lifecycle, type CoreState, type StateTransition } from "./lifecycle.ts";
import { Logger } from "./logger.ts";
import type { ModuleContext, ModuleInfo, NexusModule } from "./module.ts";
import { ModuleRegistry } from "./module-registry.ts";

/** Events the core itself publishes on its bus. Modules may publish any other valid event name. */
export interface CoreEvents {
  "core:state": StateTransition;
  "module:registered": { readonly id: string };
  "module:unregistered": { readonly id: string };
  "module:ready": { readonly id: string };
  "module:stopped": { readonly id: string };
  "module:failed": { readonly id: string; readonly phase: "initialize" | "shutdown"; readonly error: NexusError };
}

export interface NexusCoreOptions {
  readonly name?: string;
  readonly logger?: Logger;
  readonly config?: ConfigManager<ConfigSchema>;
  /** Maximum time for each module `initialize` / `shutdown` hook. Default 30 000 ms. */
  readonly hookTimeoutMs?: number;
}

export interface CoreStatus {
  readonly name: string;
  readonly state: CoreState;
  readonly modules: readonly ModuleInfo[];
}

const EMPTY_CONFIG: ConfigReader = {
  get: () => undefined,
  has: () => false,
};

async function withTimeout<T>(work: () => T | Promise<T>, ms: number, onTimeout: () => NexusError): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(work), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * NEXUS CORE manager: owns the lifecycle, module registry, event bus,
 * configuration and logger, and starts and stops modules in dependency order.
 */
export class NexusCore {
  readonly name: string;
  readonly logger: Logger;
  readonly events: EventBus<CoreEvents & EventMap>;
  readonly config: ConfigReader;
  readonly #configManager: ConfigManager<ConfigSchema> | undefined;
  readonly #lifecycle = new Lifecycle();
  readonly #registry = new ModuleRegistry();
  readonly #hookTimeoutMs: number;
  #started: string[] = [];

  constructor(options: NexusCoreOptions = {}) {
    const hookTimeoutMs = options.hookTimeoutMs ?? 30_000;
    if (!Number.isFinite(hookTimeoutMs) || hookTimeoutMs <= 0) {
      throw new NexusError("CONFIG_INVALID", "hookTimeoutMs must be a positive number");
    }
    this.name = options.name ?? "nexus-core";
    this.logger = options.logger ?? new Logger({ scope: this.name });
    this.#configManager = options.config;
    this.config = options.config ?? EMPTY_CONFIG;
    this.#hookTimeoutMs = hookTimeoutMs;
    this.events = new EventBus<CoreEvents & EventMap>({
      onListenerError: (error, event) => this.logger.error(`Event listener failed for "${event}"`, { error }),
    });
    this.#lifecycle.onTransition((change) => {
      this.logger.debug(`Core state ${change.from} -> ${change.to}`);
      void this.events.emit("core:state", change);
    });
  }

  get state(): CoreState {
    return this.#lifecycle.state;
  }

  register(module: NexusModule): this {
    this.#lifecycle.assertState(["created", "stopped", "failed"], "register modules");
    this.#registry.register(module);
    this.logger.info(`Module registered: ${module.id}`);
    void this.events.emit("module:registered", { id: module.id });
    return this;
  }

  unregister(id: string): this {
    this.#lifecycle.assertState(["created", "stopped", "failed"], "unregister modules");
    this.#registry.unregister(id);
    this.logger.info(`Module unregistered: ${id}`);
    void this.events.emit("module:unregistered", { id });
    return this;
  }

  hasModule(id: string): boolean {
    return this.#registry.has(id);
  }

  listModules(): ModuleInfo[] {
    return this.#registry.list();
  }

  status(): CoreStatus {
    return { name: this.name, state: this.state, modules: this.listModules() };
  }

  /**
   * Validates configuration, resolves dependency order and initializes every
   * module. If any step fails, already initialized modules are shut down in
   * reverse order, the core enters "failed" and the error is rethrown.
   */
  async start(): Promise<void> {
    this.#lifecycle.transition("starting");
    let order: string[];
    try {
      this.#configManager?.validate();
      order = this.#registry.resolveOrder();
    } catch (error) {
      this.logger.error("Core failed to start", { error });
      this.#lifecycle.transition("failed");
      throw error;
    }

    for (const id of this.#registry.ids()) this.#registry.setState(id, "registered");
    this.#started = [];

    for (const id of order) {
      const module = this.#registry.get(id) as NexusModule;
      this.#registry.setState(id, "initializing");
      try {
        if (module.initialize) {
          await withTimeout(
            () => module.initialize?.(this.#context(id)),
            this.#hookTimeoutMs,
            () => new NexusError("MODULE_TIMEOUT", `Module "${id}" did not initialize within ${this.#hookTimeoutMs} ms`, {
              details: { id, phase: "initialize" },
            }),
          );
        }
      } catch (cause) {
        const error = new NexusError("MODULE_INIT_FAILED", `Module "${id}" failed to initialize: ${toError(cause).message}`, {
          cause,
          details: { id },
        });
        this.#registry.setState(id, "failed");
        this.logger.error(`Module failed to initialize: ${id}`, { error });
        await this.events.emit("module:failed", { id, phase: "initialize", error });
        await this.#shutdownStarted();
        this.#lifecycle.transition("failed");
        throw error;
      }
      this.#registry.setState(id, "ready");
      this.#started.push(id);
      this.logger.info(`Module ready: ${id}`);
      await this.events.emit("module:ready", { id });
    }

    this.#lifecycle.transition("running");
    this.logger.info(`Core running with ${order.length} module(s)`);
  }

  /**
   * Shuts modules down in reverse initialization order. Every module gets a
   * chance to stop even if an earlier one fails; failures are collected and
   * thrown together as `MODULE_STOP_FAILED` after the core enters "failed".
   */
  async stop(): Promise<void> {
    this.#lifecycle.transition("stopping");
    const failures = await this.#shutdownStarted();
    if (failures.length > 0) {
      this.#lifecycle.transition("failed");
      throw new NexusError("MODULE_STOP_FAILED", `Modules failed to stop: ${failures.map((f) => f.id).join(", ")}`, {
        cause: failures[0]?.error,
        details: { modules: failures.map((f) => f.id) },
      });
    }
    this.#lifecycle.transition("stopped");
    this.logger.info("Core stopped");
  }

  #context(moduleId: string): ModuleContext {
    return {
      moduleId,
      coreName: this.name,
      logger: this.logger.child(moduleId),
      events: this.events,
      config: this.config,
    };
  }

  async #shutdownStarted(): Promise<Array<{ id: string; error: NexusError }>> {
    const failures: Array<{ id: string; error: NexusError }> = [];
    for (const id of [...this.#started].reverse()) {
      const module = this.#registry.get(id) as NexusModule;
      this.#registry.setState(id, "stopping");
      try {
        if (module.shutdown) {
          await withTimeout(
            () => module.shutdown?.(this.#context(id)),
            this.#hookTimeoutMs,
            () => new NexusError("MODULE_TIMEOUT", `Module "${id}" did not shut down within ${this.#hookTimeoutMs} ms`, {
              details: { id, phase: "shutdown" },
            }),
          );
        }
        this.#registry.setState(id, "stopped");
        this.logger.info(`Module stopped: ${id}`);
        await this.events.emit("module:stopped", { id });
      } catch (cause) {
        const error = new NexusError("MODULE_STOP_FAILED", `Module "${id}" failed to shut down: ${toError(cause).message}`, {
          cause,
          details: { id },
        });
        this.#registry.setState(id, "failed");
        this.logger.error(`Module failed to shut down: ${id}`, { error });
        await this.events.emit("module:failed", { id, phase: "shutdown", error });
        failures.push({ id, error });
      }
    }
    this.#started = [];
    return failures;
  }
}

export function createCore(options: NexusCoreOptions = {}): NexusCore {
  return new NexusCore(options);
}
