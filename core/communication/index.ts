export { CommunicationManager, createCommunicationManager } from "./communication-manager.ts";
export type { CommunicationManagerOptions } from "./communication-manager.ts";

export { ChannelManager } from "./channels.ts";
export type { ChannelBroadcastResult, ChannelInfo, ChannelManagerOptions, ChannelOptions } from "./channels.ts";

export { MESSAGE_TYPES } from "./types.ts";
export type {
  BroadcastInput,
  CommunicationHandle,
  CommunicationPermissions,
  ErrorResponsePayload,
  MessageHandler,
  MessageMetadata,
  MessageType,
  NexusMessage,
  ParticipantInfo,
  ParticipantRegistration,
  RequestInput,
  RequestOptions,
  SendMessageInput,
  SendResult,
  Unsubscribe,
} from "./types.ts";

export {
  assertMessageStructure,
  assertParticipantId,
  CHANNEL_NAME_PATTERN,
  ENTITY_ID_PATTERN,
  isValidChannelName,
  isValidCorrelationId,
  isValidMessageType,
  isValidParticipantId,
  MESSAGE_ID_PATTERN,
  validateMessage,
} from "./validation.ts";
