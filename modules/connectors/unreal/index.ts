import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isNexusError, Logger, NexusError } from "../../../core/engine/index.ts";
import type { Connector, ConnectorContext, ConnectorManifest } from "../types.ts";

const ID = "unreal-engine";

/** Result of one Unreal Editor command-line run. */
export interface UnrealRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type UnrealRunner = (executable: string, args: readonly string[], timeoutMs: number) => UnrealRunResult;

export interface UnrealConnectorOptions {
  /** Path to UnrealEditor-Cmd. Defaults to UNREAL_EDITOR_PATH or the command on PATH. */
  readonly executable?: string;
  /** Optional .uproject file added to every commandlet call. */
  readonly projectPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly pathExists?: (path: string) => boolean;
  readonly runner?: UnrealRunner;
  readonly timeoutMs?: number;
  readonly logger?: Logger;
}

export const UNREAL_MANIFEST: ConnectorManifest = Object.freeze({
  id: ID,
  name: "Unreal Engine",
  version: "1.0.0",
  application: "unreal-engine",
  description: "Controls Unreal Engine through UnrealEditor-Cmd and the Python commandlet.",
  operations: Object.freeze([
    { name: "ping", description: "Runs the Python commandlet and checks its output." },
    { name: "version", description: "Returns the Unreal Engine version." },
    { name: "runScript", description: "Runs Python code or a Python script file in Unreal Engine.", destructive: true },
  ]),
});

function defaultRunner(executable: string, args: readonly string[], timeoutMs: number): UnrealRunResult {
  const result = spawnSync(executable, [...args], {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error !== undefined) throw result.error;
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "", exitCode: result.status ?? 1 };
}

