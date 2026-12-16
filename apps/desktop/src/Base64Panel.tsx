import { useState } from "react";

export function Base64Panel() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Base64</h3>
      <textarea value={input} onChange={(e) => setInput(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <div style={{ display: "flex", gap: 6 }}>
        <button onClick={() => { try { setOutput(btoa(input)); } catch { setOutput("Error"); } }} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Encode</button>
        <button onClick={() => { try { setOutput(atob(input)); } catch { setOutput("Error"); } }} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Decode</button>
      </div>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{output}</pre>
    </div>
  );
}
