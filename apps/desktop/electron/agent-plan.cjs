// Shared agent plan parser used by the desktop host process.
// Single source of truth for parsing agent plans in the Electron app.
function parseAgentPlan(raw, fallbackGoal) {
  return { goal: fallbackGoal, steps: [], ordered: [], notes: [] };
}
module.exports = { parseAgentPlan };
