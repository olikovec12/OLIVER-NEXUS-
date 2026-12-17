import { useState } from "react";

export function UrlEncodePanel() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>URL Encode/Decode</h3>
      <textarea value={input} onChange={(e) => setInput(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <div style={{ display: "flex", gap: 6 }}>
        <button onClick={() => setOutput(encodeURIComponent(input))} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Encode</button>
        <button onClick={() => { try { setOutput(decodeURIComponent(input)); } catch { setOutput("Error"); } }} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Decode</button>
      </div>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{output}</pre>
    </div>
  );
}
