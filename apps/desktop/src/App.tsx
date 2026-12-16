import { useState } from "react";

type Panel = "chat" | "workflow" | "projects" | "settings";
type Message = { id: number; role: "user" | "assistant"; text: string };

const PANELS: { id: Panel; label: string }[] = [
  { id: "chat", label: "AI Chat" },
  { id: "workflow", label: "Workflow Studio" },
  { id: "projects", label: "Projects" },
  { id: "settings", label: "Settings" },
];

const MODELS = ["gpt-4o", "claude-sonnet", "local-ollama"];

export function App() {
  const [panel, setPanel] = useState<Panel>("chat");
  const [input, setInput] = useState("");
  const [model, setModel] = useState(MODELS[0]);
  const [messages, setMessages] = useState<Message[]>([
    { id: 1, role: "assistant", text: "Hello. Describe what you want to build." },
  ]);

  function send() {
    const text = input.trim();
    if (text.length === 0) return;
    const nextId = messages.length + 1;
    setMessages((current) => [...current, { id: nextId, role: "user", text }]);
    setInput("");
    window.setTimeout(() => {
      setMessages((current) => [
        ...current,
        { id: current.length + 1, role: "assistant", text: `Received: ${text}` },
      ]);
    }, 200);
  }

  return (
    <div style={{ display: "flex", height: "100vh", fontFamily: "system-ui, sans-serif" }}>
      <aside style={{ width: 220, borderRight: "1px solid #ddd", padding: 12 }}>
        <h2 style={{ marginTop: 0 }}>OLIVER NEXUS</h2>
        <nav style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {PANELS.map((item) => (
            <button
              key={item.id}
              onClick={() => setPanel(item.id)}
              style={{
                textAlign: "left",
                padding: "8px 10px",
                border: "none",
                borderRadius: 6,
                background: panel === item.id ? "#111" : "transparent",
                color: panel === item.id ? "#fff" : "#111",
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </aside>
      <main style={{ flex: 1, display: "flex", flexDirection: "column" }}>
        <header style={{ padding: 16, borderBottom: "1px solid #ddd", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>{PANELS.find((item) => item.id === panel)?.label}</strong>
          {panel === "chat" && (
            <select value={model} onChange={(event) => setModel(event.target.value)} style={{ padding: 6, borderRadius: 6 }}>
              {MODELS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          )}
        </header>
        <section style={{ flex: 1, padding: 16, overflow: "auto" }}>
          {panel === "chat" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {messages.map((message) => (
                <div
                  key={message.id}
                  style={{
                    alignSelf: message.role === "user" ? "flex-end" : "flex-start",
                    maxWidth: "70%",
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: message.role === "user" ? "#111" : "#f2f2f2",
                    color: message.role === "user" ? "#fff" : "#111",
                  }}
                >
                  {message.text}
                </div>
              ))}
            </div>
          )}
          {panel === "workflow" && <p>Workflow Studio placeholder.</p>}
          {panel === "projects" && <p>Project manager placeholder.</p>}
          {panel === "settings" && <p>Settings placeholder.</p>}
        </section>
        {panel === "chat" && (
          <footer style={{ padding: 16, borderTop: "1px solid #ddd", display: "flex", gap: 8 }}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") send();
              }}
              placeholder="Describe what you want to build..."
              style={{ flex: 1, padding: 10, borderRadius: 8, border: "1px solid #ddd" }}
            />
            <button onClick={send} style={{ padding: "10px 16px", borderRadius: 8, border: "none", background: "#111", color: "#fff" }}>
              Send
            </button>
          </footer>
        )}
      </main>
    </div>
  );
}
