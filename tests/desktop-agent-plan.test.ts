import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { parseAgentPlan } = require(path.resolve(process.cwd(), "apps/desktop/electron/agent-plan.cjs"));

describe("desktop: agent plan parser", () => {
  it("parses a valid plan and orders steps by dependencies", () => {
    const raw = JSON.stringify({
      goal: "demo",
      steps: [
        { id: "b", title: "B", description: "", dependsOn: ["a"] },
        { id: "a", title: "A", description: "", dependsOn: [] },
      ],
      notes: ["n1"],
    });
    const plan = parseAgentPlan(raw, "fallback");
    assert.equal(plan.goal, "demo");
    assert.deepEqual(plan.ordered.map((s: any) => s.id), ["a", "b"]);
    assert.deepEqual(plan.notes, ["n1"]);
  });

  it("strips markdown fences", () => {
    const raw = "```json\n" + JSON.stringify({ goal: "g", steps: [{ id: "s1", title: "S1", description: "" }] }) + "\n```";
    const plan = parseAgentPlan(raw, "fallback");
    assert.equal(plan.ordered.length, 1);
  });

  it("rejects invalid plans", () => {
    assert.throws(() => parseAgentPlan("not json", "g"));
    assert.throws(() => parseAgentPlan(JSON.stringify({ steps: [] }), "g"));
    assert.throws(() => parseAgentPlan(JSON.stringify({ steps: [{ id: "a", dependsOn: ["missing"] }] }), "g"));
  });
});
