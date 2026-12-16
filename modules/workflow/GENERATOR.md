# Workflow generator (Task 23)

`generateWorkflow(plan, { name?, description? })` turns a `TaskPlan` from the
AI engine into a workflow draft. It calls no model and no connector.

```ts
const draft = generateWorkflow(plan, { description: "Nightly backup" });
```

## Output

```ts
interface WorkflowDraft {
  name: string;          // options.name, or plan.goal
  description: string;   // options.description, or ""
  goal: string;          // plan.goal
  blocks: WorkflowBlockDraft[];
  edges: WorkflowEdge[]; // { from: dependencyId, to: stepId }
}
```

Every plan step becomes one task block:

```ts
{ id: step.id, type: "task", label: step.title,
  config: { taskId, connector, operation, description, destructive } }
```

## Rules

- Blocks are in dependency order (`orderTasks` from the AI engine keeps the
  original order for independent steps).
- The draft has one edge per unique dependency pair.
- `name` must be non-empty when given. `description` must be a string.
- The input plan is not changed.

## Errors

- `WF_INVALID_OPTION` — bad options, empty `name` or non-string `description`.
- `WF_PLAN_INVALID` — bad plan object, missing goal, bad step fields, bad or
  duplicate step id, unknown dependency, self-dependency or cycle.

Block `config.destructive` is only a marker. Destructive steps still need
confirmation from the security layer before execution.
