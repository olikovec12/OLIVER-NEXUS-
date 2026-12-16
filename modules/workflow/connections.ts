import { NexusError } from "../../core/engine/index.ts";
import { BlockRegistryImpl, createBlockRegistry, validateVisualBlock } from "./blocks.ts";
import type { BlockDefinition, VisualBlock } from "./blocks.ts";

export interface ConnectionEndpoint {
  readonly blockId: string;
  readonly port: string;
}

export interface BlockConnection {
  readonly id: string;
  readonly from: ConnectionEndpoint;
  readonly to: ConnectionEndpoint;
}

export interface ConnectionManagerOptions {
  /** Registry used to validate block types. Defaults to the built-in blocks. */
  readonly registry?: BlockRegistryImpl;
}

function connectionKey(from: ConnectionEndpoint, to: ConnectionEndpoint): string {
  return `${from.blockId}.${from.port}->${to.blockId}.${to.port}`;
}

function validateEndpoint(endpoint: unknown, field: "from" | "to"): ConnectionEndpoint {
  if (typeof endpoint !== "object" || endpoint === null || Array.isArray(endpoint)) {
    throw new NexusError("WF_CONNECTION_INVALID", `${field} endpoint must be an object`, { details: { field } });
  }
  const value = endpoint as Record<string, unknown>;
  if (typeof value.blockId !== "string" || value.blockId.length === 0) {
    throw new NexusError("WF_CONNECTION_INVALID", `${field}.blockId must be a non-empty string`, { details: { field } });
  }
  if (typeof value.port !== "string" || value.port.length === 0) {
    throw new NexusError("WF_CONNECTION_INVALID", `${field}.port must be a non-empty string`, { details: { field } });
  }
  return Object.freeze({ blockId: value.blockId, port: value.port });
}

/** Keeps visual blocks of one workflow and the connections between their ports. */
export class ConnectionManager {
  readonly #registry: BlockRegistryImpl;
  readonly #blocks = new Map<string, VisualBlock>();
  readonly #connections = new Map<string, BlockConnection>();
  #nextId = 1;

