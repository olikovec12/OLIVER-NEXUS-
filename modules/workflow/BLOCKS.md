# Visual blocks (Task 24)

`blocks.ts` defines the block types available on the workflow canvas and the
registry that stores them.

## Built-in blocks (`BUILTIN_BLOCKS`)

| Type        | Inputs             | Outputs                    |
| ----------- | ------------------ | -------------------------- |
| `start`     | —                  | `next` (control)           |
| `task`      | `in` (control)     | `next` (control), `result` (data) |
| `condition` | `in` (control)     | `true` (control), `false` (control) |
| `end`       | `in` (control)     | —                          |

Each definition has `type`, `label`, `description`, `inputs` and `outputs`.
Each port has `id`, `type` (`control` or `data`) and `label`.

## Registry

```ts
const registry = createBlockRegistry(); // loads BUILTIN_BLOCKS
registry.register({ type: "delay", label: "Delay", description: "Wait",
  inputs: [{ id: "in", type: "control", label: "In" }],
  outputs: [{ id: "next", type: "control", label: "Next" }] });
registry.has("task");   // true
registry.get("task");   // BlockDefinition
registry.list();        // definitions in insertion order
```

`createBlockRegistry({ blocks })` replaces the default list. Use `blocks: []`
for an empty registry.

## Visual blocks

```ts
const block = validateVisualBlock({
  id: "backup", type: "task", label: "Back up",
  config: { connector: "cloud" }, position: { x: 120, y: 80 },
});
```

Rules: `id` matches `/^[A-Za-z][A-Za-z0-9_-]*$/`, `type` is registered,
`label` is non-empty, `config` is an object and `position.x` / `position.y`
are finite numbers. `validateVisualBlock` returns a frozen copy.

## Errors

- `WF_INVALID_OPTION` — bad registry options or non-array `blocks`.
- `WF_BLOCK_INVALID` — bad definition, duplicate port, port id used on both
  sides, or bad visual block fields.
- `WF_DUPLICATE` — block type registered twice.
- `WF_BLOCK_UNKNOWN` — `get` or validation used an unregistered type.
