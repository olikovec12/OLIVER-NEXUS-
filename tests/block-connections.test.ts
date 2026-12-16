import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  ConnectionManager,
  createBlockRegistry,
  createConnectionManager,
  type BlockDefinition,
  type VisualBlock,
} from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function block(id: string, type: string, label = id): VisualBlock {
  return { id, type: type as VisualBlock["type"], label, config: {}, position: { x: 0, y: 0 } };
}

function managerWith(...blocks: VisualBlock[]): ConnectionManager {
  const manager = createConnectionManager();
  for (const item of blocks) manager.addBlock(item);
  return manager;
}

const sink: BlockDefinition = {
  type: "sink",
  label: "Sink",
  description: "Takes a data value.",
  inputs: [{ id: "value", type: "data", label: "Value" }],
  outputs: [],
};

describe("workflow: block connections", () => {
  it("adds, lists, removes blocks and drops their connections", () => {
    const manager = managerWith(block("start", "start"), block("task-1", "task"), block("end", "end"));
    assert.ok(manager instanceof ConnectionManager);
    assert.equal(manager.hasBlock("task-1"), true);
    assert.equal(manager.hasBlock("missing"), false);
    assert.equal(manager.getBlock("task-1").label, "task-1");
    assert.deepEqual(manager.listBlocks().map((item) => item.id), ["start", "task-1", "end"]);
    assert.throws(() => manager.addBlock(block("task-1", "task")), code("WF_DUPLICATE"));
    assert.throws(() => manager.addBlock(block("bad", "missing-type")), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => manager.addBlock(null as never), code("WF_BLOCK_INVALID"));
    const a = manager.connect({ blockId: "start", port: "next" }, { blockId: "task-1", port: "in" });
    manager.connect({ blockId: "task-1", port: "next" }, { blockId: "end", port: "in" });
    assert.equal(manager.list().length, 2);
    manager.removeBlock("task-1");
    assert.equal(manager.hasBlock("task-1"), false);
    assert.deepEqual(manager.list(), []);
    assert.throws(() => manager.get(a.id), code("WF_NOT_FOUND"));
    assert.throws(() => manager.removeBlock("task-1"), code("WF_NOT_FOUND"));
    assert.throws(() => manager.getBlock("task-1"), code("WF_NOT_FOUND"));
    manager.removeBlock("start");
    assert.deepEqual(manager.listBlocks().map((item) => item.id), ["end"]);
  });

  it("connects matching ports, supports fan-out and disconnect", () => {
    const manager = managerWith(
      block("start", "start"),
      block("a", "task"),
      block("b", "task"),
      block("end", "end"),
    );
    const first = manager.connect({ blockId: "start", port: "next" }, { blockId: "a", port: "in" });
    const second = manager.connect({ blockId: "start", port: "next" }, { blockId: "b", port: "in" });
    assert.equal(first.id, "conn-1");
    assert.equal(second.id, "conn-2");
    assert.deepEqual(first.from, { blockId: "start", port: "next" });
    assert.deepEqual(first.to, { blockId: "a", port: "in" });
    assert.equal(Object.isFrozen(first), true);
    assert.equal(manager.get("conn-1"), first);
    manager.connect({ blockId: "a", port: "next" }, { blockId: "end", port: "in" });
    manager.connect({ blockId: "b", port: "next" }, { blockId: "end", port: "in" });
    assert.deepEqual(manager.connectionsFrom("start").map((item) => item.id), ["conn-1", "conn-2"]);
    assert.deepEqual(manager.connectionsFrom("start", "next").length, 2);
    assert.deepEqual(manager.connectionsFrom("start", "other"), []);
    assert.deepEqual(manager.connectionsTo("end").map((item) => item.id), ["conn-3", "conn-4"]);
    assert.deepEqual(manager.connectionsTo("end", "in").length, 2);
    assert.deepEqual(manager.connectionsTo("end", "other"), []);
    assert.throws(() => manager.connectionsFrom("missing"), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => manager.connectionsTo("missing"), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => manager.connectionsFrom("start", 1 as never), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connectionsTo("end", 1 as never), code("WF_CONNECTION_INVALID"));
    manager.disconnect("conn-1");
    assert.equal(manager.list().length, 3);
    assert.throws(() => manager.disconnect("conn-1"), code("WF_NOT_FOUND"));
    assert.throws(() => manager.get("conn-1"), code("WF_NOT_FOUND"));
    const next = manager.connect({ blockId: "start", port: "next" }, { blockId: "a", port: "in" });
    assert.equal(next.id, "conn-5");
  });

  it("rejects bad endpoints, missing ports, type mismatch and duplicates", () => {
    const registry = createBlockRegistry();
    registry.register(sink);
    const manager = createConnectionManager({ registry });
    manager.addBlock(block("start", "start"));
    manager.addBlock(block("task-1", "task"));
    manager.addBlock(block("sink", "sink"));
    assert.throws(() => manager.connect(null as never, { blockId: "task-1", port: "in" }), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connect({ blockId: "start", port: "next" }, [] as never), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connect({ blockId: "", port: "next" }, { blockId: "task-1", port: "in" }), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connect({ blockId: "start", port: 1 as never }, { blockId: "task-1", port: "in" }), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connect({ blockId: "missing", port: "next" }, { blockId: "task-1", port: "in" }), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => manager.connect({ blockId: "start", port: "next" }, { blockId: "missing", port: "in" }), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => manager.connect({ blockId: "start", port: "in" }, { blockId: "task-1", port: "in" }), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connect({ blockId: "start", port: "next" }, { blockId: "task-1", port: "next" }), code("WF_CONNECTION_INVALID"));
    assert.throws(() => manager.connect({ blockId: "task-1", port: "result" }, { blockId: "task-1", port: "in" }), code("WF_CONNECTION_TYPE_MISMATCH"));
    assert.deepEqual(manager.connect({ blockId: "task-1", port: "result" }, { blockId: "sink", port: "value" }).to, {
      blockId: "sink",
      port: "value",
    });
    assert.throws(() => manager.connect({ blockId: "start", port: "next" }, { blockId: "sink", port: "value" }), code("WF_CONNECTION_TYPE_MISMATCH"));
    const manager2 = createConnectionManager({ registry });
    manager2.addBlock(block("start", "start"));
    manager2.addBlock(block("task-1", "task"));
    manager2.connect({ blockId: "start", port: "next" }, { blockId: "task-1", port: "in" });
    assert.throws(() => manager2.connect({ blockId: "start", port: "next" }, { blockId: "task-1", port: "in" }), code("WF_DUPLICATE"));
  });

  it("rejects self-connections and cycles", () => {
    const manager = managerWith(
      block("a", "task"),
      block("b", "task"),
      block("c", "task"),
      block("d", "task"),
    );
    assert.throws(() => manager.connect({ blockId: "a", port: "next" }, { blockId: "a", port: "in" }), code("WF_CYCLE_DETECTED"));
    manager.connect({ blockId: "a", port: "next" }, { blockId: "b", port: "in" });
    assert.throws(() => manager.connect({ blockId: "b", port: "next" }, { blockId: "b", port: "in" }), code("WF_CYCLE_DETECTED"));
    assert.throws(() => manager.connect({ blockId: "b", port: "next" }, { blockId: "a", port: "in" }), code("WF_CYCLE_DETECTED"));
    manager.connect({ blockId: "b", port: "next" }, { blockId: "c", port: "in" });
    assert.throws(() => manager.connect({ blockId: "c", port: "next" }, { blockId: "a", port: "in" }), code("WF_CYCLE_DETECTED"));
    assert.equal(manager.connect({ blockId: "c", port: "next" }, { blockId: "d", port: "in" }).id, "conn-3");
    const diamond = createConnectionManager();
    for (const id of ["s", "x", "y", "e"]) diamond.addBlock(block(id, id === "s" ? "start" : id === "e" ? "end" : "task"));
    diamond.connect({ blockId: "s", port: "next" }, { blockId: "x", port: "in" });
    diamond.connect({ blockId: "s", port: "next" }, { blockId: "y", port: "in" });
    diamond.connect({ blockId: "x", port: "next" }, { blockId: "e", port: "in" });
    diamond.connect({ blockId: "y", port: "next" }, { blockId: "e", port: "in" });
    assert.equal(diamond.list().length, 4);
  });

  it("validates manager options", () => {
    const empty = createConnectionManager({ registry: createBlockRegistry({ blocks: [] }) });
    assert.throws(() => empty.addBlock(block("start", "start")), code("WF_BLOCK_UNKNOWN"));
    const manager = createConnectionManager();
    assert.equal(manager.listBlocks().length, 0);
    assert.throws(() => createConnectionManager(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createConnectionManager([] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createConnectionManager({ registry: {} as never }), code("WF_INVALID_OPTION"));
  });
});
