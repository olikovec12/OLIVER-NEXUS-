# Task planning (Task 22)

`createTaskPlanner({ manager })` asks the AI manager for a structured plan and
checks it before use.

```ts
const planner = createTaskPlanner({ manager: ai });
const { plan, ordered } = await planner.plan("Back up the project and remove temp files");
```

The model receives a fixed system prompt that asks for JSON only:

```json
{
  "goal": "string",
  "steps": [
    {
      "id": "lowercase-id",
      "title": "string",
      "description": "string",
      "dependsOn": ["other-step-id"],
      "connector": "cloud | null",
      "operation": "uploadFile | null",
      "destructive": false
    }
  ],
  "notes": ["string"]
}
```

`parseTaskPlan(raw)` validates the reply. `orderTasks(plan)` returns the steps
in dependency order and keeps the original order for steps without
dependencies.

## Rules

- Step ids match `/^[a-z][a-z0-9-]*$/` and are unique.
- `dependsOn` may only reference other step ids.
- The dependency graph must not contain a cycle.
- `connector`, `operation` and `destructive` default to `null`, `null` and
  `false`.
- `plan(goal, { providerId?, context? })` passes optional context to the model.

## Errors

- `AI_INVALID_OPTION` — bad options, bad manager or empty goal.
- `AI_NOT_CONFIGURED` — no connected provider.
- `AI_RESPONSE_INVALID` — the reply is not JSON or has wrong types.
- `AI_PLAN_FAILED` — empty plan, bad id, duplicate id, unknown dependency,
  self-dependency, cycle or invalid plan object.

A plan is data only. No connector is called. Steps marked `destructive` still
need confirmation from the security layer before execution.
