import { EOL } from "node:os";
import { createRedactor, type Redactor } from "./redaction.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogThreshold = LogLevel | "silent";

const LEVEL_WEIGHT: Record<LogThreshold, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export interface LogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly message: string;
  readonly scope?: string;
  readonly context?: unknown;
}

export type LogSink = (entry: LogEntry) => void;

export interface LoggerOptions {
  readonly level?: LogThreshold;
  readonly scope?: string;
  readonly sinks?: readonly LogSink[];
  readonly redactor?: Redactor;
  readonly clock?: () => Date;
}

interface LoggerState {
  level: LogThreshold;
  readonly sinks: LogSink[];
  readonly redactor: Redactor;
  readonly clock: () => Date;
}

export function isLogThreshold(value: unknown): value is LogThreshold {
  return typeof value === "string" && Object.hasOwn(LEVEL_WEIGHT, value);
}

/**
 * Structured logger. Every message and context object passes through the
 * redactor before it reaches any sink, so secrets are never written out.
 * Child loggers share level, sinks and redactor with their parent.
 */
export class Logger {
  readonly scope: string | undefined;
  readonly #state: LoggerState;

  constructor(options: LoggerOptions = {}, state?: LoggerState) {
    this.scope = options.scope;
    if (options.level !== undefined && !isLogThreshold(options.level)) {
      throw new TypeError(`Unknown log level: ${String(options.level)}`);
    }
    this.#state = state ?? {
      level: options.level ?? "info",
      sinks: [...(options.sinks ?? [createConsoleSink()])],
      redactor: options.redactor ?? createRedactor(),
      clock: options.clock ?? (() => new Date()),
    };
  }

  get level(): LogThreshold {
    return this.#state.level;
  }

  setLevel(level: LogThreshold): void {
    if (!isLogThreshold(level)) throw new TypeError(`Unknown log level: ${String(level)}`);
    this.#state.level = level;
  }

  isEnabled(level: LogLevel): boolean {
    return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[this.#state.level];
  }

  addSink(sink: LogSink): () => void {
    this.#state.sinks.push(sink);
    return () => {
      const index = this.#state.sinks.indexOf(sink);
      if (index !== -1) this.#state.sinks.splice(index, 1);
    };
  }

  child(scope: string): Logger {
    const fullScope = this.scope ? `${this.scope}:${scope}` : scope;
    return new Logger({ scope: fullScope }, this.#state);
  }

  debug(message: string, context?: unknown): void {
    this.log("debug", message, context);
  }

  info(message: string, context?: unknown): void {
    this.log("info", message, context);
  }

  warn(message: string, context?: unknown): void {
    this.log("warn", message, context);
  }

  error(message: string, context?: unknown): void {
    this.log("error", message, context);
  }

  log(level: LogLevel, message: string, context?: unknown): void {
    if (!this.isEnabled(level)) return;
    const { redactor, clock, sinks } = this.#state;
    const entry: LogEntry = {
      timestamp: clock().toISOString(),
      level,
      message: redactor(String(message)) as string,
      ...(this.scope === undefined ? {} : { scope: this.scope }),
      ...(context === undefined ? {} : { context: redactor(context) }),
    };
    for (const sink of [...sinks]) {
      try {
        sink(entry);
      } catch {
        // A failing sink must never break the caller or prevent other sinks from receiving the entry.
      }
    }
  }
}

export interface ConsoleSinkOptions {
  readonly stdout?: { write(chunk: string): unknown };
  readonly stderr?: { write(chunk: string): unknown };
}

/** Writes one JSON line per entry; warnings and errors go to stderr. */
export function createConsoleSink(options: ConsoleSinkOptions = {}): LogSink {
  return (entry) => {
    const stream = entry.level === "warn" || entry.level === "error"
      ? options.stderr ?? process.stderr
      : options.stdout ?? process.stdout;
    stream.write(JSON.stringify(entry) + EOL);
  };
}

export interface MemorySink {
  readonly sink: LogSink;
  readonly entries: readonly LogEntry[];
  clear(): void;
}

export function createMemorySink(limit = 1000): MemorySink {
  const entries: LogEntry[] = [];
  return {
    sink: (entry) => {
      entries.push(entry);
      if (entries.length > limit) entries.splice(0, entries.length - limit);
    },
    entries,
    clear: () => {
      entries.length = 0;
    },
  };
}
