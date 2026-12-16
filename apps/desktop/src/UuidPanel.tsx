import { useState } from "react";

export function UuidPanel() {
  const [out, setOut] = useState("");
  function gen() {
    setOut(crypto.randomUUID());
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>UUID Generator</h3>
      <button onClick={gen} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Generate</button>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{out}</pre>
    </div>
  );
}
