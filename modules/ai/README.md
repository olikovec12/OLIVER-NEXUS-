# modules/ai/

The AI Engine. Shared provider types live in `types.ts` (`AIProvider`,
`AIChatRequest`, `AIChatResponse`, `normalizeMessages`).

Implemented integrations:

- `chatgpt/` — OpenAI Chat Completions API (Task 17).
- `claude/` — Anthropic Messages API (Task 18).
- `manager.ts` — AI manager registry and routing (Task 19), see `MANAGER.md`.
- `natural-language.ts` — natural-language requests (Task 20), see `NATURAL_LANGUAGE.md`.
- `model-selection.ts` — model selection (Task 21), see `MODEL_SELECTION.md`.
- `task-planning.ts` — task planning (Task 22), see `TASK_PLANNING.md`.

Planned in later tasks: workflow generation.

No provider has access to local files or the machine. Providers only send
requests to their HTTP APIs with keys from environment variables.
