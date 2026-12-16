import { isNexusError, Logger, NexusError, type EventBus } from "../../core/engine/index.ts";
import type {
  Connector,
  ConnectorContext,
  ConnectorExecutionResult,
  ConnectorInfo,
  ConnectorManagerOptions,
  ConnectorManifest,
  ConnectorState,
  ExecuteOptions,
} from "./types.ts";

const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;
const OPERATION_PATTERN = /^[a-zA-Z][a-zA-Z0-9_.-]*$/;

interface Entry {
  readonly connector: Connector;
  state: ConnectorState;
  connectedAt?: string;
  lastError?: string;
}

function invalid(message: string, details?: Record<string, unknown>): NexusError {
  return new NexusError("CONN_INVALID", message, { details });
}

function validateManifest(manifest: unknown): ConnectorManifest {
  if (typeof manifest !== "object" || manifest === null) throw invalid("Connector manifest must be an object");
  const value = manifest as Record<string, unknown>;
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) {
    throw invalid("Connector id must match /^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)*$/", { field: "id" });
  }
  for (const field of ["name", "version", "application"] as const) {
    if (typeof value[field] !== "string" || (value[field] as string).trim().length === 0) {
      throw invalid(`Connector ${field} must be a non-empty string`, { field });
    }
  }
  if (value.description !== undefined && typeof value.description !== "string") {
    throw invalid("Connector description must be a string", { field: "description" });
  }
  if (!Array.isArray(value.operations)) throw invalid("Connector operations must be an array", { field: "operations" });
  const names = new Set<string>();
  const operations = value.operations.map((operation, index) => {
    if (typeof operation !== "object" || operation === null) throw invalid(`Operation ${index} must be an object`);
    const item = operation as Record<string, unknown>;
    if (typeof item.name !== "string" || !OPERATION_PATTERN.test(item.name)) {
      throw invalid(`Operation ${index} has an invalid name`, { field: "operations", index });
    }
    if (names.has(item.name)) throw invalid(`Duplicate operation: ${item.name}`, { field: "operations" });
    names.add(item.name);
    if (item.description !== undefined && typeof item.description !== "string") {
      throw invalid("Operation description must be a string", { field: "operations" });
    }
    if (item.destructive !== undefined && typeof item.destructive !== "boolean") {
      throw invalid("Operation destructive flag must be a boolean", { field: "operations" });
    }
    return Object.freeze({
      name: item.name,
      ...(typeof item.description === "string" ? { description: item.description } : {}),
      ...(item.destructive === true ? { destructive: true } : {}),
    });
  });
  return Object.freeze({
    id: value.id,
    name: value.name as string,
    version: value.version as string,
    application: value.application as string,
    ...(typeof value.description === "string" ? { description: value.description } : {}),
    operations: Object.freeze(operations),
  });
}

/** Registry and lifecycle manager for application connectors. */
export class ConnectorManager {
  readonly #entries = new Map<string, Entry>();
  readonly #logger: Logger;
  readonly #events: EventBus | undefined;
  readonly #security: ConnectorManagerOptions["security"];
  readonly #clock: () => Date;
  readonly #config: Readonly<Record<string, unknown>>;

  constructor(options: ConnectorManagerOptions = {}) {
    if (typeof options !== "object" || options === null) {
      throw new NexusError("CONN_INVALID_OPTION", "ConnectorManager options must be an object");
    }
    if (options.logger !== undefined && !(options.logger instanceof Logger)) {
      throw new NexusError("CONN_INVALID_OPTION", "logger must be a Logger instance", { details: { field: "logger" } });
    }
    if (options.clock !== undefined && typeof options.clock !== "function") {
      throw new NexusError("CONN_INVALID_OPTION", "clock must be a function", { details: { field: "clock" } });
    }
    if (options.config !== undefined && (typeof options.config !== "object" || options.config === null)) {
      throw new NexusError("CONN_INVALID_OPTION", "config must be an object", { details: { field: "config" } });
    }
    this.#logger = options.logger === undefined ? new Logger({ scope: "connectors" }) : options.logger.child("connectors");
    this.#events = options.events;
    this.#security = options.security;
    this.#clock = options.clock ?? (() => new Date());
    this.#config = Object.freeze({ ...(options.config ?? {}) });
  }

