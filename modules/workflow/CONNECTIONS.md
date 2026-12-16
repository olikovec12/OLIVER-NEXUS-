# Block connections (Task 25)

`createConnectionManager({ registry? })` keeps the blocks of one workflow and
the connections between their ports. It checks each connection before it is
stored.

```ts
const manager = createConnectionManager();
manager.addBlock({ id: "start", type: "start", label: "Start", config: {}, position: { x: 0, y: 0 } });
manager.addBlock({ id: "backup", type: "task", label: "Back up", config: {}, position: { x: 200, y: 0 } });
const edge = manager.connect(
  { blockId: "start", port: "next" },
  { blockId: "backup", port: "in" },
);
```

## Methods

- `addBlock(block)` — validates the block with the registry and stores it.
- `removeBlock(id)` — removes the block and all its connections.
- `hasBlock(id)`, `getBlock(id)`, `listBlocks()`.
- `connect(from, to)` — returns a new connection with an auto id (`conn-1`, ...).
- `disconnect(id)`, `get(id)`, `list()`.
- `connectionsFrom(blockId, port?)`, `connectionsTo(blockId, port?)`.

An output port may connect to more than one input (fan-out). Each exact
port-to-port pair exists at most once.

## Checks on `connect`

1. Endpoints must have non-empty string `blockId` and `port`.
2. Both blocks must exist.
3. `from.port` must be an output port, `to.port` an input port.
4. Both port types must match (`control` or `data`).
5. A block cannot connect to itself, and the new edge must not close a cycle
   in the directed block graph.
6. The exact connection must not already exist.

## Errors

- `WF_INVALID_OPTION` — bad manager options or bad registry.
- `WF_DUPLICATE` — block id already added, or connection already exists.
- `WF_NOT_FOUND` — unknown block in `removeBlock`/`getBlock`, unknown connection.
- `WF_BLOCK_UNKNOWN` — unknown block in `connect`, `connectionsFrom`, `connectionsTo`, or unknown block type.
- `WF_BLOCK_INVALID` — invalid visual block.
- `WF_CONNECTION_INVALID` — bad endpoint, missing port, or bad `port` filter.
- `WF_CONNECTION_TYPE_MISMATCH` — output and input port types differ.
- `WF_CYCLE_DETECTED` — self-connection or cycle.
