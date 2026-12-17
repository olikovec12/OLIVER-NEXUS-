import { useState } from "react";

const FACTORS: Record<string, number> = { m: 1, km: 1000, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048, mi: 1609.34 };

export function UnitConverterPanel() {
  const [value, setValue] = useState("1");
  const [from, setFrom] = useState("m");
  const [to, setTo] = useState("ft");
  const result = (Number(value) * FACTORS[from]) / FACTORS[to];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Unit Converter (Length)</h3>
      <div style={{ display: "flex", gap: 6 }}>
        <input value={value} onChange={(e) => setValue(e.target.value)} style={{ width: 100, padding: 6 }} />
        <select value={from} onChange={(e) => setFrom(e.target.value)} style={{ padding: 6 }}>
          {Object.keys(FACTORS).map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <span>→</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} style={{ padding: 6 }}>
          {Object.keys(FACTORS).map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>{isNaN(result) ? "—" : result}</div>
    </div>
  );
}
