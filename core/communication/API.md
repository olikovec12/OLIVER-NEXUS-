# Communication System API Reference

Complete reference for `core/communication/`. Every symbol below is exported from `core/communication/index.ts`.

## Functions

| Function | Returns | Description |
| --- | --- | --- |
| `createCommunicationManager(options?)` | `CommunicationManager` | Creates a communication manager. |
| `validateMessage(value)` | `NexusMessage` | Validates and returns a message. Throws `COMM_MESSAGE_INVALID`. |
| `assertMessageStructure(value)` | `void` | Asserts that a value is a valid `NexusMessage`. |
| `assertParticipantId(value)` | `void` | Asserts a valid participant id. |
| `isValidParticipantId(value)` | `boolean` | Checks the participant id format. |
| `isValidChannelName(value)` | `boolean` | Checks the channel name format. |
| `isValidMessageType(value)` | `boolean` | Checks the message type against `MESSAGE_TYPES`. |
| `isValidCorrelationId(value)` | `boolean` | Checks the correlation id format. |

## Constants

| Constant | Value / meaning |
| --- | --- |
| `MESSAGE_TYPES` | `["event", "request", "response", "error"]` |
| `CHANNEL_NAME_PATTERN` | `/^[a-z][a-z0-9._-]*$/` |
| `ENTITY_ID_PATTERN` | `/^[a-z][a-z0-9._-]*$/` |
| `MESSAGE_ID_PATTERN` | `/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/` |

## Types

### `NexusMessage<T = unknown>`

| Field | Type | Required |
| --- | --- | --- |
| `messageId` | `string` | yes |
| `senderId` | `string` | yes |
| `recipientId` | `string` | yes |
| `type` | `MessageType` | yes |
| `payload` | `T` | yes |
| `timestamp` | `string` (ISO 8601) | yes |
| `metadata` | `Readonly<Record<string, unknown>>` | yes |
| `correlationId` | `string` | no (always set on request, response and error messages) |

### Inputs

```ts
interface SendMessageInput<T = unknown> {
  type?: "event" | "response" | "error"; // default "event"
  recipientId: string;
  payload: T;
  metadata?: Readonly<Record<string, unknown>>;
  correlationId?: string;
}

interface RequestInput<T = unknown> {
  recipientId: string;
  payload: T;
  metadata?: Readonly<Record<string, unknown>>;
  correlationId?: string;
}

interface BroadcastInput<T = unknown> {
  payload: T;
  metadata?: Readonly<Record<string, unknown>>;
  correlationId?: string;
}

interface RequestOptions { timeoutMs?: number; }
```

### Registration and permissions

```ts
interface CommunicationPermissions {
  allowedRecipients?: readonly string[];
  allowedTypes?: readonly MessageType[];
  allowBroadcast?: boolean;        // default true
  allowedChannels?: readonly string[];
}

interface ParticipantRegistration {
  id: string;
  permissions?: CommunicationPermissions;
  handler?: MessageHandler;
  handlers?: readonly MessageHandler[];
}

type MessageHandler<T = unknown> = (message: NexusMessage<T>) => unknown;
```

### Results

```ts
interface SendResult {
  message: NexusMessage;
  delivered: number;
  errors: readonly NexusError[];
}

interface ChannelInfo {
  name: string;
  description?: string;
  ownerId?: string;
  subscribers: readonly string[];
}

interface ChannelBroadcastResult {
  delivered: number;
  errors: readonly NexusError[];
}

interface ParticipantInfo {
  id: string;
  permissions: Readonly<CommunicationPermissions>;
}
```

## `CommunicationManager`

### Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `logger` | `Logger` | new `Logger({ scope: "communication" })` | Logs lifecycle, delivery and errors. |
| `redactor` | `Redactor` | `createRedactor()` | Applied to payloads, metadata and error text. |
| `requestTimeoutMs` | `number` | `30000` | Default request timeout. |
| `clock` | `() => Date` | `() => new Date()` | Timestamp source. |
| `generateId` | `() => string` | `() => randomUUID()` | Id source for messages and correlations. |
| `channels` | `ChannelManager` | new `ChannelManager` | Channel backend. |
| `onHandlerError` | `(error, message) => void` | none | Called for every failing message handler. |

### Properties

| Member | Type | Description |
| --- | --- | --- |
| `channels` | `ChannelManager` | Channel backend. |
| `pendingRequestCount` | `number` | Pending requests (getter). |

### Participant methods

| Method | Returns | Errors |
| --- | --- | --- |
| `registerParticipant(registration \| id)` | `CommunicationHandle` | `COMM_PARTICIPANT_INVALID`, `COMM_PARTICIPANT_DUPLICATE` |
| `unregisterParticipant(id)` | `void` | `COMM_PARTICIPANT_INVALID`, `COMM_PARTICIPANT_NOT_FOUND` |
| `hasParticipant(id)` | `boolean` | none |
| `listParticipants()` | `string[]` | none |
| `getParticipant(id)` | `ParticipantInfo \| undefined` | none |
| `handle(id)` | `CommunicationHandle` | `COMM_PARTICIPANT_INVALID`, `COMM_PARTICIPANT_NOT_FOUND` |
| `onMessage(id, handler)` | `Unsubscribe` | `COMM_PARTICIPANT_NOT_FOUND`, `COMM_MESSAGE_INVALID` |

### Messaging methods

