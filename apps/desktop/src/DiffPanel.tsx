import { useState } from "react";

export function DiffPanel() {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [out, setOut] = useState("");

  function run() {
    const la = a.split("\n");
    const lb = b.split("\n");
    const sa = new Set(la);
    const sb = new Set(lb);
    const lines: string[] = [];
    for (const l of la) if (!sb.has(l)) lines.push("- " + l);
    for (const l of lb) if (!sa.has(l)) lines.push("+ " + l);
    setOut(lines.join("\n"));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Text Diff</h3>
      <textarea value={a} onChange={(e) => setA(e.target.value)} placeholder="A" style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <textarea value={b} onChange={(e) => setB(e.target.value)} placeholder="B" style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <button onClick={run} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Diff</button>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{out}</pre>
    </div>
  );
}
