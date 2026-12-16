# Natural-language requests (Task 20)

`createNaturalLanguageProcessor({ manager })` turns a natural-language request
into a structured `NaturalLanguageIntent` through the AI manager.

```ts
const processor = createNaturalLanguageProcessor({ manager: ai });
const { intent, provider, model } = await processor.interpret("Back up my project folder");
// intent = { goal, actions: [{ type, target, details }], constraints, requiresConfirmation }
```

The model receives a fixed system prompt that asks for JSON only. The reply is
parsed with `parseNaturalLanguageIntent(raw)`:

- code fences around the JSON are removed;
- `goal` must be a non-empty string;
- `actions` must be an array of `{ type, target?, details? }` objects;
- `constraints` defaults to `[]`, `requiresConfirmation` defaults to `false`.

`interpret(text, { providerId?, context? })` passes the optional context to the
model and uses the given provider, or the first connected provider.

## Errors

- `AI_INVALID_OPTION` — bad options, bad manager, or empty request text.
- `AI_NOT_CONFIGURED` — no connected provider.
- `AI_RESPONSE_INVALID` — the model reply is not valid JSON or has a bad shape.
- Provider errors pass through unchanged.

The processor only produces data. It never executes an action or touches the
machine. `requiresConfirmation` is a hint for higher layers; destructive
operations still need confirmation from the security layer.