| Method | Returns | Description |
| --- | --- | --- |
| `send(senderId, input)` | `Promise<SendResult>` | Sends an event (or a valid response/error message). |
| `request<T>(senderId, input, options?)` | `Promise<NexusMessage<T>>` | Sends a request and waits for the matched response. |
| `cancelRequest(correlationId)` | `boolean` | Rejects a pending request with `COMM_REQUEST_CANCELLED`. |
| `subscribe(participantId, channel, handler)` | `Unsubscribe` | Subscribes a participant to a channel. |
| `unsubscribe(participantId, channel, handler?)` | `boolean` | Removes one handler, or all handlers of the participant. |
| `broadcast(senderId, channel, input)` | `Promise<SendResult>` | Sends an event to every subscriber of the channel. |
| `createChannel(name, creatorId?)` | `ChannelInfo` | Creates a channel, optionally owned by `creatorId`. |
| `deleteChannel(name, requesterId?)` | `void` | Deletes a channel. With an owner, only the owner may delete it. |
| `hasChannel(name)` | `boolean` | Checks channel existence. |
| `getChannel(name)` | `ChannelInfo \| undefined` | Returns channel information. |
| `listChannels()` | `ChannelInfo[]` | Lists all channels. |

### `CommunicationHandle`

A handle binds the sender identity to one registered participant.

| Member | Description |
| --- | --- |
| `id` | Participant id. |
| `send(input)` | Calls `manager.send(id, input)`. |
| `request(input, options?)` | Calls `manager.request(id, input, options)`. |
| `broadcast(channel, input)` | Calls `manager.broadcast(id, channel, input)`. |
| `onMessage(handler)` | Calls `manager.onMessage(id, handler)`. |
| `subscribe(channel, handler)` | Calls `manager.subscribe(id, channel, handler)`. |
| `unsubscribe(channel, handler?)` | Calls `manager.unsubscribe(id, channel, handler)`. |

## `ChannelManager`

Options: `onSubscriberError?(error, channel, subscriberId)` and `redactor?`.

| Method | Returns | Errors |
| --- | --- | --- |
| `createChannel(name, options?)` | `ChannelInfo` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_DUPLICATE`, `COMM_PARTICIPANT_INVALID` |
| `deleteChannel(name)` | `void` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_NOT_FOUND` |
| `hasChannel(name)` | `boolean` | none |
| `getChannel(name)` | `ChannelInfo \| undefined` | none |
| `listChannels()` | `ChannelInfo[]` | none |
| `subscribe(channel, subscriberId, handler)` | `Unsubscribe` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_NOT_FOUND`, `COMM_PARTICIPANT_INVALID` |
| `unsubscribe(channel, subscriberId, handler?)` | `boolean` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_NOT_FOUND`, `COMM_PARTICIPANT_INVALID` |
| `removeSubscriber(subscriberId)` | `number` | none |
| `subscriberCount(channel)` | `number` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_NOT_FOUND` |
| `subscribers(channel)` | `string[]` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_NOT_FOUND` |
| `broadcast(channel, message)` | `Promise<ChannelBroadcastResult>` | `COMM_CHANNEL_INVALID`, `COMM_CHANNEL_NOT_FOUND`, `COMM_MESSAGE_INVALID` |
| `clear()` | `void` | none |

Broadcast handler failures are returned as `COMM_DELIVERY_FAILED` errors with `details.channel`, `details.subscriberId`, `details.messageId` and `details.type`. Error text is passed through the redactor.

## Error responses

When a request handler throws, the responder sends:

```ts
{
  type: "error",
  correlationId: "<request correlation id>",
  payload: {
    code: "<NexusError code or COMM_REQUEST_REJECTED>",
    message: "<redacted error message>",
    details?: { ... } // NexusError details when available
  },
  metadata: { inReplyTo: "<request messageId>" }
}
```

The requester's promise rejects with `NexusError` code `COMM_REQUEST_REJECTED`. `details` contains `correlationId`, `requestMessageId`, `responderId` and `responderCode`; `cause` is a `NexusError` with the responder's code.

## Error codes

| Code | Meaning |
| --- | --- |
| `COMM_PARTICIPANT_INVALID` | Invalid registration, permissions or participant id. |
| `COMM_PARTICIPANT_DUPLICATE` | Participant id is already registered. |
| `COMM_PARTICIPANT_NOT_FOUND` | Participant is not registered or was unregistered during a request. |
| `COMM_MESSAGE_INVALID` | Missing or invalid input or message field. |
| `COMM_SENDER_UNKNOWN` | Sender is not registered. |
| `COMM_RECIPIENT_UNKNOWN` | Recipient is not registered. |
| `COMM_UNAUTHORIZED` | Permission rule blocks the action. |
| `COMM_SPOOFING` | Sender id mismatch or forged/misrouted response. |
| `COMM_NO_HANDLER` | Recipient has no message handler. |
| `COMM_DELIVERY_FAILED` | A message or channel handler threw. |
| `COMM_CHANNEL_INVALID` | Invalid channel name, option, subscriber or handler. |
| `COMM_CHANNEL_DUPLICATE` | Channel already exists. |
| `COMM_CHANNEL_NOT_FOUND` | Channel does not exist. |
| `COMM_REQUEST_TIMEOUT` | No response arrived before the timeout. |
| `COMM_REQUEST_REJECTED` | The responder returned an error response. |
| `COMM_REQUEST_CANCELLED` | The request was cancelled. |
| `COMM_RESPONSE_UNMATCHED` | No pending request matches the correlation id. |
| `COMM_CORRELATION_CONFLICT` | A pending request already uses this correlation id. |
| `COMM_INVALID_OPTION` | Invalid manager, channel or request option. |