  constructor(options: ConnectionManagerOptions = {}) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw new NexusError("WF_INVALID_OPTION", "ConnectionManager options must be an object");
    }
    if (options.registry !== undefined && !(options.registry instanceof BlockRegistryImpl)) {
      throw new NexusError("WF_INVALID_OPTION", "registry must be a BlockRegistry", { details: { field: "registry" } });
    }
    this.#registry = options.registry === undefined ? createBlockRegistry() : options.registry;
  }

  addBlock(block: VisualBlock): VisualBlock {
    const valid = validateVisualBlock(block, this.#registry);
    if (this.#blocks.has(valid.id)) {
      throw new NexusError("WF_DUPLICATE", `Block already exists: ${valid.id}`, { details: { blockId: valid.id } });
    }
    this.#blocks.set(valid.id, valid);
    return valid;
  }

  removeBlock(blockId: string): void {
    if (!this.#blocks.has(blockId)) {
      throw new NexusError("WF_NOT_FOUND", `Block not found: ${String(blockId)}`, { details: { blockId } });
    }
    this.#blocks.delete(blockId);
    for (const [id, connection] of this.#connections) {
      if (connection.from.blockId === blockId || connection.to.blockId === blockId) {
        this.#connections.delete(id);
      }
    }
  }

  hasBlock(blockId: string): boolean {
    return typeof blockId === "string" && this.#blocks.has(blockId);
  }

  getBlock(blockId: string): VisualBlock {
    const block = typeof blockId === "string" ? this.#blocks.get(blockId) : undefined;
    if (block === undefined) {
      throw new NexusError("WF_NOT_FOUND", `Block not found: ${String(blockId)}`, { details: { blockId } });
    }
    return block;
  }

  listBlocks(): VisualBlock[] {
    return [...this.#blocks.values()];
  }

  connect(from: ConnectionEndpoint, to: ConnectionEndpoint): BlockConnection {
    const source = validateEndpoint(from, "from");
    const target = validateEndpoint(to, "to");
    const sourceBlock = this.#requireBlock(source.blockId, "from");
    const targetBlock = this.#requireBlock(target.blockId, "to");
    const sourceDef = this.#definition(sourceBlock);
    const targetDef = this.#definition(targetBlock);
    const output = sourceDef.outputs.find((port) => port.id === source.port);
    if (output === undefined) {
      throw new NexusError("WF_CONNECTION_INVALID", `Block ${source.blockId} has no output port ${source.port}`, {
        details: { blockId: source.blockId, port: source.port },
      });
    }
    const input = targetDef.inputs.find((port) => port.id === target.port);
    if (input === undefined) {
      throw new NexusError("WF_CONNECTION_INVALID", `Block ${target.blockId} has no input port ${target.port}`, {
        details: { blockId: target.blockId, port: target.port },
      });
    }
    if (output.type !== input.type) {
      throw new NexusError("WF_CONNECTION_TYPE_MISMATCH", `Port types do not match: ${output.type} -> ${input.type}`, {
        details: { from: output.type, to: input.type },
      });
    }
    if (source.blockId === target.blockId) {
      throw new NexusError("WF_CYCLE_DETECTED", `Block ${source.blockId} cannot connect to itself`, {
        details: { blockId: source.blockId },
      });
    }
    const key = connectionKey(source, target);
    for (const existing of this.#connections.values()) {
      if (connectionKey(existing.from, existing.to) === key) {
        throw new NexusError("WF_DUPLICATE", `Connection already exists: ${key}`, { details: { key } });
      }
    }
    this.#assertNoCycle(source.blockId, target.blockId);
    const id = `conn-${this.#nextId}`;
    this.#nextId += 1;
    const connection: BlockConnection = Object.freeze({ id, from: source, to: target });
    this.#connections.set(id, connection);
    return connection;
  }

  disconnect(connectionId: string): void {
    if (typeof connectionId !== "string" || !this.#connections.has(connectionId)) {
      throw new NexusError("WF_NOT_FOUND", `Connection not found: ${String(connectionId)}`, { details: { connectionId } });
    }
    this.#connections.delete(connectionId);
  }

  get(connectionId: string): BlockConnection {
    const connection = typeof connectionId === "string" ? this.#connections.get(connectionId) : undefined;
    if (connection === undefined) {
      throw new NexusError("WF_NOT_FOUND", `Connection not found: ${String(connectionId)}`, { details: { connectionId } });
    }
    return connection;
  }

  list(): BlockConnection[] {
    return [...this.#connections.values()];
  }

  connectionsFrom(blockId: string, port?: string): BlockConnection[] {
    this.#requireBlock(blockId, "blockId");
    if (port !== undefined && typeof port !== "string") {
      throw new NexusError("WF_CONNECTION_INVALID", "port must be a string", { details: { field: "port" } });
    }
    return this.list().filter(
      (connection) =>
        connection.from.blockId === blockId && (port === undefined || connection.from.port === port),
    );
  }

  connectionsTo(blockId: string, port?: string): BlockConnection[] {
    this.#requireBlock(blockId, "blockId");
    if (port !== undefined && typeof port !== "string") {
      throw new NexusError("WF_CONNECTION_INVALID", "port must be a string", { details: { field: "port" } });
    }
    return this.list().filter(
      (connection) => connection.to.blockId === blockId && (port === undefined || connection.to.port === port),
    );
  }

  #requireBlock(blockId: string, field: "from" | "to" | "blockId"): VisualBlock {
    const block = this.#blocks.get(blockId);
    if (block === undefined) {
      throw new NexusError("WF_BLOCK_UNKNOWN", `Unknown block: ${blockId}`, { details: { field, blockId } });
    }
    return block;
  }

  #definition(block: VisualBlock): BlockDefinition {
    return this.#registry.get(block.type);
  }

  /** Checks whether adding `fromId -> toId` closes a cycle in the existing graph. */
  #assertNoCycle(fromId: string, toId: string): void {
    const adjacency = new Map<string, string[]>();
    const addEdge = (source: string, target: string): void => {
      const list = adjacency.get(source) ?? [];
      list.push(target);
      adjacency.set(source, list);
    };
    for (const connection of this.#connections.values()) {
      addEdge(connection.from.blockId, connection.to.blockId);
    }
    addEdge(fromId, toId);
    const stack = [toId];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const current = stack.pop() as string;
      if (current === fromId) {
        throw new NexusError("WF_CYCLE_DETECTED", `Connection ${fromId} -> ${toId} would create a cycle`, {
          details: { from: fromId, to: toId },
        });
      }
      if (seen.has(current)) continue;
      seen.add(current);
      for (const next of adjacency.get(current) ?? []) {
        stack.push(next);
      }
    }
  }
}

export function createConnectionManager(options: ConnectionManagerOptions = {}): ConnectionManager {
  return new ConnectionManager(options);
}
