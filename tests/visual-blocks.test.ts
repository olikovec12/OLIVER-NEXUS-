import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  BUILTIN_BLOCKS,
  BlockRegistryImpl,
  createBlockRegistry,
  validateVisualBlock,
  type BlockDefinition,
  type VisualBlock,
} from "../modules/workflow/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function customBlock(overrides: Partial<BlockDefinition> = {}): BlockDefinition {
  return {
    type: "delay",
    label: "Delay",
    description: "Wait before the next step.",
    inputs: [{ id: "in", type: "control", label: "In" }],
    outputs: [{ id: "next", type: "control", label: "Next" }],
    ...overrides,
  };
}

function validVisual(overrides: Partial<Record<string, unknown>> = {}): VisualBlock {
  return {
    id: "task-1",
    type: "task",
    label: "Back up",
    config: { connector: "cloud", operation: "uploadFile" },
    position: { x: 10, y: 20 },
    ...overrides,
  } as VisualBlock;
}

describe("workflow: visual blocks", () => {
  it("provides built-in block definitions with expected ports", () => {
    const registry = createBlockRegistry();
    assert.ok(registry instanceof BlockRegistryImpl);
    assert.deepEqual(registry.list().map((def) => def.type), ["start", "task", "condition", "end"]);
    assert.deepEqual(BUILTIN_BLOCKS.map((def) => def.type), ["start", "task", "condition", "end"]);
    assert.deepEqual(registry.get("start").inputs, []);
    assert.deepEqual(registry.get("start").outputs.map((port) => port.id), ["next"]);
    assert.deepEqual(registry.get("task").inputs.map((port) => port.id), ["in"]);
    assert.deepEqual(registry.get("task").outputs.map((port) => `${port.id}:${port.type}`), ["next:control", "result:data"]);
    assert.deepEqual(registry.get("condition").outputs.map((port) => port.id), ["true", "false"]);
    assert.deepEqual(registry.get("end").outputs, []);
    assert.equal(registry.has("task"), true);
    assert.equal(registry.has("missing"), false);
    assert.throws(() => registry.get("missing"), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => registry.get("toString"), code("WF_BLOCK_UNKNOWN"));
  });

  it("registers custom definitions and rejects bad ones", () => {
    const registry = createBlockRegistry({ blocks: [] });
    assert.deepEqual(registry.list(), []);
    const added = registry.register(customBlock());
    assert.equal(added.type, "delay");
    assert.equal(registry.has("delay"), true);
    assert.throws(() => registry.register(customBlock()), code("WF_DUPLICATE"));
    const full = createBlockRegistry();
    assert.throws(() => full.register(BUILTIN_BLOCKS[0] as BlockDefinition), code("WF_DUPLICATE"));
    assert.throws(() => full.register(null as never), code("WF_BLOCK_INVALID"));
    assert.throws(() => full.register(customBlock({ type: "Bad Type" })), code("WF_BLOCK_INVALID"));
    assert.throws(() => full.register(customBlock({ label: " " })), code("WF_BLOCK_INVALID"));
    assert.throws(() => full.register(customBlock({ description: 1 as never })), code("WF_BLOCK_INVALID"));
    assert.throws(() => full.register(customBlock({ inputs: "no" as never })), code("WF_BLOCK_INVALID"));
    assert.throws(() => full.register(customBlock({ inputs: [null as never] })), code("WF_BLOCK_INVALID"));
    assert.throws(() => full.register(customBlock({ inputs: [{ id: "IN", type: "control", label: "In" }] })), code("WF_BLOCK_INVALID"));
    assert.throws(
      () => full.register(customBlock({ inputs: [{ id: "in", type: "flow" as never, label: "In" }] })),
      code("WF_BLOCK_INVALID"),
    );
    assert.throws(
      () => full.register(customBlock({ outputs: [{ id: "next", type: "control", label: "" }] })),
      code("WF_BLOCK_INVALID"),
    );
    assert.throws(
      () =>
        full.register(
          customBlock({
            inputs: [
              { id: "next", type: "control", label: "A" },
              { id: "next", type: "control", label: "B" },
            ],
          }),
        ),
      code("WF_BLOCK_INVALID"),
    );
    assert.throws(
      () => full.register(customBlock({ outputs: [{ id: "in", type: "control", label: "In" }] })),
      code("WF_BLOCK_INVALID"),
    );
    assert.throws(() => createBlockRegistry(null as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createBlockRegistry([] as never), code("WF_INVALID_OPTION"));
    assert.throws(() => createBlockRegistry({ blocks: "no" as never }), code("WF_INVALID_OPTION"));
  });

  it("validates visual blocks and returns a frozen copy", () => {
    const config = { connector: "cloud" };
    const input = validVisual({ config });
    const block = validateVisualBlock(input);
    assert.deepEqual(block, {
      id: "task-1",
      type: "task",
      label: "Back up",
      config: { connector: "cloud" },
      position: { x: 10, y: 20 },
    });
    assert.equal(Object.isFrozen(block), true);
    assert.equal(Object.isFrozen(block.config), true);
    assert.equal(Object.isFrozen(block.position), true);
    assert.notEqual(block.config, config);
    assert.equal(validateVisualBlock(validVisual({ label: "  Trim me  " })).label, "Trim me");
    assert.throws(() => validateVisualBlock(null as never), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ id: "bad id" })), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ type: "delay" })), code("WF_BLOCK_UNKNOWN"));
    assert.throws(() => validateVisualBlock(validVisual({ type: 1 })), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ label: "" })), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ config: [] })), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ position: null })), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ position: { x: Number.NaN, y: 0 } })), code("WF_BLOCK_INVALID"));
    assert.throws(() => validateVisualBlock(validVisual({ position: { x: 0, y: "1" } })), code("WF_BLOCK_INVALID"));
    assert.equal(validateVisualBlock(validVisual({ type: "delay" }), createBlockRegistry({ blocks: [customBlock()] })).type, "delay");
  });
});
