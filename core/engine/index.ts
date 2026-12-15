export { createCore, NexusCore } from "./core-manager.ts";
export type { CoreEvents, CoreStatus, NexusCoreOptions } from "./core-manager.ts";

export { CORE_STATES, Lifecycle } from "./lifecycle.ts";
export type { CoreState, StateTransition, TransitionListener } from "./lifecycle.ts";

export { MODULE_ID_PATTERN, ModuleRegistry } from "./module-registry.ts";
export { defineModule, MODULE_STATES } from "./module.ts";
export type { ModuleContext, ModuleInfo, ModuleState, NexusModule } from "./module.ts";

export { EventBus } from "./event-bus.ts";
export type {
  EmitResult,
  EventBusOptions,
  EventListener,
  EventMap,
  ListenerErrorHandler,
  Unsubscribe,
} from "./event-bus.ts";

export { ConfigManager, defineConfigSchema } from "./config.ts";
export type {
  ConfigField,
  ConfigFieldType,
  ConfigIssue,
  ConfigReader,
  ConfigSchema,
  ConfigValue,
  ConfigValues,
  TypedConfigField,
} from "./config.ts";

export { createConsoleSink, createMemorySink, isLogThreshold, LOG_LEVELS, Logger } from "./logger.ts";
export type { ConsoleSinkOptions, LogEntry, LoggerOptions, LogLevel, LogSink, LogThreshold, MemorySink } from "./logger.ts";

export { createRedactor, DEFAULT_SENSITIVE_KEYS, redact, REDACTED, redactText } from "./redaction.ts";
export type { RedactionOptions, Redactor } from "./redaction.ts";

export { isNexusError, NexusError, NexusErrorCodes, toError } from "./errors.ts";
export type { NexusErrorCode, NexusErrorDetails, NexusErrorOptions } from "./errors.ts";
