import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createMemorySink, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createApplicationInstaller, defaultInstallDefinitions } from "../modules/connectors/application-installation.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function setup(platform: "darwin" | "win32" | "linux" = "darwin", extra: Record<string, unknown> = {}) {
  const calls: { command: string; args: string[] }[] = [];
  const installer = createApplicationInstaller({
    platform,
    runner: (command, args) => { calls.push({ command, args: [...args] }); },
    clock: () => new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  });
  return { installer, calls };
}

describe("applications: installation", () => {
  it("provides install plans for each platform and validates options", () => {
    const { installer } = setup("darwin");
    assert.deepEqual(installer.getPlan("blender"), { command: "brew", args: ["install", "--cask", "blender"] });
    assert.deepEqual(installer.getPlan("blender", "uninstall"), { command: "brew", args: ["uninstall", "--cask", "blender"] });
    const win = setup("win32").installer;
    assert.equal(win.getPlan("blender").command, "winget");
    assert.ok(win.getPlan("blender").args.includes("BlenderFoundation.Blender"));
    const linux = setup("linux").installer;
    assert.equal(linux.getPlan("blender").command, "flatpak");
    assert.throws(() => linux.getPlan("github-desktop"), code("APP_INSTALL_FAILED"));
    assert.throws(() => installer.getPlan("unreal-engine"), code("APP_INSTALL_FAILED"));
    assert.throws(() => installer.getPlan("ghost"), code("APP_NOT_FOUND"));
    assert.equal(installer.platform, "darwin");
    assert.deepEqual(installer.listDefinitions().map((item) => item.id).sort(), ["blender", "github-desktop", "unreal-engine"]);
    assert.equal(defaultInstallDefinitions().length, 3);
    assert.throws(() => createApplicationInstaller(null as never), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationInstaller({ platform: "solaris" as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationInstaller({ runner: "no" as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationInstaller({ isInstalled: "no" as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationInstaller({ logger: {} as never }), code("APP_INVALID_OPTION"));
    assert.throws(() => createApplicationInstaller({ clock: "no" as never }), code("APP_INVALID_OPTION"));
  });

  it("requires explicit confirmation and runs the real installer command", () => {
    const memory = createMemorySink();
    const { installer, calls } = setup("darwin", { logger: new Logger({ level: "debug", sinks: [memory.sink] }) });
    assert.throws(() => installer.install("blender"), code("SEC_CONFIRMATION_REQUIRED"));
    assert.throws(() => installer.install("blender", { confirm: false }), code("SEC_CONFIRMATION_REQUIRED"));
    assert.deepEqual(calls, []);
    const result = installer.install("blender", { confirm: true });
    assert.equal(result.applicationId, "blender");
    assert.equal(result.action, "install");
    assert.equal(result.command, "brew");
    assert.equal(result.startedAt, "2026-01-01T00:00:00.000Z");
    assert.deepEqual(calls, [{ command: "brew", args: ["install", "--cask", "blender"] }]);
    assert.ok(memory.entries.some((entry) => entry.message.includes("Application install completed")));

    assert.throws(() => installer.uninstall("blender"), code("SEC_CONFIRMATION_REQUIRED"));
    const removed = installer.uninstall("blender", { confirm: true });
    assert.equal(removed.action, "uninstall");
    assert.deepEqual(calls[1], { command: "brew", args: ["uninstall", "--cask", "blender"] });
  });

  it("refuses to install an application that is already installed", () => {
    const { installer, calls } = setup("win32", { isInstalled: (id: string) => id === "blender" });
    assert.throws(() => installer.install("blender", { confirm: true }), code("APP_ALREADY_INSTALLED"));
    assert.equal(calls.length, 0);
    installer.install("github-desktop", { confirm: true });
    assert.equal(calls[0]?.command, "winget");
  });

  it("maps runner failures to APP_INSTALL_FAILED and rethrows NexusError", () => {
    const failing = createApplicationInstaller({
      platform: "linux",
      runner: () => { throw new Error("flatpak missing"); },
    });
    assert.throws(() => failing.install("blender", { confirm: true }), code("APP_INSTALL_FAILED"));
    const nexus = createApplicationInstaller({
      platform: "linux",
      runner: () => { throw Object.assign(new Error("no"), { code: "X" }); },
    });
    try {
      nexus.install("blender", { confirm: true });
    } catch (error) {
      assert.ok(isNexusError(error, "APP_INSTALL_FAILED"));
      assert.ok((error as Error).cause instanceof Error);
    }
  });

  it("registers custom install definitions and validates them", () => {
    const { installer } = setup("linux", { definitions: [] });
    const definition = installer.register({
      id: "my-app",
      name: "My App",
      install: { linux: { command: "apt-get", args: ["install", "-y", "my-app"] } },
      uninstall: { linux: { command: "apt-get", args: ["remove", "-y", "my-app"] } },
    });
    assert.equal(definition.id, "my-app");
    assert.deepEqual(installer.getPlan("my-app"), { command: "apt-get", args: ["install", "-y", "my-app"] });
    assert.throws(() => installer.register({ id: "my-app", name: "Dup", install: {} }), code("APP_INVALID"));
    assert.throws(() => installer.register({ id: "Bad Id", name: "X", install: {} } as never), code("APP_INVALID"));
    assert.throws(() => installer.register({ id: "x", name: "", install: {} } as never), code("APP_INVALID"));
    assert.throws(() => installer.register({ id: "x", name: "X" } as never), code("APP_INVALID"));
    assert.throws(() => installer.register({ id: "x", name: "X", install: { linux: { command: "", args: [] } } } as never), code("APP_INVALID"));
    assert.throws(() => installer.register({ id: "x", name: "X", install: { linux: { command: "a", args: [1] } } } as never), code("APP_INVALID"));
    assert.throws(() => installer.register({ id: "x", name: "X", install: [], uninstall: {} } as never), code("APP_INVALID"));
    assert.throws(() => installer.register(null as never), code("APP_INVALID"));
  });
});
