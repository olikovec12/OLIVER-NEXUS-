import { useState } from "react";

export function JsonCsvPanel() {
  const [json, setJson] = useState("");
  const [out, setOut] = useState("");

  function run() {
    try {
      const rows = JSON.parse(json);
      if (!Array.isArray(rows) || rows.length === 0) { setOut(""); return; }
      const headers = Object.keys(rows[0]);
      const lines = [headers.join(",")];
      for (const r of rows) lines.push(headers.map((h) => r[h] ?? "").join(","));
      setOut(lines.join("\n"));
    } catch (e) {
      setOut(String(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>JSON to CSV</h3>
      <textarea value={json} onChange={(e) => setJson(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 100 }} />
      <button onClick={run} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Convert</button>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{out}</pre>
    </div>
  );
}
