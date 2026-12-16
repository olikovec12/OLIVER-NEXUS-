import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  ConfigManager,
  createCore,
  createMemorySink,
  defineModule,
  isNexusError,
  Lifecycle,
  Logger,
  NexusCore,
  NexusError,
  REDACTED,
  type CoreState,
  type ModuleContext,
  type NexusModule,
} from "../core/engine/index.ts";

function setup(options: { config?: ConfigManager; hookTimeoutMs?: number } = {}) {
  const memory = createMemorySink();
  const logger = new Logger({ level: "debug", sinks: [memory.sink] });
  const core = createCore({ name: "test-core", logger, ...options });
  return { core, memory };
}

function tracked(id: string, log: string[], extra: Partial<NexusModule> = {}): NexusModule {
  return {
    id,
    initialize: () => {
      log.push(`init:${id}`);
    },
    shutdown: () => {
      log.push(`stop:${id}`);
    },
    ...extra,
  };
}

describe("lifecycle state machine", () => {
  it("follows the allowed transitions", () => {
    const lifecycle = new Lifecycle();
    const seen: string[] = [];
    lifecycle.onTransition(({ from, to }) => seen.push(`${from}>${to}`));
    for (const to of ["starting", "running", "stopping", "stopped", "starting", "failed", "starting"] as CoreState[]) {
      lifecycle.transition(to);
    }
    assert.equal(lifecycle.state, "starting");
    assert.equal(seen.length, 7);
  });

  it("rejects invalid transitions", () => {
    const lifecycle = new Lifecycle();
    assert.equal(lifecycle.canTransition("running"), false);
    assert.throws(() => lifecycle.transition("running"), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    assert.throws(() => lifecycle.transition("stopping"), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    assert.equal(lifecycle.state, "created");
  });

  it("a throwing observer cannot break a transition", () => {
    const lifecycle = new Lifecycle();
    lifecycle.onTransition(() => {
      throw new Error("observer");
    });
    assert.doesNotThrow(() => lifecycle.transition("starting"));
    assert.equal(lifecycle.state, "starting");
  });
});

describe("core: initialization and shutdown", () => {
  it("starts with no modules and stops cleanly", async () => {
    const { core } = setup();
    assert.ok(core instanceof NexusCore);
    assert.equal(core.state, "created");
    await core.start();
    assert.equal(core.state, "running");
    await core.stop();
    assert.equal(core.state, "stopped");
  });

  it("initializes in dependency order and shuts down in reverse", async () => {
    const log: string[] = [];
    const { core } = setup();
    core.register(tracked("workflow", log, { dependencies: ["storage", "ai"] }));
    core.register(tracked("ai", log, { dependencies: ["storage"] }));
    core.register(tracked("storage", log));
    await core.start();
    assert.deepEqual(log, ["init:storage", "init:ai", "init:workflow"]);
    assert.deepEqual(core.listModules().map((m) => m.state), ["ready", "ready", "ready"]);
    log.length = 0;
    await core.stop();
    assert.deepEqual(log, ["stop:workflow", "stop:ai", "stop:storage"]);
    assert.deepEqual(core.listModules().map((m) => m.state), ["stopped", "stopped", "stopped"]);
  });

  it("awaits async hooks", async () => {
    const log: string[] = [];
    const { core } = setup();
    core.register({
      id: "slow",
      initialize: async () => {
        await new Promise((r) => setTimeout(r, 10));
        log.push("init");
      },
    });
    core.register(tracked("after", log, { dependencies: ["slow"] }));
    await core.start();
    assert.deepEqual(log, ["init", "init:after"]);
    await core.stop();
  });

  it("can be restarted after stopping", async () => {
    const log: string[] = [];
    const { core } = setup();
    core.register(tracked("storage", log));
    await core.start();
    await core.stop();
    await core.start();
    assert.equal(core.state, "running");
    assert.deepEqual(log, ["init:storage", "stop:storage", "init:storage"]);
    await core.stop();
  });

  it("provides a scoped context to modules", async () => {
    const config = new ConfigManager({ dataDir: { type: "string", default: "/data" } });
    const { core, memory } = setup({ config });
    let context: ModuleContext | undefined;
    core.register(defineModule({
      id: "storage",
      initialize: (ctx: ModuleContext) => {
        context = ctx;
        ctx.logger.info("hello from storage");
      },
    }));
    await core.start();
    assert.ok(context);
    assert.equal(context.moduleId, "storage");
    assert.equal(context.coreName, "test-core");
    assert.equal(context.config.get("dataDir"), "/data");
    assert.equal(context.events, core.events);
    assert.ok(memory.entries.some((e) => e.scope === "storage" && e.message === "hello from storage"));
    await core.stop();
  });

  it("reports status", async () => {
    const { core } = setup();
    core.register({ id: "storage", version: "0.1.0" });
    assert.deepEqual(core.status(), {
      name: "test-core",
      state: "created",
      modules: [{ id: "storage", version: "0.1.0", dependencies: [], state: "registered" }],
    });
  });
});

describe("core: registration rules", () => {
  it("registers and unregisters modules before start", () => {
    const { core } = setup();
    core.register({ id: "storage" }).register({ id: "ai" });
    assert.ok(core.hasModule("ai"));
    core.unregister("ai");
    assert.equal(core.hasModule("ai"), false);
  });

  it("rejects duplicates and unknown ids", () => {
    const { core } = setup();
    core.register({ id: "storage" });
    assert.throws(() => core.register({ id: "storage" }), (e) => isNexusError(e, "MODULE_DUPLICATE"));
    assert.throws(() => core.unregister("ghost"), (e) => isNexusError(e, "MODULE_NOT_FOUND"));
  });

  it("refuses registration changes while running", async () => {
    const { core } = setup();
    core.register({ id: "storage" });
    await core.start();
    assert.throws(() => core.register({ id: "ai" }), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    assert.throws(() => core.unregister("storage"), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    await core.stop();
    assert.doesNotThrow(() => core.unregister("storage"));
  });
});

describe("core: events", () => {
  it("publishes lifecycle and module events", async () => {
    const { core } = setup();
    const events: string[] = [];
    core.events.on("core:state", ({ to }) => {
      events.push(`state:${to}`);
    });
    core.events.on("module:registered", ({ id }) => {
      events.push(`registered:${id}`);
    });
    core.events.on("module:ready", ({ id }) => {
      events.push(`ready:${id}`);
    });
    core.events.on("module:stopped", ({ id }) => {
      events.push(`stopped:${id}`);
    });
    core.register({ id: "storage" });
    await core.start();
    await core.stop();
    assert.deepEqual(events, [
      "registered:storage",
      "state:starting",
      "ready:storage",
      "state:running",
      "state:stopping",
      "stopped:storage",
      "state:stopped",
    ]);
  });

  it("lets modules communicate through the bus without importing each other", async () => {
    const { core } = setup();
    const received: unknown[] = [];
    core.register({
      id: "storage",
      initialize: (ctx) => {
        ctx.events.on("storage:file-saved", (payload) => {
          received.push(payload);
        });
      },
    });
    core.register({
      id: "workflow",
      dependencies: ["storage"],
      initialize: async (ctx) => {
        await ctx.events.emit("storage:file-saved", { path: "/project/a.blend" });
      },
    });
    await core.start();
    assert.deepEqual(received, [{ path: "/project/a.blend" }]);
    await core.stop();
  });

  it("logs failing listeners without affecting the core", async () => {
    const { core, memory } = setup();
    core.events.on("module:ready", () => {
      throw new Error("listener token=abc123");
    });
    core.register({ id: "storage" });
    await core.start();
    assert.equal(core.state, "running");
    const entry = memory.entries.find((e) => e.message.includes("Event listener failed"));
    assert.ok(entry);
    assert.ok(!JSON.stringify(memory.entries).includes("abc123"));
    await core.stop();
  });
});

describe("core: error states", () => {
  it("fails to start when a dependency is missing", async () => {
    const { core } = setup();
    core.register({ id: "workflow", dependencies: ["storage"] });
    await assert.rejects(core.start(), (e) => isNexusError(e, "MODULE_DEPENDENCY_MISSING"));
    assert.equal(core.state, "failed");
  });

  it("fails to start on a dependency cycle", async () => {
    const { core } = setup();
    core.register({ id: "a", dependencies: ["b"] });
    core.register({ id: "b", dependencies: ["a"] });
    await assert.rejects(core.start(), (e) => isNexusError(e, "MODULE_DEPENDENCY_CYCLE"));
    assert.equal(core.state, "failed");
  });

  it("fails to start with invalid configuration", async () => {
    const config = new ConfigManager({ dataDir: { type: "string", required: true } });
    const { core } = setup({ config });
    await assert.rejects(core.start(), (e) => isNexusError(e, "CONFIG_INVALID"));
    assert.equal(core.state, "failed");
    config.set("dataDir", "/data");
    await core.start();
    assert.equal(core.state, "running");
    await core.stop();
  });

  it("rolls back initialized modules when one fails", async () => {
    const log: string[] = [];
    const { core } = setup();
    const failures: string[] = [];
    core.events.on("module:failed", ({ id, phase }) => {
      failures.push(`${id}:${phase}`);
    });
    core.register(tracked("storage", log));
    core.register(tracked("ai", log, { dependencies: ["storage"] }));
    core.register(tracked("workflow", log, {
      dependencies: ["ai"],
      initialize: () => {
        throw new Error("boom");
      },
    }));
    await assert.rejects(core.start(), (e: unknown) => {
      assert.ok(isNexusError(e, "MODULE_INIT_FAILED"));
      assert.equal(e.details["id"], "workflow");
      assert.ok(e.cause instanceof Error);
      return true;
    });
    assert.equal(core.state, "failed");
    assert.deepEqual(log, ["init:storage", "init:ai", "stop:ai", "stop:storage"]);
    assert.deepEqual(failures, ["workflow:initialize"]);
    const states = Object.fromEntries(core.listModules().map((m) => [m.id, m.state]));
    assert.deepEqual(states, { storage: "stopped", ai: "stopped", workflow: "failed" });
  });

  it("can retry start after a failure is fixed", async () => {
    const { core } = setup();
    let attempts = 0;
    core.register({
      id: "flaky",
      initialize: () => {
        attempts += 1;
        if (attempts === 1) throw new Error("first attempt");
      },
    });
    await assert.rejects(core.start());
    await core.start();
    assert.equal(core.state, "running");
    await core.stop();
  });

  it("times out hanging hooks", async () => {
    const { core } = setup({ hookTimeoutMs: 20 });
    core.register({ id: "hang", initialize: () => new Promise(() => {}) });
    await assert.rejects(core.start(), (e: unknown) => {
      assert.ok(isNexusError(e, "MODULE_INIT_FAILED"));
      assert.ok(isNexusError(e.cause, "MODULE_TIMEOUT"));
      return true;
    });
    assert.equal(core.state, "failed");
  });

  it("stops every module even when some fail to shut down", async () => {
    const log: string[] = [];
    const { core } = setup();
    core.register(tracked("storage", log));
    core.register(tracked("ai", log, {
      dependencies: ["storage"],
      shutdown: () => {
        throw new Error("cannot close");
      },
    }));
    core.register(tracked("workflow", log, { dependencies: ["ai"] }));
    await core.start();
    log.length = 0;
    await assert.rejects(core.stop(), (e: unknown) => {
      assert.ok(isNexusError(e, "MODULE_STOP_FAILED"));
      assert.deepEqual(e.details["modules"], ["ai"]);
      return true;
    });
    assert.deepEqual(log, ["stop:workflow", "stop:storage"]);
    assert.equal(core.state, "failed");
    await core.start();
    assert.equal(core.state, "running");
  });

  it("rejects invalid lifecycle calls", async () => {
    const { core } = setup();
    await assert.rejects(core.stop(), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    await core.start();
    await assert.rejects(core.start(), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    await core.stop();
    await assert.rejects(core.stop(), (e) => isNexusError(e, "CORE_INVALID_STATE"));
  });

  it("rejects concurrent start calls", async () => {
    const { core } = setup();
    core.register({ id: "slow", initialize: () => new Promise((r) => setTimeout(r, 10)) });
    const first = core.start();
    await assert.rejects(core.start(), (e) => isNexusError(e, "CORE_INVALID_STATE"));
    await first;
    await core.stop();
  });

  it("rejects an invalid hook timeout", () => {
    assert.throws(() => new NexusCore({ hookTimeoutMs: 0 }), (e) => isNexusError(e, "CONFIG_INVALID"));
  });

  it("never logs secrets from failing modules", async () => {
    const { core, memory } = setup();
    core.register({
      id: "connector",
      initialize: () => {
        throw new Error("auth failed for https://user:hunter2@api.local with password=hunter2");
      },
    });
    await assert.rejects(core.start());
    const serialized = JSON.stringify(memory.entries);
    assert.ok(!serialized.includes("hunter2"), serialized);
    assert.ok(serialized.includes(REDACTED));
  });

  it("NexusError serializes to JSON with code and details", () => {
    const error = new NexusError("MODULE_NOT_FOUND", "missing", { details: { id: "x" }, cause: new Error("inner") });
    assert.deepEqual(error.toJSON(), {
      name: "NexusError",
      code: "MODULE_NOT_FOUND",
      message: "missing",
      details: { id: "x" },
      cause: { name: "Error", message: "inner" },
    });
    assert.ok(Object.isFrozen(error.details));
  });
});
