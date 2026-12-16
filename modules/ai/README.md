# modules/ai/

The AI Engine. Shared provider types live in `types.ts` (`AIProvider`,
`AIChatRequest`, `AIChatResponse`, `normalizeMessages`).

Implemented integrations:

- `chatgpt/` — OpenAI Chat Completions API (Task 17).
- `claude/` — Anthropic Messages API (Task 18).
- `manager.ts` — AI manager registry and routing (Task 19), see `MANAGER.md`.

Planned in later tasks: model selection, natural-language requests, task
planning and workflow generation.

No provider has access to local files or the machine. Providers only send
requests to their HTTP APIs with keys from environment variables.
