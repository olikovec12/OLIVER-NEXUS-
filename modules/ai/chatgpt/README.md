# ChatGPT integration (Task 17)

`createChatGPTProvider()` talks to the real OpenAI Chat Completions API with
the built-in `fetch`. It lists models and sends chat requests.

```ts
import { createChatGPTProvider } from "./index.ts";

const chatgpt = createChatGPTProvider({
  apiKey: process.env.OPENAI_API_KEY, // never hard-code keys
  model: "gpt-4o-mini",
});
await chatgpt.connect();
const reply = await chatgpt.chat({
  system: "You are a helpful assistant.",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(reply.content);
```

## Options

`apiKey` (or `OPENAI_API_KEY`), `model` (or `OPENAI_MODEL`, default
`gpt-4o-mini`), `baseUrl` (default `https://api.openai.com/v1`),
`organization` (sent as `OpenAI-Organization`), `fetchImpl` (for tests),
`timeoutMs`, `logger`.

## Methods

| Method | Result |
| --- | --- |
| `connect()` | Checks the key with `GET /models` and marks the provider connected. |
| `disconnect()` | Marks the provider disconnected. |
| `isConnected()` | Connection flag. |
| `listModels()` | Sorted model ids from `GET /models`. |
| `chat(request)` | `{ provider, model, content, finishReason, usage }` from `POST /chat/completions`. |

`chat` accepts `messages` (required, roles `system`, `user`, `assistant`),
`system`, `model`, `temperature` (0 to 2) and `maxTokens` (positive integer).

## Security and errors

- The key is read from the option or `OPENAI_API_KEY`. It is sent only in the
  `Authorization` header and never logged or placed in errors.
- Missing key: `AI_NOT_CONFIGURED`. Invalid options or messages:
  `AI_INVALID_OPTION`.
- Status 401 or 403: `AI_AUTHENTICATION_FAILED`. Status 429: `AI_RATE_LIMITED`.
  Other non-2xx status: `AI_REQUEST_FAILED` with `status` and a short snippet.
- Network failures: `AI_REQUEST_FAILED` with the cause. Invalid JSON or a
  response without message content: `AI_RESPONSE_INVALID`.
- The provider only sends text requests. It has no access to local files or
  the machine.
