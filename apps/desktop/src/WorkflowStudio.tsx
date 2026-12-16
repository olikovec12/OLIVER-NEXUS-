import { useEffect, useState } from "react";
import { getNexus } from "./nexus";

type NodeKind = "start" | "action" | "condition" | "end";
type Node = { id: number; kind: NodeKind; x: number; y: number; label: string };
type Edge = { from: number; to: number };

const KINDS: NodeKind[] = ["start", "action", "condition", "end"];

export function WorkflowStudio() {
  const [nodes, setNodes] = useState<Node[]>([
    { id: 1, kind: "start", x: 60, y: 60, label: "Start" },
  ]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [connectingFrom, setConnectingFrom] = useState<number | null>(null);
  const [workflowName, setWorkflowName] = useState("Untitled");
  const [savedWorkflows, setSavedWorkflows] = useState<{ id: string; name: string }[]>([]);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.workflows
      .list()
      .then(setSavedWorkflows)
      .catch(() => {});
  }, []);

  function addNode(kind: NodeKind) {
    const id = nodes.length === 0 ? 1 : Math.max(...nodes.map((n) => n.id)) + 1;
    setNodes((current) => [...current, { id, kind, x: 80 + current.length * 40, y: 80 + current.length * 40, label: kind }]);
  }

  function removeNode(id: number) {
    setNodes((current) => current.filter((n) => n.id !== id));
    setEdges((current) => current.filter((e) => e.from !== id && e.to !== id));
    if (selected === id) setSelected(null);
  }

  function startConnect(id: number) {
    setConnectingFrom(id);
  }

  function finishConnect(id: number) {
    if (connectingFrom === null || connectingFrom === id) {
      setConnectingFrom(null);
      return;
    }
    setEdges((current) => {
      if (current.some((e) => e.from === connectingFrom && e.to === id)) return current;
      return [...current, { from: connectingFrom, to: id }];
    });
    setConnectingFrom(null);
  }

  function moveNode(id: number, dx: number, dy: number) {
    setNodes((current) => current.map((n) => (n.id === id ? { ...n, x: n.x + dx, y: n.y + dy } : n)));
  }

  async function saveWorkflow() {
    const bridge = getNexus();
    if (bridge === null) {
      setStatus("Browser mode: not saved.");
      return;
    }
    try {
      const saved = await bridge.workflows.save({ name: workflowName, nodes, edges });
      setSavedWorkflows((current) => [...current, saved]);
      setStatus(`Saved: ${saved.name}`);
    } catch (error) {
      setStatus(`Save failed: ${String(error)}`);
    }
  }

  async function loadWorkflow(id: string) {
    const bridge = getNexus();
    if (bridge === null) return;
    try {
      const loaded = await bridge.workflows.load(id);
      setNodes(loaded.nodes as Node[]);
      setEdges(loaded.edges as Edge[]);
      setWorkflowName(loaded.name);
      setStatus(`Loaded: ${loaded.name}`);
    } catch (error) {
      setStatus(`Load failed: ${String(error)}`);
    }
  }

  return (
    <div style={{ display: "flex", height: "100%", gap: 12 }}>
      <div style={{ width: 180, display: "flex", flexDirection: "column", gap: 6 }}>
        <strong>Add node</strong>
        {KINDS.map((kind) => (
          <button key={kind} onClick={() => addNode(kind)} style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>
            {kind}
          </button>
        ))}
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 4 }}>
          <strong>Workflow</strong>
          <input value={workflowName} onChange={(e) => setWorkflowName(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid #ddd" }} />
          <button onClick={() => void saveWorkflow()} style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Save</button>
          <select onChange={(e) => { if (e.target.value) void loadWorkflow(e.target.value); }} style={{ padding: 6, borderRadius: 6, border: "1px solid #ddd" }}>
            <option value="">Load...</option>
            {savedWorkflows.map((w) => (<option key={w.id} value={w.id}>{w.name}</option>))}
          </select>
          {status && <div style={{ fontSize: 11, color: "#555" }}>{status}</div>}
        </div>
        <strong style={{ marginTop: 12 }}>Nodes</strong>
        {nodes.map((node) => (
          <div key={node.id} style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <button
              onClick={() => setSelected(node.id)}
              style={{ flex: 1, textAlign: "left", padding: "4px 6px", borderRadius: 4, border: selected === node.id ? "2px solid #111" : "1px solid #ddd", cursor: "pointer" }}
            >
              {node.id}: {node.label}
            </button>
            <button onClick={() => removeNode(node.id)} style={{ padding: "4px 6px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
              x
            </button>
          </div>
        ))}
        {selected !== null && (
          <div style={{ marginTop: 8, fontSize: 12, color: "#555" }}>
            Selected {selected}. Drag with arrow keys.
          </div>
        )}
      </div>
      <div style={{ flex: 1, position: "relative", border: "1px solid #ddd", borderRadius: 8, overflow: "hidden", background: "#fafafa" }}>
        <svg width="100%" height="100%" style={{ position: "absolute", inset: 0 }}>
          {edges.map((edge, index) => {
            const from = nodes.find((n) => n.id === edge.from);
            const to = nodes.find((n) => n.id === edge.to);
            if (from === undefined || to === undefined) return null;
            return (
              <line
                key={index}
                x1={from.x + 60}
                y1={from.y + 20}
                x2={to.x + 60}
                y2={to.y + 20}
                stroke="#888"
                strokeWidth={2}
                markerEnd="url(#arrow)"
              />
            );
          })}
          <defs>
            <marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto">
              <path d="M0,0 L0,6 L9,3 z" fill="#888" />
            </marker>
          </defs>
          {nodes.map((node) => (
            <g
              key={node.id}
              transform={`translate(${node.x}, ${node.y})`}
              onClick={() => (connectingFrom === null ? setSelected(node.id) : finishConnect(node.id))}
              onDoubleClick={() => startConnect(node.id)}
              style={{ cursor: "pointer" }}
            >
              <rect width={120} height={40} rx={8} fill={selected === node.id ? "#111" : "#fff"} stroke="#333" />
              <text x={60} y={24} textAnchor="middle" fill={selected === node.id ? "#fff" : "#111"} fontSize={12}>
                {node.label}
              </text>
            </g>
          ))}
        </svg>
        {connectingFrom !== null && (
          <div style={{ position: "absolute", top: 8, left: 8, background: "#fff", padding: 6, borderRadius: 6, border: "1px solid #ddd", fontSize: 12 }}>
            Connecting from node {connectingFrom}. Click a node to connect. Double-click to start.
          </div>
        )}
      </div>
      <div style={{ width: 160, display: "flex", flexDirection: "column", gap: 6 }}>
        <strong>Move selected</strong>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
          <span />
          <button onClick={() => selected !== null && moveNode(selected, 0, -20)} style={{ padding: 6, cursor: "pointer" }}>↑</button>
          <span />
          <button onClick={() => selected !== null && moveNode(selected, -20, 0)} style={{ padding: 6, cursor: "pointer" }}>←</button>
          <button onClick={() => selected !== null && moveNode(selected, 0, 20)} style={{ padding: 6, cursor: "pointer" }}>↓</button>
          <button onClick={() => selected !== null && moveNode(selected, 20, 0)} style={{ padding: 6, cursor: "pointer" }}>→</button>
        </div>
        <div style={{ marginTop: 12, fontSize: 12, color: "#555" }}>
          Nodes: {nodes.length} · Edges: {edges.length}
        </div>
      </div>
    </div>
  );
}
