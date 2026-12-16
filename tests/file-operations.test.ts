import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createMemorySink, isNexusError, Logger, type NexusErrorCode } from "../core/engine/index.ts";
import { createCore } from "../core/engine/index.ts";
import { CONFIRM_DESTRUCTIVE, createFileManager, createFileModule, FileManager } from "../modules/storage/files/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

describe("files: file operations", () => {
  let root: string;
  let memory: ReturnType<typeof createMemorySink>;
  let manager: FileManager;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-files-"));
    memory = createMemorySink();
    manager = createFileManager({ rootDirectory: root, logger: new Logger({ level: "debug", sinks: [memory.sink] }) });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("creates and reads files with file information", () => {
    const info = manager.createFile("notes.txt", "hello");
    assert.equal(info.name, "notes.txt");
    assert.equal(info.extension, "txt");
    assert.equal(info.size, 5);
    assert.equal(info.type, "file");
    assert.equal(info.path, "notes.txt");
    assert.equal(typeof info.modifiedAt, "string");
    assert.equal(Number.isNaN(Date.parse(info.modifiedAt)), false);
    if (info.createdAt !== undefined) assert.equal(Number.isNaN(Date.parse(info.createdAt)), false);
    assert.equal(manager.readFile("notes.txt"), "hello");
    assert.deepEqual(manager.readFileBytes("notes.txt"), Buffer.from("hello"));
    assert.equal(manager.exists("notes.txt"), true);
    assert.equal(manager.exists("missing.txt"), false);
    assert.equal(manager.getFileInfo("notes.txt").size, 5);
    assert.ok(memory.entries.some((entry) => entry.scope === "files" && entry.message.includes("notes.txt")));
  });

  it("creates binary files and nested files when asked", () => {
    const bytes = Uint8Array.from([0, 1, 2, 255]);
    const info = manager.createFile("data.bin", bytes, { createParents: true });
    assert.equal(info.extension, "bin");
    assert.equal(info.size, 4);
    assert.deepEqual(manager.readFileBytes("data.bin"), Buffer.from(bytes));
    assert.deepEqual(manager.listDirectory(".").map((entry) => entry.name), ["data.bin"]);
  });

  it("prevents accidental overwrites on create", () => {
    manager.createFile("a.txt", "first");
    assert.throws(() => manager.createFile("a.txt", "second"), code("FILE_ALREADY_EXISTS"));
    assert.equal(manager.readFile("a.txt"), "first");
    const replaced = manager.createFile("a.txt", "second", { overwrite: true });
    assert.equal(replaced.size, 6);
    assert.equal(manager.readFile("a.txt"), "second");
  });

  it("requires existing parents unless createParents is set", () => {
    assert.throws(() => manager.createFile("missing/a.txt", "x"), code("FILE_NOT_FOUND"));
    assert.equal(existsSync(join(root, "missing")), false);
    manager.createFile("nested/a.txt", "x", { createParents: true });
    assert.equal(manager.readFile("nested/a.txt"), "x");
  });

  it("updates files and reports missing files or directories", () => {
    manager.createFile("a.txt", "old");
    const info = manager.updateFile("a.txt", "new content");
    assert.equal(info.size, 11);
    assert.equal(manager.readFile("a.txt"), "new content");
    assert.throws(() => manager.updateFile("missing.txt", "x"), code("FILE_NOT_FOUND"));
    manager.createDirectory("dir");
    assert.throws(() => manager.updateFile("dir", "x"), code("FILE_NOT_A_FILE"));
    assert.throws(() => manager.readFile("dir"), code("FILE_NOT_A_FILE"));
    assert.throws(() => manager.readFile("missing.txt"), code("FILE_NOT_FOUND"));
    assert.throws(() => manager.getFileInfo("missing.txt"), code("FILE_NOT_FOUND"));
  });

  it("deletes files only with explicit confirmation", () => {
    manager.createFile("a.txt", "x");
    assert.throws(() => manager.deleteFile("a.txt"), code("FILE_AUTHORIZATION_REQUIRED"));
    assert.throws(() => manager.deleteFile("a.txt", {} as never), code("FILE_AUTHORIZATION_REQUIRED"));
    assert.throws(() => manager.deleteFile("a.txt", { confirm: false } as never), code("FILE_AUTHORIZATION_REQUIRED"));
    assert.equal(manager.exists("a.txt"), true);
    manager.deleteFile("a.txt", CONFIRM_DESTRUCTIVE);
    assert.equal(manager.exists("a.txt"), false);
    assert.throws(() => manager.deleteFile("a.txt", CONFIRM_DESTRUCTIVE), code("FILE_NOT_FOUND"));
    manager.createDirectory("dir");
    assert.throws(() => manager.deleteFile("dir", CONFIRM_DESTRUCTIVE), code("FILE_NOT_A_FILE"));
  });

  it("copies files and protects the destination", () => {
    manager.createFile("source.txt", "copy me");
    manager.createFile("existing.txt", "old");
    const copied = manager.copyFile("source.txt", "copy.txt");
    assert.equal(copied.size, 7);
    assert.equal(manager.readFile("source.txt"), "copy me");
    assert.equal(manager.readFile("copy.txt"), "copy me");
    assert.throws(() => manager.copyFile("source.txt", "existing.txt"), code("FILE_ALREADY_EXISTS"));
    assert.equal(manager.readFile("existing.txt"), "old");
    manager.copyFile("source.txt", "existing.txt", { overwrite: true });
    assert.equal(manager.readFile("existing.txt"), "copy me");
    manager.copyFile("source.txt", "nested/deep/copy.txt", { createParents: true });
    assert.equal(manager.readFile("nested/deep/copy.txt"), "copy me");
    assert.throws(() => manager.copyFile("missing.txt", "x.txt"), code("FILE_NOT_FOUND"));
    assert.throws(() => manager.copyFile("source.txt", "source.txt"), code("FILE_INVALID_PATH"));
    manager.createDirectory("dir");
    assert.throws(() => manager.copyFile("dir", "x.txt"), code("FILE_NOT_A_FILE"));
    assert.throws(() => manager.copyFile("source.txt", "dir"), code("FILE_NOT_A_FILE"));
  });

  it("moves files and protects the destination", () => {
    manager.createFile("a.txt", "move me");
    manager.createFile("b.txt", "keep me");
    assert.throws(() => manager.moveFile("a.txt", "b.txt"), code("FILE_ALREADY_EXISTS"));
    assert.equal(manager.readFile("b.txt"), "keep me");
    const moved = manager.moveFile("a.txt", "b.txt", { overwrite: true });
    assert.equal(moved.path, "b.txt");
    assert.equal(manager.exists("a.txt"), false);
    assert.equal(manager.readFile("b.txt"), "move me");
    manager.createFile("c.txt", "again");
    manager.moveFile("c.txt", "nested/d.txt", { createParents: true });
    assert.equal(manager.readFile("nested/d.txt"), "again");
    assert.throws(() => manager.moveFile("missing.txt", "x.txt"), code("FILE_NOT_FOUND"));
    assert.throws(() => manager.moveFile("nested/d.txt", "nested/d.txt"), code("FILE_INVALID_PATH"));
  });

  it("renames files in their own directory", () => {
    manager.createFile("dir/a.txt", "content", { createParents: true });
    const renamed = manager.renameFile("dir/a.txt", "b.md");
    assert.equal(renamed.path, "dir/b.md");
    assert.equal(renamed.extension, "md");
    assert.equal(manager.exists("dir/a.txt"), false);
    assert.equal(manager.readFile("dir/b.md"), "content");
    manager.createFile("dir/c.txt", "other");
    assert.throws(() => manager.renameFile("dir/b.md", "c.txt"), code("FILE_ALREADY_EXISTS"));
    const overwritten = manager.renameFile("dir/b.md", "c.txt", { overwrite: true });
    assert.equal(overwritten.name, "c.txt");
    assert.equal(manager.readFile("dir/c.txt"), "content");
    assert.throws(() => manager.renameFile("dir/c.txt", "sub/c.txt"), code("FILE_INVALID_PATH"));
    assert.throws(() => manager.renameFile("dir/c.txt", ".."), code("FILE_INVALID_PATH"));
    assert.throws(() => manager.renameFile("missing.txt", "x.txt"), code("FILE_NOT_FOUND"));
  });

  it("reports invalid content and option values", () => {
    assert.throws(() => manager.createFile("a.txt", 42 as never), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.createFile("a.txt", "x", null as never), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.createFile("a.txt", "x", { overwrite: "yes" } as never), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.createFile("a.txt", "x", { unknown: true } as never), code("FILE_INVALID_OPTION"));
    assert.throws(() => createFileManager(null as never), code("FILE_INVALID_OPTION"));
    assert.throws(() => createFileManager({ rootDirectory: "" }), code("FILE_INVALID_OPTION"));
    assert.throws(() => createFileManager({ rootDirectory: root, logger: {} as never }), code("FILE_INVALID_OPTION"));
    assert.throws(() => createFileManager({ rootDirectory: root, clock: "no" as never }), code("FILE_INVALID_OPTION"));
  });

  it("registers with NEXUS CORE and receives the module logger", async () => {
    const core = createCore({ name: "file-test" });
    let ready: FileManager | undefined;
    core.register(createFileModule({
      rootDirectory: root,
      onReady: (fileManager) => {
        ready = fileManager;
      },
    }));
    await core.start();
    assert.ok(ready instanceof FileManager);
    ready.createFile("from-core.txt", "core");
    assert.equal(ready.readFile("from-core.txt"), "core");
    await core.stop();
  });

  it("writes files directly on disk through the approved root", () => {
    writeFileSync(join(root, "outside-created.txt"), "direct");
    assert.equal(manager.readFile("outside-created.txt"), "direct");
    assert.equal(readFileSync(join(root, "outside-created.txt"), "utf8"), "direct");
    assert.equal(manager.rootDirectory, root);
  });
});

