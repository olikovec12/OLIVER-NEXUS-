import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, ModuleRegistry, NexusError, type NexusModule } from "../core/engine/index.ts";

const mod = (id: string, dependencies: string[] = []): NexusModule => ({ id, dependencies });

describe("module registry: registration", () => {
  it("registers and lists modules", () => {
    const registry = new ModuleRegistry();
    registry.register({ id: "storage", version: "1.0.0" });
    registry.register(mod("connectors.blender", ["storage"]));
    assert.equal(registry.size, 2);
    assert.ok(registry.has("storage"));
    assert.equal(registry.get("storage")?.version, "1.0.0");
    assert.deepEqual(registry.list(), [
      { id: "storage", version: "1.0.0", dependencies: [], state: "registered" },
      { id: "connectors.blender", version: undefined, dependencies: ["storage"], state: "registered" },
    ]);
  });

  it("rejects duplicate ids", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("storage"));
    assert.throws(() => registry.register(mod("storage")), (e) => isNexusError(e, "MODULE_DUPLICATE"));
    assert.equal(registry.size, 1);
  });

  it("rejects invalid modules", () => {
    const registry = new ModuleRegistry();
    for (const bad of [null, "storage", {}, { id: "" }, { id: "Storage" }, { id: "has space" }, { id: "1abc" }, { id: "a".repeat(129) }]) {
      assert.throws(() => registry.register(bad as never), (e) => isNexusError(e, "MODULE_INVALID"), JSON.stringify(bad));
    }
    assert.throws(() => registry.register({ id: "x", initialize: "no" } as never), (e) => isNexusError(e, "MODULE_INVALID"));
    assert.throws(() => registry.register({ id: "x", dependencies: "y" } as never), (e) => isNexusError(e, "MODULE_INVALID"));
    assert.throws(() => registry.register(mod("x", ["Bad Id"])), (e) => isNexusError(e, "MODULE_INVALID"));
    assert.equal(registry.size, 0);
  });

  it("rejects duplicated dependencies and self-dependencies", () => {
    const registry = new ModuleRegistry();
    assert.throws(() => registry.register(mod("a", ["b", "b"])), (e) => isNexusError(e, "MODULE_INVALID"));
    assert.throws(() => registry.register(mod("a", ["a"])), (e) => isNexusError(e, "MODULE_DEPENDENCY_CYCLE"));
  });

  it("copies the dependency list so later mutation has no effect", () => {
    const registry = new ModuleRegistry();
    const deps = ["storage"];
    registry.register({ id: "workflow", dependencies: deps });
    deps.push("ai");
    assert.deepEqual(registry.list()[0]?.dependencies, ["storage"]);
  });
});

describe("module registry: unregistration", () => {
  it("unregisters modules", () => {
    const registry = new ModuleRegistry();
    const storage = mod("storage");
    registry.register(storage);
    assert.equal(registry.unregister("storage"), storage);
    assert.equal(registry.has("storage"), false);
  });

  it("fails for unknown modules", () => {
    assert.throws(() => new ModuleRegistry().unregister("ghost"), (e) => isNexusError(e, "MODULE_NOT_FOUND"));
  });

  it("refuses to remove a module other modules depend on", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("storage"));
    registry.register(mod("workflow", ["storage"]));
    assert.throws(
      () => registry.unregister("storage"),
      (e) => isNexusError(e, "MODULE_HAS_DEPENDENTS") && (e as NexusError).details["dependents"] !== undefined,
    );
    registry.unregister("workflow");
    assert.doesNotThrow(() => registry.unregister("storage"));
  });

  it("reports dependents", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("storage"));
    registry.register(mod("ai", ["storage"]));
    registry.register(mod("workflow", ["storage", "ai"]));
    assert.deepEqual(registry.dependentsOf("storage"), ["ai", "workflow"]);
    assert.deepEqual(registry.dependentsOf("workflow"), []);
  });
});

describe("module registry: dependency resolution", () => {
  it("orders dependencies before dependents regardless of registration order", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("workflow", ["ai", "storage"]));
    registry.register(mod("ai", ["storage"]));
    registry.register(mod("storage"));
    registry.register(mod("connectors"));
    const order = registry.resolveOrder();
    assert.deepEqual(order, ["storage", "ai", "workflow", "connectors"]);
  });

  it("is deterministic", () => {
    const build = () => {
      const registry = new ModuleRegistry();
      registry.register(mod("c", ["a"]));
      registry.register(mod("b", ["a"]));
      registry.register(mod("a"));
      return registry.resolveOrder();
    };
    assert.deepEqual(build(), build());
  });

  it("detects missing dependencies", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("workflow", ["storage", "ai"]));
    registry.register(mod("ai"));
    assert.throws(
      () => registry.resolveOrder(),
      (e) => isNexusError(e, "MODULE_DEPENDENCY_MISSING") && JSON.stringify((e as NexusError).details["missing"]) === '["storage"]',
    );
  });

  it("detects cycles and reports the path", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("a", ["b"]));
    registry.register(mod("b", ["c"]));
    registry.register(mod("c", ["a"]));
    assert.throws(() => registry.resolveOrder(), (e: unknown) => {
      assert.ok(isNexusError(e, "MODULE_DEPENDENCY_CYCLE"));
      assert.deepEqual(e.details["cycle"], ["a", "b", "c", "a"]);
      return true;
    });
  });

  it("tracks module state", () => {
    const registry = new ModuleRegistry();
    registry.register(mod("storage"));
    registry.setState("storage", "ready");
    assert.equal(registry.getState("storage"), "ready");
    assert.throws(() => registry.getState("ghost"), (e) => isNexusError(e, "MODULE_NOT_FOUND"));
  });
});
