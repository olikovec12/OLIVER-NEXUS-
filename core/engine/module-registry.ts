import { NexusError } from "./errors.ts";
import type { ModuleInfo, ModuleState, NexusModule } from "./module.ts";

export const MODULE_ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;

interface ModuleRecord {
  readonly module: NexusModule;
  readonly dependencies: readonly string[];
  state: ModuleState;
}

function validateModule(module: unknown): asserts module is NexusModule {
  if (module === null || typeof module !== "object") {
    throw new NexusError("MODULE_INVALID", "Module must be an object");
  }
  const candidate = module as Partial<NexusModule>;
  if (typeof candidate.id !== "string" || !MODULE_ID_PATTERN.test(candidate.id) || candidate.id.length > 128) {
    throw new NexusError("MODULE_INVALID", `Invalid module id: ${String(candidate.id)}`, {
      details: { id: candidate.id },
    });
  }
  const id = candidate.id;
  for (const hook of ["initialize", "shutdown"] as const) {
    if (candidate[hook] !== undefined && typeof candidate[hook] !== "function") {
      throw new NexusError("MODULE_INVALID", `Module "${id}" has a non-function ${hook}`, { details: { id } });
    }
  }
  const deps = candidate.dependencies ?? [];
  if (!Array.isArray(deps)) {
    throw new NexusError("MODULE_INVALID", `Module "${id}" dependencies must be an array`, { details: { id } });
  }
  const seen = new Set<string>();
  for (const dep of deps) {
    if (typeof dep !== "string" || !MODULE_ID_PATTERN.test(dep)) {
      throw new NexusError("MODULE_INVALID", `Module "${id}" has an invalid dependency id: ${String(dep)}`, {
        details: { id, dependency: dep },
      });
    }
    if (dep === id) {
      throw new NexusError("MODULE_DEPENDENCY_CYCLE", `Module "${id}" depends on itself`, { details: { cycle: [id, id] } });
    }
    if (seen.has(dep)) {
      throw new NexusError("MODULE_INVALID", `Module "${id}" lists dependency "${dep}" twice`, {
        details: { id, dependency: dep },
      });
    }
    seen.add(dep);
  }
}

/**
 * Holds registered modules and resolves their initialization order.
 * Dependencies may be registered in any order; they are checked when the
 * order is resolved, which also detects missing modules and cycles.
 */
export class ModuleRegistry {
  readonly #records = new Map<string, ModuleRecord>();

  get size(): number {
    return this.#records.size;
  }

  register(module: NexusModule): void {
    validateModule(module);
    if (this.#records.has(module.id)) {
      throw new NexusError("MODULE_DUPLICATE", `Module "${module.id}" is already registered`, {
        details: { id: module.id },
      });
    }
    this.#records.set(module.id, {
      module,
      dependencies: Object.freeze([...(module.dependencies ?? [])]),
      state: "registered",
    });
  }

  unregister(id: string): NexusModule {
    const record = this.#require(id);
    const dependents = this.dependentsOf(id);
    if (dependents.length > 0) {
      throw new NexusError("MODULE_HAS_DEPENDENTS", `Module "${id}" is required by: ${dependents.join(", ")}`, {
        details: { id, dependents },
      });
    }
    this.#records.delete(id);
    return record.module;
  }

  has(id: string): boolean {
    return this.#records.has(id);
  }

  get(id: string): NexusModule | undefined {
    return this.#records.get(id)?.module;
  }

  getState(id: string): ModuleState {
    return this.#require(id).state;
  }

  setState(id: string, state: ModuleState): void {
    this.#require(id).state = state;
  }

  ids(): string[] {
    return [...this.#records.keys()];
  }

  list(): ModuleInfo[] {
    return [...this.#records.values()].map((record) => ({
      id: record.module.id,
      version: record.module.version,
      dependencies: record.dependencies,
      state: record.state,
    }));
  }

  dependentsOf(id: string): string[] {
    return [...this.#records.values()]
      .filter((record) => record.dependencies.includes(id))
      .map((record) => record.module.id);
  }

  /** Deterministic topological order (registration order breaks ties). */
  resolveOrder(): string[] {
    for (const [id, record] of this.#records) {
      const missing = record.dependencies.filter((dep) => !this.#records.has(dep));
      if (missing.length > 0) {
        throw new NexusError("MODULE_DEPENDENCY_MISSING", `Module "${id}" is missing dependencies: ${missing.join(", ")}`, {
          details: { id, missing },
        });
      }
    }

    const order: string[] = [];
    const visiting: string[] = [];
    const done = new Set<string>();

    const visit = (id: string): void => {
      if (done.has(id)) return;
      const cycleStart = visiting.indexOf(id);
      if (cycleStart !== -1) {
        const cycle = [...visiting.slice(cycleStart), id];
        throw new NexusError("MODULE_DEPENDENCY_CYCLE", `Dependency cycle: ${cycle.join(" -> ")}`, { details: { cycle } });
      }
      visiting.push(id);
      for (const dep of this.#require(id).dependencies) visit(dep);
      visiting.pop();
      done.add(id);
      order.push(id);
    };

    for (const id of this.#records.keys()) visit(id);
    return order;
  }

  #require(id: string): ModuleRecord {
    const record = this.#records.get(id);
    if (!record) throw new NexusError("MODULE_NOT_FOUND", `Module "${id}" is not registered`, { details: { id } });
    return record;
  }
}
