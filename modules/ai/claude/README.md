# Claude integration (Task 18)

`createClaudeProvider()` talks to the real Anthropic Messages API with the
built-in `fetch`. It lists models and sends chat requests.

```ts
import { createClaudeProvider } from "./index.ts";

const claude = createClaudeProvider({
  apiKey: process.env.ANTHROPIC_API_KEY, // never hard-code keys
  model: "claude-sonnet-4-5",
});
await claude.connect();
const reply = await claude.chat({
  system: "You are a helpful assistant.",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(reply.content);
```

## Options

`apiKey` (or `ANTHROPIC_API_KEY`), `model` (or `ANTHROPIC_MODEL`, default
`claude-sonnet-4-5`), `baseUrl` (default `https://api.anthropic.com`),
`apiVersion` (sent as `anthropic-version`, default `2023-06-01`), `fetchImpl`
(for tests), `timeoutMs`, `logger`.

## Methods

| Method | Result |
| --- | --- |
| `connect()` | Checks the key with `GET /v1/models` and marks the provider connected. |
| `disconnect()` | Marks the provider disconnected. |
| `isConnected()` | Connection flag. |
| `listModels()` | Sorted model ids from `GET /v1/models`. |
| `chat(request)` | `{ provider, model, content, finishReason, usage }` from `POST /v1/messages`. |

`chat` accepts `messages` (required, roles `system`, `user`, `assistant`),
`system`, `model`, `temperature` (0 to 1) and `maxTokens` (positive integer,
default 1024). System content is sent in the top-level `system` field.

## Security and errors

- The key is read from the option or `ANTHROPIC_API_KEY`. It is sent only in
  the `x-api-key` header and never logged or placed in errors.
- Missing key: `AI_NOT_CONFIGURED`. Invalid options or messages:
  `AI_INVALID_OPTION`.
- Status 401 or 403: `AI_AUTHENTICATION_FAILED`. Status 429: `AI_RATE_LIMITED`.
  Other non-2xx status: `AI_REQUEST_FAILED` with `status` and a short snippet.
- Network failures: `AI_REQUEST_FAILED` with the cause. Invalid JSON or a
  response without text content: `AI_RESPONSE_INVALID`.
- The provider only sends text requests. It has no access to local files or
  the machine.