  register(connector: Connector): ConnectorInfo {
    if (typeof connector !== "object" || connector === null || typeof connector.execute !== "function") {
      throw invalid("Connector must be an object with an execute function");
    }
    const manifest = validateManifest(connector.manifest);
    if (this.#entries.has(manifest.id)) {
      throw new NexusError("CONN_DUPLICATE", `Connector already registered: ${manifest.id}`, { details: { id: manifest.id } });
    }
    for (const hook of ["connect", "disconnect", "health"] as const) {
      if (connector[hook] !== undefined && typeof connector[hook] !== "function") {
        throw invalid(`Connector ${hook} must be a function`, { field: hook });
      }
    }
    const frozen = Object.freeze({ ...connector, manifest });
    this.#entries.set(manifest.id, { connector: frozen, state: "registered" });
    this.#logger.info(`Connector registered: ${manifest.id} v${manifest.version}`);
    void this.#events?.emit("connector:registered", { id: manifest.id, application: manifest.application });
    return this.get(manifest.id);
  }

  unregister(id: string): boolean {
    const entry = this.#require(id);
    if (entry.state === "connected") {
      throw new NexusError("CONN_INVALID_STATE", `Disconnect connector before unregistering: ${id}`, { details: { id } });
    }
    this.#entries.delete(id);
    void this.#events?.emit("connector:unregistered", { id });
    return true;
  }

  has(id: string): boolean {
    return this.#entries.has(id);
  }

  get(id: string): ConnectorInfo {
    const entry = this.#require(id);
    return Object.freeze({
      manifest: entry.connector.manifest,
      state: entry.state,
      ...(entry.connectedAt === undefined ? {} : { connectedAt: entry.connectedAt }),
      ...(entry.lastError === undefined ? {} : { lastError: entry.lastError }),
    });
  }

