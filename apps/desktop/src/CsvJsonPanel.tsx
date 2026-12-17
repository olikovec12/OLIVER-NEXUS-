import { useState } from "react";

export function CsvJsonPanel() {
  const [csv, setCsv] = useState("");
  const [out, setOut] = useState("");

  function run() {
    const lines = csv.trim().split("\n").filter(Boolean);
    if (lines.length === 0) { setOut(""); return; }
    const headers = lines[0].split(",").map((h) => h.trim());
    const rows = lines.slice(1).map((line) => {
      const vals = line.split(",");
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { obj[h] = (vals[i] ?? "").trim(); });
      return obj;
    });
    setOut(JSON.stringify(rows, null, 2));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>CSV to JSON</h3>
      <textarea value={csv} onChange={(e) => setCsv(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 100 }} />
      <button onClick={run} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Convert</button>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{out}</pre>
    </div>
  );
}