function findExecutable(
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): string | undefined {
  if (explicit !== undefined && explicit.length > 0) return exists(explicit) ? explicit : undefined;
  const fromEnv = env.UNREAL_EDITOR_PATH ?? env.UNREAL_ENGINE_PATH;
  if (fromEnv !== undefined && fromEnv.length > 0) {
    const direct = fromEnv.endsWith("UnrealEditor-Cmd.exe") || fromEnv.endsWith("UnrealEditor-Cmd") ? fromEnv : undefined;
    if (direct !== undefined) {
      if (exists(direct)) return direct;
    } else {
      const candidates = process.platform === "win32"
        ? [join(fromEnv, "Engine", "Binaries", "Win64", "UnrealEditor-Cmd.exe")]
        : process.platform === "darwin"
          ? [join(fromEnv, "Engine", "Binaries", "Mac", "UnrealEditor-Cmd")]
          : [join(fromEnv, "Engine", "Binaries", "Linux", "UnrealEditor-Cmd")];
      for (const candidate of candidates) {
        if (exists(candidate)) return candidate;
      }
    }
  }
  const pathValue = env.PATH ?? env.Path ?? "";
  const separator = process.platform === "win32" ? ";" : ":";
  const names = process.platform === "win32" ? ["UnrealEditor-Cmd.exe", "UnrealEditor-Cmd"] : ["UnrealEditor-Cmd"];
  for (const directory of pathValue.split(separator).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(directory, name);
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

function parseVersion(output: string): string | undefined {
  const engine = /Engine\s+version\s*[:=]\s*(\d+\.\d+(?:\.\d+)?)/i.exec(output);
  if (engine?.[1] !== undefined) return engine[1];
  const plain = /(\d+\.\d+\.\d+)/.exec(output);
  return plain?.[1];
}

/**
 * Creates a connector that talks to a real Unreal Engine installation through
 * `UnrealEditor-Cmd -run=pythonscript`. The runner can be replaced in tests.
 */
export function createUnrealConnector(options: UnrealConnectorOptions = {}): Connector {
  if (typeof options !== "object" || options === null) {
    throw new NexusError("CONN_INVALID_OPTION", "Unreal connector options must be an object");
  }
  const env = options.env ?? process.env;
  const exists = options.pathExists ?? existsSync;
  const runner = options.runner ?? defaultRunner;
  const timeoutMs = options.timeoutMs ?? 300_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new NexusError("CONN_INVALID_OPTION", "timeoutMs must be a positive number", { details: { field: "timeoutMs" } });
  }
  const defaultLogger = options.logger?.child(ID) ?? new Logger({ scope: ID });
  let executable: string | undefined;
  let contextLogger: Logger = defaultLogger;

  const run = (args: readonly string[], logger: Logger): UnrealRunResult => {
    if (executable === undefined) {
      throw new NexusError("CONN_CONNECTION_FAILED", "Unreal Engine is not connected", { details: { id: ID } });
    }
    let result: UnrealRunResult;
    try {
      result = runner(executable, args, timeoutMs);
    } catch (error) {
      logger.error("Unreal Engine process failed to start", { error });
      if (isNexusError(error)) throw error;
      throw new NexusError("CONN_EXECUTION_FAILED", "Unreal Engine process failed to start", { cause: error, details: { id: ID } });
    }
    if (result.exitCode !== 0) {
      logger.warn("Unreal Engine exited with a non-zero code", { exitCode: result.exitCode, stderr: result.stderr.slice(0, 500) });
      throw new NexusError("CONN_EXECUTION_FAILED", `Unreal Engine exited with code ${result.exitCode}`, {
        details: { id: ID, exitCode: result.exitCode, stderr: result.stderr.slice(0, 2000) },
      });
    }
    return result;
  };

  const commandletArgs = (script: string, projectPath: string | undefined): string[] => [
    ...(projectPath === undefined ? [] : [projectPath]),
    "-run=pythonscript",
    `-script=${script}`,
    "-unattended",
    "-nopause",
    "-nullrhi",
    "-stdout",
    "-FullStdOutLogOutput",
  ];

  return {
    manifest: UNREAL_MANIFEST,
    connect(context: ConnectorContext): void {
      contextLogger = context.logger;
      const found = findExecutable(options.executable, env, exists);
      if (found === undefined) {
        throw new NexusError("CONN_CONNECTION_FAILED", "Unreal Engine executable was not found", {
          details: { id: ID, executable: options.executable ?? env.UNREAL_EDITOR_PATH ?? env.UNREAL_ENGINE_PATH ?? "UnrealEditor-Cmd" },
        });
      }
      executable = found;
      context.logger.info("Unreal Engine connected", { executable });
    },
    disconnect(): void {
      executable = undefined;
    },
    health(): boolean {
      if (executable === undefined) return false;
      try {
        const result = run(commandletArgs("print('NEXUS_UNREAL_OK')", options.projectPath), contextLogger);
        return result.stdout.includes("NEXUS_UNREAL_OK");
      } catch {
        return false;
      }
    },
    execute(operation: string, input: unknown, context: ConnectorContext): unknown {
      if (operation === "ping") {
        const result = run(commandletArgs("print('NEXUS_UNREAL_OK')", options.projectPath), context.logger);
        return { ok: result.stdout.includes("NEXUS_UNREAL_OK"), output: result.stdout.trim() };
      }
      if (operation === "version") {
        const result = run(commandletArgs("import unreal; print('Engine version:', unreal.SystemLibrary.get_engine_version())", options.projectPath), context.logger);
        return { version: parseVersion(result.stdout) ?? null, output: result.stdout.trim() };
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
        const projectPath = typeof value.projectPath === "string" && value.projectPath.trim().length > 0
          ? value.projectPath
          : options.projectPath;
        const result = run(commandletArgs(script ?? (scriptPath as string), projectPath), context.logger);
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode };
      }
      throw new NexusError("CONN_OPERATION_UNKNOWN", `Unknown Unreal Engine operation: ${operation}`, { details: { id: ID, operation } });
    },
  };
}
