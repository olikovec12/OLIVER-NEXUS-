export { AIManagerImpl, createAIManager, validateProvider } from "./manager.ts";
export type { AIManagerOptions, AIProviderInfo } from "./manager.ts";
export { normalizeMessages } from "./types.ts";
export type {
  AIChatMessage,
  AIChatRequest,
  AIChatResponse,
  AIChatRole,
  AIProvider,
  AIUsage,
} from "./types.ts";
export { ChatGPTProvider, createChatGPTProvider, DEFAULT_CHATGPT_MODEL } from "./chatgpt/index.ts";
export type { ChatGPTProviderOptions, OpenAIHttpResponse, OpenAIFetch } from "./chatgpt/index.ts";
export { ClaudeProvider, createClaudeProvider, DEFAULT_CLAUDE_MODEL } from "./claude/index.ts";
export type { AnthropicHttpResponse, AnthropicFetch, ClaudeProviderOptions } from "./claude/index.ts";
export {
  NaturalLanguageProcessorImpl,
  createNaturalLanguageProcessor,
  parseNaturalLanguageIntent,
} from "./natural-language.ts";
export type {
  NaturalLanguageAction,
  NaturalLanguageIntent,
  NaturalLanguageInterpretOptions,
  NaturalLanguageInterpretResult,
  NaturalLanguageProcessorOptions,
} from "./natural-language.ts";
export { ModelSelectorImpl, createModelSelector } from "./model-selection.ts";
export type {
  ModelPreference,
  ModelReference,
  ModelSelection,
  ModelSelectorOptions,
  SelectModelRequest,
} from "./model-selection.ts";
export { TaskPlannerImpl, createTaskPlanner, orderTasks, parseTaskPlan } from "./task-planning.ts";
export { AIAgentManagerImpl, createAIAgentManager } from "./agents.ts";
export type {
  AIAgent,
  AIAgentManagerOptions,
  AgentContext,
  AgentProgressEvent,
  AgentRunOptions,
  AgentRunResult,
  AgentStepResult,
} from "./agents.ts";
export type {
  PlannedTask,
  TaskPlan,
  TaskPlanOptions,
  TaskPlanResult,
  TaskPlannerOptions,
} from "./task-planning.ts";
