import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { isNexusError, type NexusErrorCode } from "../core/engine/index.ts";
import {
  createProjectRegistry,
  InMemoryProjectStore,
  ProjectRegistry,
} from "../modules/storage/projects/index.ts";
import type { Project, ProjectStore } from "../modules/storage/projects/index.ts";

const code = (expected: NexusErrorCode) => (error: unknown): boolean => isNexusError(error, expected);

function makeProject(id: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    name: overrides.name ?? `Project ${id}`,
    type: overrides.type ?? "workflow",
    directory: overrides.directory ?? id,
    status: overrides.status ?? "closed",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-01-01T00:00:00.000Z",
    lastModifiedAt: overrides.lastModifiedAt ?? "2026-01-01T00:00:00.000Z",
    ...(overrides.archivedAt === undefined ? {} : { archivedAt: overrides.archivedAt }),
    metadata: overrides.metadata ?? {},
    files: overrides.files ?? [],
  };
}

describe("projects: registry", () => {
  it("registers, finds, lists and unregisters projects", () => {
    const registry = new ProjectRegistry();
    const b = makeProject("p2", { name: "Beta", createdAt: "2026-01-02T00:00:00.000Z" });
    const a = makeProject("p1", { name: "Alpha", createdAt: "2026-01-01T00:00:00.000Z" });
    assert.equal(registry.register(b), b);
    assert.equal(registry.register(a), a);
    assert.equal(registry.has("p1"), true);
    assert.equal(registry.findById("p1"), a);
    assert.equal(registry.findById("missing"), undefined);
    assert.equal(registry.get("p2"), b);
    assert.deepEqual(registry.list().map((project) => project.id), ["p1", "p2"]);
    assert.throws(() => registry.register(makeProject("p1")), code("PROJECT_DUPLICATE"));
    assert.throws(() => registry.get("missing"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => registry.get(""), code("PROJECT_INVALID_OPTION"));
    const removed = registry.unregister("p1");
    assert.equal(removed.id, "p1");
    assert.equal(registry.has("p1"), false);
    assert.throws(() => registry.unregister("p1"), code("PROJECT_NOT_FOUND"));
    assert.throws(() => registry.update(makeProject("p1")), code("PROJECT_NOT_FOUND"));
  });

  it("searches by name with status and type filters", () => {
    const registry = new ProjectRegistry();
    registry.register(makeProject("p1", { name: "Website Redesign", type: "web", status: "open", createdAt: "2026-01-01T00:00:00.000Z" }));
    registry.register(makeProject("p2", { name: "Website Backend", type: "web", status: "closed", createdAt: "2026-01-02T00:00:00.000Z" }));
    registry.register(makeProject("p3", { name: "Mobile App", type: "mobile", status: "archived", createdAt: "2026-01-03T00:00:00.000Z" }));
    assert.deepEqual(registry.searchByName("website").map((project) => project.id), ["p1", "p2"]);
    assert.deepEqual(registry.searchByName("WEB", { status: "open" }).map((project) => project.id), ["p1"]);
    assert.deepEqual(registry.searchByName("", { type: "mobile" }).map((project) => project.id), ["p3"]);
    assert.deepEqual(registry.searchByName("website", { type: "web", status: "closed" }).map((project) => project.id), ["p2"]);
    assert.deepEqual(registry.searchByName("   ").map((project) => project.id), ["p1", "p2", "p3"]);
    assert.deepEqual(registry.searchByName("app").map((project) => project.id), ["p3"]);
    assert.throws(() => registry.searchByName(5 as never), code("PROJECT_INVALID_OPTION"));
    assert.throws(() => registry.searchByName("x", { status: "bad" as never }), code("PROJECT_INVALID_OPTION"));
  });

  it("detects missing directories with a checker callback", () => {
    const registry = new ProjectRegistry();
    registry.register(makeProject("p1", { directory: "one" }));
    registry.register(makeProject("p2", { directory: "two" }));
    assert.deepEqual(registry.detectMissingDirectories(() => true), []);
    assert.deepEqual(registry.detectMissingDirectories((directory) => directory === "one").map((project) => project.id), ["p2"]);
    assert.throws(() => registry.detectMissingDirectories(null as never), code("PROJECT_INVALID_OPTION"));
  });

  it("uses a project store for persistence", () => {
    const saved: Project[] = [];
    const removed: string[] = [];
    const store: ProjectStore = {
      loadAll: () => [makeProject("loaded", { name: "Loaded" })],
      save: (project) => {
        saved.push(project);
      },
      remove: (id) => {
        removed.push(id);
      },
    };
    const registry = createProjectRegistry(store);
    assert.equal(registry.get("loaded").name, "Loaded");
    const project = makeProject("p1");
    registry.register(project);
    assert.deepEqual(saved, [project]);
    const updated = { ...project, name: "Updated" };
    registry.update(updated);
    assert.deepEqual(saved, [project, updated]);
    assert.equal(registry.get("p1").name, "Updated");
    registry.unregister("p1");
    assert.deepEqual(removed, ["p1"]);
    assert.equal(registry.findById("p1"), undefined);
    const memory = new InMemoryProjectStore();
    memory.save(project);
    assert.deepEqual(memory.loadAll(), [project]);
    memory.remove("p1");
    assert.deepEqual(memory.loadAll(), []);
  });
});
