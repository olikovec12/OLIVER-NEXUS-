# AI manager (Task 19)

`createAIManager()` keeps the registered AI providers (ChatGPT, Claude or any
custom `AIProvider`) and routes chat requests to them.

```ts
import { createAIManager, createChatGPTProvider, createClaudeProvider } from "./index.ts";

const ai = createAIManager({ logger });
ai.register(createChatGPTProvider({ apiKey: process.env.OPENAI_API_KEY }));
ai.register(createClaudeProvider({ apiKey: process.env.ANTHROPIC_API_KEY }));
await ai.connect("chatgpt");
const reply = await ai.chat({ messages: [{ role: "user", content: "Hello" }] });
const claudeReply = await ai.chat({ messages: [{ role: "user", content: "Hello" }] }, "claude");
```

## Methods

| Method | Result |
| --- | --- |
| `register(provider)` | Registers a provider. Returns `{ id, defaultModel, connected }`. |
| `unregister(id)` | Disconnects and removes a provider. |
| `has(id)`, `get(id)`, `list()` | Registry queries. `list()` returns providers sorted by id. |
| `connect(id)`, `disconnect(id)` | Lifecycle of one provider. |
| `connectAll()` | Connects every provider that is not connected. Returns new ids. |
| `disconnectAll()` | Disconnects every connected provider. |
| `listModels(id?)` | `{ provider, models }`. Uses the first connected provider when `id` is omitted. |
| `chat(request, providerId?)` | Sends a chat request to the given provider or to the first connected provider in id order. |

## Errors

- `AI_INVALID_OPTION` — bad manager options, bad id, or `disconnect` of a
  provider that is not connected.
- `AI_INVALID_PROVIDER` — provider object without a valid id, defaultModel or
  methods (`connect`, `disconnect`, `isConnected`, `listModels`, `chat`).
- `AI_PROVIDER_DUPLICATE` — provider id already registered.
- `AI_PROVIDER_NOT_FOUND` — unknown provider id.
- `AI_NOT_CONFIGURED` — no connected provider, or the selected provider is not
  connected.
- Provider errors (authentication, rate limit, request failure) pass through
  unchanged.

## Events and side effects

The manager only calls provider methods. It does not touch the file system or
the machine. Destructive actions are not part of this layer; they must be
confirmed by the security layer in higher layers.