describe("files: directory operations", () => {
  let root: string;
  let manager: FileManager;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nexus-dirs-"));
    manager = createFileManager({ rootDirectory: root });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("creates directories, lists their contents and reports info", () => {
    const created = manager.createDirectory("docs");
    assert.equal(created.type, "directory");
    assert.equal(created.extension, "");
    assert.equal(created.size, 0);
    assert.equal(created.path, "docs");
    assert.throws(() => manager.createDirectory("docs"), code("FILE_ALREADY_EXISTS"));
    assert.throws(() => manager.createDirectory("a/b"), code("FILE_NOT_FOUND"));
    const nested = manager.createDirectory("a/b/c", { recursive: true });
    assert.equal(nested.path, "a/b/c");
    manager.createFile("docs/readme.md", "# Hello");
    manager.createFile("docs/notes.txt", "notes");
    const listed = manager.listDirectory("docs");
    assert.deepEqual(listed.map((entry) => entry.name), ["notes.txt", "readme.md"]);
    assert.equal(listed[0]?.type, "file");
    assert.equal(listed[0]?.extension, "txt");
    assert.deepEqual(manager.listDirectory(".").map((entry) => entry.name), ["a", "docs"]);
    assert.throws(() => manager.listDirectory("missing"), code("FILE_NOT_FOUND"));
    assert.throws(() => manager.listDirectory("docs/notes.txt"), code("FILE_NOT_A_DIRECTORY"));
    assert.throws(() => manager.createDirectory("docs/notes.txt"), code("FILE_ALREADY_EXISTS"));
    assert.throws(() => manager.createDirectory("a", null as never), code("FILE_INVALID_OPTION"));
  });

  it("searches directories by name with recursive, type and result limits", () => {
    manager.createDirectory("projects/alpha", { recursive: true });
    manager.createDirectory("projects/beta", { recursive: true });
    manager.createFile("projects/alpha/readme.md", "alpha");
    manager.createFile("projects/beta/notes.txt", "beta");
    manager.createFile("root-note.txt", "root");

    const all = manager.searchDirectory(".", "note");
    assert.deepEqual(all.map((entry) => entry.path), ["projects/beta/notes.txt", "root-note.txt"]);

    const nonRecursive = manager.searchDirectory(".", "note", { recursive: false });
    assert.deepEqual(nonRecursive.map((entry) => entry.path), ["root-note.txt"]);

    const dirsOnly = manager.searchDirectory("projects", "alpha", { type: "directory" });
    assert.deepEqual(dirsOnly.map((entry) => entry.path), ["projects/alpha"]);

    const filesOnly = manager.searchDirectory(".", /\.(md|txt)$/i, { type: "file" });
    assert.equal(filesOnly.length, 3);

    const limited = manager.searchDirectory(".", /.*/, { maxResults: 2 });
    assert.equal(limited.length, 2);

    assert.throws(() => manager.searchDirectory(".", ""), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.searchDirectory(".", 5 as never), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.searchDirectory(".", "a", { maxResults: 0 }), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.searchDirectory(".", "a", { type: "other" as never }), code("FILE_INVALID_OPTION"));
    assert.throws(() => manager.searchDirectory("missing", "a"), code("FILE_NOT_FOUND"));
  });

  it("renames directories and refuses collisions and root renames", () => {
    manager.createDirectory("old/inside", { recursive: true });
    manager.createFile("old/inside/file.txt", "x");
    const renamed = manager.renameDirectory("old", "new");
    assert.equal(renamed.path, "new");
    assert.equal(renamed.type, "directory");
    assert.equal(manager.readFile("new/inside/file.txt"), "x");
    assert.equal(manager.exists("old"), false);
    manager.createDirectory("other");
    assert.throws(() => manager.renameDirectory("new", "other"), code("FILE_ALREADY_EXISTS"));
    assert.throws(() => manager.renameDirectory(".", "root2"), code("FILE_INVALID_PATH"));
    assert.throws(() => manager.renameDirectory("new", "a/b"), code("FILE_INVALID_PATH"));
    assert.throws(() => manager.renameDirectory("missing", "x"), code("FILE_NOT_FOUND"));
    manager.createFile("file.txt", "x");
    assert.throws(() => manager.renameDirectory("file.txt", "dir"), code("FILE_NOT_A_DIRECTORY"));
  });

  it("deletes only empty directories and only with confirmation", () => {
    manager.createDirectory("empty");
    assert.throws(() => manager.deleteDirectory("empty"), code("FILE_AUTHORIZATION_REQUIRED"));
    manager.deleteDirectory("empty", CONFIRM_DESTRUCTIVE);
    assert.equal(manager.exists("empty"), false);

    manager.createDirectory("full");
    manager.createFile("full/file.txt", "x");
    assert.throws(() => manager.deleteDirectory("full", CONFIRM_DESTRUCTIVE), code("FILE_DIRECTORY_NOT_EMPTY"));
    assert.equal(manager.exists("full/file.txt"), true);
    assert.throws(() => manager.deleteDirectory(".", CONFIRM_DESTRUCTIVE), code("FILE_INVALID_PATH"));
    assert.throws(() => manager.deleteDirectory("missing", CONFIRM_DESTRUCTIVE), code("FILE_NOT_FOUND"));
    assert.throws(() => manager.deleteDirectory("full/file.txt", CONFIRM_DESTRUCTIVE), code("FILE_NOT_A_DIRECTORY"));
  });
});
