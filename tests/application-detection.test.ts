import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createMemorySink, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createApplicationDetector, defaultApplicationDefinitions } from "../modules/connectors/detection.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function setup(files: string[], options: Record<string, unknown> = {}) {
  const existing = new Set(files);
  return createApplicationDetector({
    platform: "linux",
    env: { PATH: "/usr/local/bin:/usr/bin", HOME: "/home/tester" },
    homeDir: "/home/tester",
    pathExists: (path) => existing.has(path),
    runCommand: () => "Blender 4.2.1\nbuild date",
    clock: () => new Date("2026-01-01T00:00:00.000Z"),
    ...options,
  });
}

describe("applications: detection", () => {
  it("provides default definitions and validates options", () => {
    assert.deepEqual(defaultApplicationDefinitions().map((item) => item.id).sort(), ["blender", "github-desktop", "unreal-engine"]);
    assert.throws(() => createApplicationDetector(null as never), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationDetector({ platform: "solaris" as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationDetector({ logger: {} as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationDetector({ clock: "no" as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationDetector({ pathExists: "no" as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationDetector({ runCommand: "no" as never }), code("APP_INVALID_OPTION"));
  });

  it("detects applications by known paths and PATH commands with versions", () => {
    const detector = setup(["/usr/bin/blender", "/home/tester/UnrealEngine/Engine/Binaries/Linux/UnrealEditor"]);
    const blender = detector.detect("blender");
    assert.equal(blender.installed, true);
    assert.equal(blender.path, "/usr/bin/blender");
    assert.equal(blender.version, "4.2.1");
    assert.equal(blender.detectedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(detector.isInstalled("blender"), true);

    const unreal = detector.detect("unreal-engine");
    assert.equal(unreal.installed, true);
    assert.equal(unreal.path, "/home/tester/UnrealEngine/Engine/Binaries/Linux/UnrealEditor");
    assert.equal(unreal.version, "4.2.1");

    const github = detector.detect("github-desktop");
    assert.equal(github.installed, false);
    assert.equal(github.path, undefined);
    assert.ok(github.checkedPaths.includes("/usr/local/bin/github"));
    assert.ok(github.checkedPaths.includes("/usr/bin/github"));
    assert.equal(detector.detectAll().length, 3);
    assert.equal(detector.detectAll().filter((item) => item.installed).length, 2);
  });

  it("expands environment variables on Windows and respects PATHEXT", () => {
    const detector = createApplicationDetector({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\Users\\Ada\\AppData\\Local", PATH: "C:\\Tools", PATHEXT: ".EXE;.CMD" },
      homeDir: "C:\\Users\\Ada",
      pathExists: (path: string) => path === "C:\\Users\\Ada\\AppData\\Local\\GitHubDesktop\\GitHubDesktop.exe",
    });
    const github = detector.detect("github-desktop");
    assert.equal(github.installed, true);
    assert.equal(github.path, "C:\\Users\\Ada\\AppData\\Local\\GitHubDesktop\\GitHubDesktop.exe");
    const blender = detector.detect("blender");
    assert.equal(blender.installed, false);
    assert.ok(blender.checkedPaths.includes("C:\\Tools\\blender.EXE"));
  });

  it("registers custom applications and validates definitions", () => {
    const detector = setup([], { definitions: [] });
    const definition = detector.register({ id: "my-app", name: "My App", commands: ["myapp"], paths: { linux: ["/opt/my-app/bin"] } });
    assert.equal(definition.id, "my-app");
    assert.deepEqual(detector.listDefinitions().map((item) => item.id), ["my-app"]);
    assert.equal(detector.detect("my-app").installed, false);
    assert.throws(() => detector.register({ id: "my-app", name: "Dup" }), code("APP_INVALID"));
    assert.throws(() => detector.register({ id: "Bad Id", name: "X" } as never), code("APP_INVALID"));
    assert.throws(() => detector.register({ id: "x", name: "" } as never), code("APP_INVALID"));
    assert.throws(() => detector.register({ id: "x", name: "X", commands: [""] } as never), code("APP_INVALID"));
    assert.throws(() => detector.register({ id: "x", name: "X", paths: [] } as never), code("APP_INVALID"));
    assert.throws(() => detector.register({ id: "x", name: "X", paths: { linux: [""] } } as never), code("APP_INVALID"));
    assert.throws(() => detector.register({ id: "x", name: "X", versionArgs: [1] } as never), code("APP_INVALID"));
    assert.throws(() => detector.register(null as never), code("APP_INVALID"));
    assert.throws(() => detector.detect("missing"), code("APP_NOT_FOUND"));
    assert.equal(detector.unregister("my-app"), true);
    assert.throws(() => detector.unregister("my-app"), code("APP_NOT_FOUND"));
  });

  it("keeps detection working when the version command fails", () => {
    const memory = createMemorySink();
    const detector = setup(["/usr/bin/blender"], {
      logger: new Logger({ level: "debug", sinks: [memory.sink] }),
      runCommand: () => { throw new Error("permission denied"); },
    });
    const result = detector.detect("blender");
    assert.equal(result.installed, true);
    assert.equal(result.version, undefined);
    assert.ok(memory.entries.some((entry) => entry.message.includes("Could not read application version")));
  });

  it("prefers the first existing candidate path and reports checked paths", () => {
    const detector = setup([], {
      definitions: [{ id: "custom", name: "Custom", paths: { linux: ["~/bin/custom", "/opt/custom"] } }],
      pathExists: (path: string) => path === "/home/tester/bin/custom" || path === "/opt/custom",
    });
    const result = detector.detect("custom");
    assert.equal(result.installed, true);
    assert.equal(result.path, "/home/tester/bin/custom");
    assert.deepEqual(result.checkedPaths, ["/home/tester/bin/custom"]);
  });
});
