import { NexusError } from "../../core/engine/index.ts";

export type BlockType = "start" | "task" | "condition" | "end";
export type BlockPortType = "control" | "data";

export interface BlockPort {
  readonly id: string;
  readonly type: BlockPortType;
  readonly label: string;
}

/** Static description of one block type: its ports and human label. */
export interface BlockDefinition {
  readonly type: string;
  readonly label: string;
  readonly description: string;
  readonly inputs: readonly BlockPort[];
  readonly outputs: readonly BlockPort[];
}

/** A block placed on the workflow canvas. */
export interface VisualBlock {
  readonly id: string;
  readonly type: BlockType;
  readonly label: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly position: Readonly<{ x: number; y: number }>;
}

export interface BlockRegistryOptions {
  /** Definitions to preload. Defaults to the built-in blocks. */
  readonly blocks?: readonly BlockDefinition[];
}

export const BUILTIN_BLOCKS: readonly BlockDefinition[] = Object.freeze([
  Object.freeze({
    type: "start",
    label: "Start",
    description: "Entry point of the workflow.",
    inputs: Object.freeze([]),
    outputs: Object.freeze([Object.freeze({ id: "next", type: "control" as const, label: "Next" })]),
  }),
  Object.freeze({
    type: "task",
    label: "Task",
    description: "Runs one task or connector operation.",
    inputs: Object.freeze([Object.freeze({ id: "in", type: "control" as const, label: "In" })]),
    outputs: Object.freeze([
      Object.freeze({ id: "next", type: "control" as const, label: "Next" }),
      Object.freeze({ id: "result", type: "data" as const, label: "Result" }),
    ]),
  }),
  Object.freeze({
    type: "condition",
    label: "Condition",
    description: "Branches the flow on a true or false result.",
    inputs: Object.freeze([Object.freeze({ id: "in", type: "control" as const, label: "In" })]),
    outputs: Object.freeze([
      Object.freeze({ id: "true", type: "control" as const, label: "True" }),
      Object.freeze({ id: "false", type: "control" as const, label: "False" }),
    ]),
  }),
  Object.freeze({
    type: "end",
    label: "End",
    description: "Ends the workflow.",
    inputs: Object.freeze([Object.freeze({ id: "in", type: "control" as const, label: "In" })]),
    outputs: Object.freeze([]),
  }),
]);

const PORT_ID_PATTERN = /^[a-z][a-z0-9_-]*$/;
const BLOCK_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

function validatePorts(ports: unknown, field: "inputs" | "outputs", type: string): BlockPort[] {
  if (!Array.isArray(ports)) {
    throw new NexusError("WF_BLOCK_INVALID", `Block ${type} ${field} must be an array`, { details: { type, field } });
  }
  const seen = new Set<string>();
  return ports.map((item: unknown, index: number) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new NexusError("WF_BLOCK_INVALID", `Block ${type} ${field}[${index}] must be an object`, { details: { type, field, index } });
    }
    const port = item as Record<string, unknown>;
    if (typeof port.id !== "string" || !PORT_ID_PATTERN.test(port.id)) {
      throw new NexusError("WF_BLOCK_INVALID", `Block ${type} port id is invalid`, { details: { type, field, index } });
    }
    if (port.type !== "control" && port.type !== "data") {
      throw new NexusError("WF_BLOCK_INVALID", `Block ${type} port type must be control or data`, { details: { type, field, index } });
    }
    if (typeof port.label !== "string" || port.label.trim().length === 0) {
      throw new NexusError("WF_BLOCK_INVALID", `Block ${type} port label must be a non-empty string`, { details: { type, field, index } });
    }
    const key = `${field}:${port.id}`;
    if (seen.has(key)) {
      throw new NexusError("WF_BLOCK_INVALID", `Block ${type} has duplicate port ${port.id}`, { details: { type, field, port: port.id } });
    }
    seen.add(key);
    return { id: port.id, type: port.type, label: port.label.trim() };
  });
}

