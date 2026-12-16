export { generateWorkflow } from "./generator.ts";
export type {
  GenerateWorkflowOptions,
  WorkflowBlockDraft,
  WorkflowBlockDraftConfig,
  WorkflowDraft,
  WorkflowEdge,
} from "./generator.ts";
export {
  BUILTIN_BLOCKS,
  BlockRegistryImpl,
  createBlockRegistry,
  validateVisualBlock,
} from "./blocks.ts";
export type {
  BlockDefinition,
  BlockPort,
  BlockPortType,
  BlockRegistryOptions,
  BlockType,
  VisualBlock,
} from "./blocks.ts";
export { ConnectionManager, createConnectionManager } from "./connections.ts";
export type {
  BlockConnection,
  ConnectionEndpoint,
  ConnectionManagerOptions,
} from "./connections.ts";
