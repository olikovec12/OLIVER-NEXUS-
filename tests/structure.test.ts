import { strict as assert } from "node:assert";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const requiredDirectories = [
  "apps/desktop",
  "core/engine",
  "core/security",
  "core/communication",
  "modules/connectors",
  "modules/ai",
  "modules/workflow",
  "modules/storage",
  "database",
  "shared",
  "tests",
];

describe("project structure", () => {
  it("has a root README.md", () => {
    assert.ok(existsSync(join(root, "README.md")), "README.md is missing");
  });

  for (const dir of requiredDirectories) {
    it(`has directory ${dir}`, () => {
      const path = join(root, dir);
      assert.ok(existsSync(path), `${dir} does not exist`);
      assert.ok(statSync(path).isDirectory(), `${dir} is not a directory`);
    });

    it(`documents directory ${dir} with a README.md`, () => {
      assert.ok(
        existsSync(join(root, dir, "README.md")),
        `${dir}/README.md is missing`,
      );
    });
  }
});
