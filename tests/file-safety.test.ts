import { strict as assert } from "node:assert";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import { CONFIRM_DESTRUCTIVE, createFileManager, FileManager } from "../modules/storage/files/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

describe("files: path safety", () => {
  let root: string;
  let outside: string;
  let manager: FileManager;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-root-"));
    outside = mkdtempSync(join(tmpdir(), "nexus-outside-"));
    writeFileSync(join(outside, "secret.txt"), "secret");
    manager = createFileManager({ rootDirectory: root });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("rejects traversal and absolute paths", () => {
    const badPaths = [
      "../outside.txt",
      "a/../../outside.txt",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      "C:/Windows/win.ini",
      "",
      "bad\0name.txt",
    ];
    for (const path of badPaths) {
      assert.throws(() => manager.readFile(path), (error: unknown) => {
        return isNexusError(error, "FILE_INVALID_PATH") || isNexusError(error, "FILE_OUTSIDE_ROOT");
      }, path);
      assert.throws(() => manager.createFile(path, "x"), (error: unknown) => {
        return isNexusError(error, "FILE_INVALID_PATH") || isNexusError(error, "FILE_OUTSIDE_ROOT");
      }, path);
    }
    assert.throws(() => manager.readFile("../" + outside.split("/").pop() + "/secret.txt"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.createFile("a/../../escape.txt", "x"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.getFileInfo("../x"), code("FILE_OUTSIDE_ROOT"));
  });

  it("rejects traversal for every operation", () => {
    manager.createFile("inside.txt", "safe");
    assert.throws(() => manager.updateFile("../outside.txt", "x"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.deleteFile("../outside.txt", CONFIRM_DESTRUCTIVE), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.copyFile("inside.txt", "../copy.txt"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.copyFile("../outside/secret.txt", "copy.txt"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.moveFile("inside.txt", "../moved.txt"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.createDirectory("../dir"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.listDirectory("../"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.searchDirectory("../", "x"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.deleteDirectory("../", CONFIRM_DESTRUCTIVE), code("FILE_OUTSIDE_ROOT"));
  });

  it("allows normalized paths that stay inside the root", () => {
    manager.createDirectory("sub", { recursive: true });
    manager.createFile("sub/a.txt", "x");
    assert.equal(manager.readFile("sub/../sub/a.txt"), "x");
    assert.equal(manager.readFile("./sub/a.txt"), "x");
    assert.equal(manager.readFile("sub\\a.txt"), "x");
  });

  it("rejects symlink escapes for reading, writing and listing", () => {
    const linkPath = join(root, "escape-link");
    try {
      symlinkSync(outside, linkPath, "dir");
    } catch {
      return; // Symbolic links are not available on this platform.
    }
    assert.throws(() => manager.readFile("escape-link/secret.txt"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.createFile("escape-link/new.txt", "x"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.createDirectory("escape-link/newdir"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.listDirectory("escape-link"), code("FILE_OUTSIDE_ROOT"));
    assert.throws(() => manager.searchDirectory("escape-link", "x"), code("FILE_OUTSIDE_ROOT"));
    assert.deepEqual(manager.listDirectory(".").map((entry) => entry.name), []);
  });

  it("allows editing inside a symlinked directory that stays inside the root", () => {
    manager.createDirectory("real", { recursive: true });
    manager.createFile("real/a.txt", "inside");
    try {
      symlinkSync(join(root, "real"), join(root, "alias"), "dir");
    } catch {
      return;
    }
    assert.equal(manager.readFile("alias/a.txt"), "inside");
  });

  it("requires a valid approved root directory", () => {
    assert.throws(() => createFileManager({ rootDirectory: join(root, "missing") }), code("FILE_NOT_FOUND"));
    writeFileSync(join(root, "file.txt"), "x");
    assert.throws(() => createFileManager({ rootDirectory: join(root, "file.txt") }), code("FILE_NOT_A_DIRECTORY"));
  });
});

describe("files: permission failures", () => {
  let root: string;
  let manager: FileManager;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-perm-"));
    manager = createFileManager({ rootDirectory: root });
  });

  afterEach(() => {
    try {
      chmodSync(join(root, "locked"), 0o755);
      chmodSync(join(root, "readonly"), 0o755);
    } catch {
      // ignore cleanup errors
    }
    rmSync(root, { recursive: true, force: true });
  });

  const skip = process.platform === "win32" || process.getuid?.() === 0;

  it("reports permission errors for reading and writing", { skip }, () => {
    manager.createDirectory("locked");
    manager.createFile("locked/secret.txt", "hidden");
    chmodSync(join(root, "locked"), 0o000);
    assert.throws(() => manager.readFile("locked/secret.txt"), code("FILE_PERMISSION_DENIED"));
    assert.throws(() => manager.listDirectory("locked"), code("FILE_PERMISSION_DENIED"));
    chmodSync(join(root, "locked"), 0o755);
    assert.equal(manager.readFile("locked/secret.txt"), "hidden");

    manager.createDirectory("readonly");
    chmodSync(join(root, "readonly"), 0o555);
    assert.throws(() => manager.createFile("readonly/new.txt", "x"), code("FILE_PERMISSION_DENIED"));
    manager.createFile("outside.txt", "x");
    assert.throws(() => manager.moveFile("outside.txt", "readonly/moved.txt"), code("FILE_PERMISSION_DENIED"));
  });

  it("reports permission errors for deleting", { skip }, () => {
    manager.createDirectory("locked");
    manager.createFile("locked/a.txt", "x");
    chmodSync(join(root, "locked"), 0o555);
    assert.throws(() => manager.deleteFile("locked/a.txt", CONFIRM_DESTRUCTIVE), code("FILE_PERMISSION_DENIED"));
    chmodSync(join(root, "locked"), 0o755);
    manager.deleteFile("locked/a.txt", CONFIRM_DESTRUCTIVE);
  });
});
