import { useState } from "react";

export function JsonViewerPanel() {
  const [input, setInput] = useState('{\n  "hello": "world",\n  "n": 42\n}');
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");

  function format() {
    try {
      const obj = JSON.parse(input);
      setOutput(JSON.stringify(obj, null, 2));
      setError("");
    } catch (e) {
      setError(String(e));
      setOutput("");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>JSON Viewer</h3>
      <textarea value={input} onChange={(e) => setInput(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", fontFamily: "monospace", minHeight: 120 }} />
      <button onClick={format} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Format</button>
      {error && <div style={{ color: "#c00" }}>{error}</div>}
      {output && <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{output}</pre>}
    </div>
  );
}
