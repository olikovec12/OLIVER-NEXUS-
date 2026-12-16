import type { Logger } from "../../core/engine/index.ts";
import type { SecurityManager } from "../../core/security/index.ts";
import type { EventBus } from "../../core/engine/index.ts";

/** Lifecycle state of a registered connector. */
export type ConnectorState = "registered" | "connected" | "disconnected" | "error";

/** One operation a connector can execute. */
export interface ConnectorOperation {
  readonly name: string;
  readonly description?: string;
  /** When true, execution needs an approved security confirmation. */
  readonly destructive?: boolean;
}

/** Static description of a connector. */
export interface ConnectorManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** Target application id, for example "blender". */
  readonly application: string;
  readonly description?: string;
  readonly operations: readonly ConnectorOperation[];
}

/** Context passed to connector hooks. */
export interface ConnectorContext {
  readonly connectorId: string;
  readonly logger: Logger;
  readonly events?: EventBus;
  readonly config: Readonly<Record<string, unknown>>;
}

/** Connector contract. A connector talks to one real application. */
export interface Connector {
  readonly manifest: ConnectorManifest;
  connect?(context: ConnectorContext): void | Promise<void>;
  disconnect?(context: ConnectorContext): void | Promise<void>;
  health?(context: ConnectorContext): boolean | Promise<boolean>;
  execute(operation: string, input: unknown, context: ConnectorContext): unknown | Promise<unknown>;
}

/** Result of one connector execution. */
export interface ConnectorExecutionResult<T = unknown> {
  readonly connectorId: string;
  readonly operation: string;
  readonly output: T;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
}

/** Information about a registered connector. */
export interface ConnectorInfo {
  readonly manifest: ConnectorManifest;
  readonly state: ConnectorState;
  readonly connectedAt?: string;
  readonly lastError?: string;
}

export interface ConnectorManagerOptions {
  readonly logger?: Logger;
  readonly events?: EventBus;
  readonly security?: SecurityManager;
  readonly clock?: () => Date;
  readonly config?: Readonly<Record<string, unknown>>;
}

export interface ExecuteOptions {
  /** Session token used for security checks when a SecurityManager is configured. */
  readonly sessionToken?: string;
  /** Approved confirmation id for destructive operations. */
  readonly confirmationId?: string;
  readonly resource?: string;
}
