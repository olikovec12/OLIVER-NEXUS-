# Model selection (Task 21)

`createModelSelector({ manager, preferences? })` chooses a connected provider
and an available model for a request.

```ts
const selector = createModelSelector({
  manager: ai,
  preferences: [{ taskType: "planning", provider: "claude", model: "claude-sonnet-4-5" }],
});
const choice = await selector.select({ taskType: "planning" });
const reply = await selector.chat({ messages: [{ role: "user", content: "Hello" }] }, { taskType: "planning" });
```

Selection order in `select(request)`:

1. `providerId` and `model` — must be available, reason `"requested"`.
2. `providerId` only — the provider's default model or its first model, reason
   `"provider-default"`.
3. `model` only — the first connected provider that lists it, reason `"model"`.
4. `taskType` — first matching preference that is available, reason
   `"preference"`.
5. Otherwise — the first available model, reason `"default"`.

`listAvailable()` returns `{ provider, model }` pairs for all connected
providers. `chat(request, selection?)` selects a model and sends the chat
request with it.

## Errors

- `AI_INVALID_OPTION` — bad options, preferences or request fields.
- `AI_PROVIDER_NOT_FOUND` — unknown `providerId`.
- `AI_NOT_CONFIGURED` — no connected provider or the provider is not connected.
- `AI_MODEL_NOT_FOUND` — requested model or provider models are missing.
