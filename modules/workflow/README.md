# modules/workflow/

The Workflow Engine.

- `generator.ts` — workflow generation from a task plan (Task 23), see
  `GENERATOR.md`. `generateWorkflow(plan, options?)` turns the steps of a
  `TaskPlan` into task blocks in dependency order and adds one edge per
  dependency.
- `blocks.ts` — visual block types and the block registry (Task 24), see
  `BLOCKS.md`. Built-in blocks: `start`, `task`, `condition`, `end`.
- `connections.ts` — blocks and port connections with validation (Task 25),
  see `CONNECTIONS.md`. `createConnectionManager()` checks ports, port types,
  duplicates and cycles.

Planned in later tasks: execution, error recovery, history and autosave.