  list(): ConnectorInfo[] {
    return [...this.#entries.keys()].sort().map((id) => this.get(id));
  }

  get state(): Readonly<Record<string, ConnectorState>> {
    return Object.freeze(Object.fromEntries([...this.#entries].map(([id, entry]) => [id, entry.state])));
  }

  async connect(id: string): Promise<ConnectorInfo> {
    const entry = this.#require(id);
    if (entry.state === "connected") {
      throw new NexusError("CONN_INVALID_STATE", `Connector already connected: ${id}`, { details: { id } });
    }
    try {
      await entry.connector.connect?.(this.#context(id));
      entry.state = "connected";
      entry.connectedAt = this.#clock().toISOString();
      delete entry.lastError;
      this.#logger.info(`Connector connected: ${id}`);
      void this.#events?.emit("connector:connected", { id, at: entry.connectedAt });
      return this.get(id);
    } catch (error) {
      entry.state = "error";
      entry.lastError = isNexusError(error) ? `${error.code}: ${error.message}` : String(error);
      this.#logger.error(`Connector connection failed: ${id}`, { error });
      void this.#events?.emit("connector:failed", { id, phase: "connect" });
      if (isNexusError(error)) throw error;
      throw new NexusError("CONN_CONNECTION_FAILED", `Connector connection failed: ${id}`, { cause: error, details: { id } });
    }
  }

  async disconnect(id: string): Promise<ConnectorInfo> {
    const entry = this.#require(id);
    if (entry.state !== "connected") {
      throw new NexusError("CONN_INVALID_STATE", `Connector is not connected: ${id}`, { details: { id, state: entry.state } });
    }
    try {
      await entry.connector.disconnect?.(this.#context(id));
    } catch (error) {
      entry.state = "error";
      entry.lastError = isNexusError(error) ? `${error.code}: ${error.message}` : String(error);
      this.#logger.error(`Connector disconnect failed: ${id}`, { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("CONN_CONNECTION_FAILED", `Connector disconnect failed: ${id}`, { cause: error, details: { id } });
    }
    entry.state = "disconnected";
    delete entry.connectedAt;
    this.#logger.info(`Connector disconnected: ${id}`);
    void this.#events?.emit("connector:disconnected", { id, at: this.#clock().toISOString() });
    return this.get(id);
  }

  async health(id: string): Promise<boolean> {
    const entry = this.#require(id);
    if (entry.state !== "connected" || entry.connector.health === undefined) return false;
    try {
      return (await entry.connector.health(this.#context(id))) === true;
    } catch (error) {
      this.#logger.warn(`Connector health check failed: ${id}`, { error });
      return false;
    }
  }

  async execute<T = unknown>(id: string, operation: string, input: unknown, options: ExecuteOptions = {}): Promise<T> {
    const entry = this.#require(id);
    if (entry.state !== "connected") {
      throw new NexusError("CONN_NOT_CONNECTED", `Connector is not connected: ${id}`, { details: { id, state: entry.state } });
    }
    const definition = entry.connector.manifest.operations.find((item) => item.name === operation);
    if (definition === undefined) {
      throw new NexusError("CONN_OPERATION_UNKNOWN", `Unknown operation "${operation}" for connector ${id}`, {
        details: { id, operation },
      });
    }
    const run = async (): Promise<T> => {
      const started = this.#clock();
      try {
        const output = (await entry.connector.execute(operation, input, this.#context(id))) as T;
        const finished = this.#clock();
        const result: ConnectorExecutionResult<T> = Object.freeze({
          connectorId: id,
          operation,
          output,
          startedAt: started.toISOString(),
          finishedAt: finished.toISOString(),
          durationMs: Math.max(0, finished.getTime() - started.getTime()),
        });
        this.#logger.info(`Connector operation completed: ${id}.${operation}`);
        void this.#events?.emit("connector:executed", {
          id,
          operation,
          success: true,
          durationMs: result.durationMs,
        });
        return result.output;
      } catch (error) {
        entry.lastError = isNexusError(error) ? `${error.code}: ${error.message}` : String(error);
        this.#logger.error(`Connector operation failed: ${id}.${operation}`, { error });
        void this.#events?.emit("connector:executed", { id, operation, success: false });
        if (isNexusError(error)) throw error;
        throw new NexusError("CONN_EXECUTION_FAILED", `Connector operation failed: ${id}.${operation}`, {
          cause: error,
          details: { id, operation },
        });
      }
    };
    if (this.#security === undefined) return run();
    const security = this.#security;
    const confirmationId = options.confirmationId;
    let approvedId: string | undefined;
    if (definition.destructive === true) {
      if (confirmationId === undefined) {
        throw new NexusError("SEC_CONFIRMATION_REQUIRED", `Operation ${id}.${operation} needs explicit confirmation`, {
          details: { id, operation },
        });
      }
      approvedId = confirmationId;
    }
    const output = await security.execute<T>({
      sessionToken: options.sessionToken,
      permission: "connectors.execute",
      operation: `connector.${id}.${operation}`,
      ...(options.resource === undefined ? {} : { resource: options.resource }),
      destructive: definition.destructive === true,
      ...(approvedId === undefined ? {} : { confirmationId: approvedId }),
      action: run,
    });
    return output;
  }

  #context(id: string): ConnectorContext {
    const entry = this.#require(id);
    return Object.freeze({
      connectorId: id,
      logger: this.#logger.child(entry.connector.manifest.id),
      ...(this.#events === undefined ? {} : { events: this.#events }),
      config: this.#config,
    });
  }

  #require(id: string): Entry {
    if (typeof id !== "string" || id.length === 0) {
      throw new NexusError("CONN_INVALID_OPTION", "Connector id must be a non-empty string", { details: { field: "id" } });
    }
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      throw new NexusError("CONN_NOT_FOUND", `Connector not found: ${id}`, { details: { id } });
    }
    return entry;
  }
}

export function createConnectorManager(options: ConnectorManagerOptions = {}): ConnectorManager {
  return new ConnectorManager(options);
}
