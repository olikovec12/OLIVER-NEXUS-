// Shared agent plan parser used by the desktop host process.
// Single source of truth for parsing agent plans in the Electron app.
function parseAgentPlan(raw, fallbackGoal) {
  let text = String(raw || "").trim();
  if (text.startsWith("```")) {
    const first = text.indexOf("\n");
    if (first !== -1) {
      text = text.slice(first + 1);
      if (text.endsWith("```")) text = text.slice(0, -3);
      text = text.trim();
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Agent plan is not valid JSON: ${String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Agent plan must be an object");
  const goal = typeof parsed.goal === "string" && parsed.goal.trim().length > 0 ? parsed.goal.trim() : fallbackGoal;
  if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) throw new Error("Agent plan must contain steps");
  const steps = parsed.steps.map((step, index) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error(`Step ${index} must be an object`);
    const id = typeof step.id === "string" && step.id.trim().length > 0 ? step.id.trim() : `step-${index + 1}`;
    const title = typeof step.title === "string" && step.title.trim().length > 0 ? step.title.trim() : `Step ${index + 1}`;
    const description = typeof step.description === "string" ? step.description : "";
    const dependsOn = Array.isArray(step.dependsOn) ? step.dependsOn.filter((item) => typeof item === "string") : [];
    return { id, title, description, dependsOn, connector: step.connector ?? null, operation: step.operation ?? null, destructive: step.destructive === true };
  });
  const byId = new Map(steps.map((step) => [step.id, step]));
  for (const step of steps) {
    for (const dep of step.dependsOn) {
      if (!byId.has(dep)) throw new Error(`Step ${step.id} depends on unknown step ${dep}`);
    }
  }
  const ordered = [];
  const done = new Set();
  let remaining = [...steps];
  while (remaining.length > 0) {
    const ready = remaining.filter((step) => step.dependsOn.every((dep) => done.has(dep)));
    if (ready.length === 0) throw new Error("Agent plan contains a dependency cycle");
    for (const step of ready) {
      ordered.push(step);
      done.add(step.id);
    }
    remaining = remaining.filter((step) => !done.has(step.id));
  }
  return { goal, steps, ordered, notes: Array.isArray(parsed.notes) ? parsed.notes.filter((item) => typeof item === "string") : [] };
}

module.exports = { parseAgentPlan };
