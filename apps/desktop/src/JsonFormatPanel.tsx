import { useState } from "react";

export function JsonFormatPanel() {
  const [input, setInput] = useState("");
  const [out, setOut] = useState("");
  const [err, setErr] = useState("");

  function run() {
    try {
      const parsed = JSON.parse(input);
      setOut(JSON.stringify(parsed, null, 2));
      setErr("");
    } catch (e) {
      setErr(String(e));
      setOut("");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>JSON Formatter</h3>
      <textarea value={input} onChange={(e) => setInput(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 100 }} />
      <button onClick={run} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Format</button>
      {err && <div style={{ color: "red" }}>{err}</div>}
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{out}</pre>
    </div>
  );
}
