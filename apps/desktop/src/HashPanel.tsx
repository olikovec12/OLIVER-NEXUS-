import { useState } from "react";

export function HashPanel() {
  const [input, setInput] = useState("");
  const [hash, setHash] = useState("");

  async function compute() {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
    setHash(hex);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>SHA-256 Hash</h3>
      <textarea value={input} onChange={(e) => setInput(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <button onClick={compute} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Hash</button>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto", wordBreak: "break-all" }}>{hash}</pre>
    </div>
  );
}
