import { useState } from "react";

export function TimestampPanel() {
  const [ts, setTs] = useState(String(Math.floor(Date.now() / 1000)));
  const [date, setDate] = useState(new Date().toISOString());
  const d = new Date(Number(ts) * 1000);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Timestamp Converter</h3>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input value={ts} onChange={(e) => setTs(e.target.value)} style={{ flex: 1, padding: 6 }} />
        <span>unix (s)</span>
      </div>
      <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>{isNaN(d.getTime()) ? "—" : d.toISOString()}</div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input value={date} onChange={(e) => setDate(e.target.value)} style={{ flex: 1, padding: 6 }} />
        <button onClick={() => setTs(String(Math.floor(new Date(date).getTime() / 1000)))} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>To Unix</button>
      </div>
    </div>
  );
}
