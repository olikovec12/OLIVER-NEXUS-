# modules/workflow/

The Workflow Engine.

- `generator.ts` — workflow generation from a task plan (Task 23), see
  `GENERATOR.md`. `generateWorkflow(plan, options?)` turns the steps of a
  `TaskPlan` into task blocks in dependency order and adds one edge per
  dependency.

Planned in later tasks:

- Visual blocks and the block registry (Task 24).
- Block connections and validation (Task 25).
- Execution, error recovery, history and autosave.
