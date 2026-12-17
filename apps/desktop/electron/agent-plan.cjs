const canonical = require("./canonical.cjs");

function stripCodeFences(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const firstLineEnd = trimmed.indexOf("\n");
  if (firstLineEnd === -1) return trimmed;
  const body = trimmed.slice(firstLineEnd + 1);
  return body.endsWith("```") ? body.slice(0, -3).trim() : body.trim();
}

function parseAgentPlan(raw, fallbackGoal) {
  let working = raw;
  try {
    const text = stripCodeFences(raw);
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (typeof parsed.goal !== "string" || parsed.goal.trim().length === 0) {
        parsed.goal = String(fallbackGoal || "").trim() || "Untitled goal";
        working = JSON.stringify(parsed);
      }
    }
  } catch (error) {
  }
  const plan = canonical.parseTaskPlan(working);
  const ordered = canonical.orderTasks(plan);
  return { goal: plan.goal, steps: plan.steps, ordered, notes: [...plan.notes] };
}

module.exports = { parseAgentPlan };