import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import type { Connector, ConnectorContext, ConnectorManifest } from "../types.ts";

const ID = "blender";

/** Result of one Blender command-line run. */
export interface BlenderRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type BlenderRunner = (executable: string, args: readonly string[], timeoutMs: number) => BlenderRunResult;

export interface BlenderConnectorOptions {
  /** Explicit Blender executable path. Defaults to BLENDER_PATH or the `blender` command on PATH. */
  readonly executable?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly pathExists?: (path: string) => boolean;
  readonly runner?: BlenderRunner;
  readonly timeoutMs?: number;
  readonly logger?: Logger;
}

export const BLENDER_MANIFEST: ConnectorManifest = Object.freeze({
  id: ID,
  name: "Blender",
  version: "1.0.0",
  application: "blender",
  description: "Controls Blender through its background command line interface.",
  operations: Object.freeze([
    { name: "ping", description: "Checks that Blender can execute Python in background mode." },
    { name: "version", description: "Returns the Blender version." },
    { name: "runScript", description: "Runs a Python expression or script file inside Blender.", destructive: true },
  ]),
});

function defaultRunner(executable: string, args: readonly string[], timeoutMs: number): BlenderRunResult {
  const result = spawnSync(executable, [...args], {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error !== undefined) throw result.error;
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    exitCode: result.status ?? 1,
  };
}

function findExecutable(
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): string | undefined {
  if (explicit !== undefined && explicit.length > 0) return exists(explicit) ? explicit : undefined;
  const fromEnv = env.BLENDER_PATH;
  if (fromEnv !== undefined && fromEnv.length > 0 && exists(fromEnv)) return fromEnv;
  const pathValue = env.PATH ?? env.Path ?? "";
  const separator = process.platform === "win32" ? ";" : ":";
  const names = process.platform === "win32" ? ["blender.exe", "blender.cmd"] : ["blender"];
  for (const directory of pathValue.split(separator).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(directory, name);
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

function parseVersion(output: string): string | undefined {
  const match = /Blender\s+(\d+\.\d+(?:\.\d+)?)/i.exec(output) ?? /(\d+\.\d+\.\d+)/.exec(output);
  return match?.[1];
}

/**
 * Creates a connector that talks to a real Blender installation through
 * `blender --background`. The runner can be replaced in tests.
 */
export function createBlenderConnector(options: BlenderConnectorOptions = {}): Connector {
  if (typeof options !== "object" || options === null) {
    throw new NexusError("CONN_INVALID_OPTION", "Blender connector options must be an object");
  }
  const env = options.env ?? process.env;
  const exists = options.pathExists ?? existsSync;
  const runner = options.runner ?? defaultRunner;
  const timeoutMs = options.timeoutMs ?? 120_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new NexusError("CONN_INVALID_OPTION", "timeoutMs must be a positive number", { details: { field: "timeoutMs" } });
  }
  const defaultLogger = options.logger?.child(ID) ?? new Logger({ scope: ID });
  let executable: string | undefined;
  let contextLogger: Logger = defaultLogger;

  const run = (args: readonly string[], logger: Logger): BlenderRunResult => {
    if (executable === undefined) {
      throw new NexusError("CONN_CONNECTION_FAILED", "Blender is not connected", { details: { id: ID } });
    }
    let result: BlenderRunResult;
    try {
      result = runner(executable, args, timeoutMs);
    } catch (error) {
      logger.error("Blender process failed to start", { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("CONN_EXECUTION_FAILED", "Blender process failed to start", { cause: error, details: { id: ID } });
    }
    if (result.exitCode !== 0) {
      logger.warn("Blender exited with a non-zero code", { exitCode: result.exitCode, stderr: result.stderr.slice(0, 500) });
      throw new NexusError("CONN_EXECUTION_FAILED", `Blender exited with code ${result.exitCode}`, {
        details: { id: ID, exitCode: result.exitCode, stderr: result.stderr.slice(0, 2000) },
      });
    }
    return result;
  };

  return {
    manifest: BLENDER_MANIFEST,
    connect(context: ConnectorContext): void {
      contextLogger = context.logger;
      const found = findExecutable(options.executable, env, exists);
      if (found === undefined) {
        throw new NexusError("CONN_CONNECTION_FAILED", "Blender executable was not found", {
          details: { id: ID, executable: options.executable ?? env.BLENDER_PATH ?? "blender" },
        });
      }
      executable = found;
      const probe = run(["--version"], contextLogger);
      if (parseVersion(probe.stdout) === undefined) {
        executable = undefined;
        throw new NexusError("CONN_CONNECTION_FAILED", "Blender did not report a version", { details: { id: ID } });
      }
      context.logger.info("Blender connected", { executable, version: parseVersion(probe.stdout) });
    },
    disconnect(): void {
      executable = undefined;
    },
    health(): boolean {
      if (executable === undefined) return false;
      try {
        const result = run(["--background", "--factory-startup", "--python-expr", "print('NEXUS_BLENDER_OK')"], contextLogger);
        return result.stdout.includes("NEXUS_BLENDER_OK");
      } catch {
        return false;
      }
    },
    execute(operation: string, input: unknown, context: ConnectorContext): unknown {
      if (operation === "version") {
        const result = run(["--version"], context.logger);
        return { version: parseVersion(result.stdout) ?? null, output: result.stdout.trim() };
      }
      if (operation === "ping") {
        const result = run(["--background", "--factory-startup", "--python-expr", "print('NEXUS_BLENDER_OK')"], context.logger);
        return { ok: result.stdout.includes("NEXUS_BLENDER_OK"), output: result.stdout.trim() };
      }
      if (operation === "runScript") {
        if (typeof input !== "object" || input === null) {
          throw new NexusError("CONN_INVALID", "runScript input must be an object with script or scriptPath", { details: { id: ID } });
        }
        const value = input as Record<string, unknown>;
        const script = typeof value.script === "string" && value.script.trim().length > 0 ? value.script : undefined;
        const scriptPath = typeof value.scriptPath === "string" && value.scriptPath.trim().length > 0 ? value.scriptPath : undefined;
        if ((script === undefined) === (scriptPath === undefined)) {
          throw new NexusError("CONN_INVALID", "Provide exactly one of script or scriptPath", { details: { id: ID } });
        }
        const args = script !== undefined
          ? ["--background", "--python-expr", script]
          : ["--background", "--python", scriptPath as string];
        const result = run(args, context.logger);
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode };
      }
      throw new NexusError("CONN_OPERATION_UNKNOWN", `Unknown Blender operation: ${operation}`, { details: { id: ID, operation } });
    },
  };
}