function validateDefinition(definition: unknown): BlockDefinition {
  if (typeof definition !== "object" || definition === null || Array.isArray(definition)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block definition must be an object");
  }
  const value = definition as Record<string, unknown>;
  if (typeof value.type !== "string" || !PORT_ID_PATTERN.test(value.type)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block type must match /^[a-z][a-z0-9_-]*$/", { details: { field: "type" } });
  }
  if (typeof value.label !== "string" || value.label.trim().length === 0) {
    throw new NexusError("WF_BLOCK_INVALID", `Block ${value.type} label must be a non-empty string`, { details: { type: value.type } });
  }
  if (typeof value.description !== "string") {
    throw new NexusError("WF_BLOCK_INVALID", `Block ${value.type} description must be a string`, { details: { type: value.type } });
  }
  const inputs = validatePorts(value.inputs, "inputs", value.type);
  const outputs = validatePorts(value.outputs, "outputs", value.type);
  const outputIds = new Set(outputs.map((port) => port.id));
  for (const port of inputs) {
    if (outputIds.has(port.id)) {
      throw new NexusError("WF_BLOCK_INVALID", `Block ${value.type} port ${port.id} cannot be both input and output`, {
        details: { type: value.type, port: port.id },
      });
    }
  }
  return Object.freeze({
    type: value.type,
    label: value.label.trim(),
    description: value.description,
    inputs: Object.freeze(inputs),
    outputs: Object.freeze(outputs),
  });
}

/** Stores block definitions by type. Built-in blocks are loaded by default. */
export class BlockRegistryImpl {
  readonly #definitions = new Map<string, BlockDefinition>();

  constructor(options: BlockRegistryOptions = {}) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("WF_INVALID_OPTION", "Registry options must be an object");
    }
    const blocks = options.blocks === undefined ? BUILTIN_BLOCKS : options.blocks;
    if (!Array.isArray(blocks)) {
      throw new NexusError("WF_INVALID_OPTION", "blocks must be an array", { details: { field: "blocks" } });
    }
    for (const definition of blocks) {
      this.register(definition);
    }
  }

  register(definition: BlockDefinition): BlockDefinition {
    const valid = validateDefinition(definition);
    if (this.#definitions.has(valid.type)) {
      throw new NexusError("WF_DUPLICATE", `Block type already registered: ${valid.type}`, { details: { type: valid.type } });
    }
    this.#definitions.set(valid.type, valid);
    return valid;
  }

  has(type: string): boolean {
    return typeof type === "string" && this.#definitions.has(type);
  }

  get(type: string): BlockDefinition {
    const definition = typeof type === "string" ? this.#definitions.get(type) : undefined;
    if (definition === undefined) {
      throw new NexusError("WF_BLOCK_UNKNOWN", `Unknown block type: ${String(type)}`, { details: { type } });
    }
    return definition;
  }

  list(): BlockDefinition[] {
    return [...this.#definitions.values()];
  }
}

export function createBlockRegistry(options: BlockRegistryOptions = {}): BlockRegistryImpl {
  return new BlockRegistryImpl(options);
}

/**
 * Checks a visual block against the registry. Returns the normalized block or
 * throws `WF_BLOCK_INVALID` or `WF_BLOCK_UNKNOWN`.
 */
export function validateVisualBlock(block: VisualBlock, registry: BlockRegistryImpl = createBlockRegistry()): VisualBlock {
  if (typeof block !== "object" || block === null || Array.isArray(block)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block must be an object");
  }
  const value = block as unknown as Record<string, unknown>;
  if (typeof value.id !== "string" || !BLOCK_ID_PATTERN.test(value.id)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block id must match /^[A-Za-z][A-Za-z0-9_-]*$/", { details: { field: "id" } });
  }
  if (typeof value.type !== "string") {
    throw new NexusError("WF_BLOCK_INVALID", "Block type must be a string", { details: { id: value.id, field: "type" } });
  }
  if (!registry.has(value.type)) {
    throw new NexusError("WF_BLOCK_UNKNOWN", `Unknown block type: ${value.type}`, { details: { id: value.id, type: value.type } });
  }
  if (typeof value.label !== "string" || value.label.trim().length === 0) {
    throw new NexusError("WF_BLOCK_INVALID", "Block label must be a non-empty string", { details: { id: value.id, field: "label" } });
  }
  const config = value.config;
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block config must be an object", { details: { id: value.id, field: "config" } });
  }
  const position = value.position;
  if (typeof position !== "object" || position === null || Array.isArray(position)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block position must be an object", { details: { id: value.id, field: "position" } });
  }
  const pos = position as Record<string, unknown>;
  if (typeof pos.x !== "number" || !Number.isFinite(pos.x) || typeof pos.y !== "number" || !Number.isFinite(pos.y)) {
    throw new NexusError("WF_BLOCK_INVALID", "Block position x and y must be finite numbers", { details: { id: value.id, field: "position" } });
  }
  return Object.freeze({
    id: value.id,
    type: value.type as BlockType,
    label: value.label.trim(),
    config: Object.freeze({ ...(config as Record<string, unknown>) }),
    position: Object.freeze({ x: pos.x, y: pos.y }),
  });
}
