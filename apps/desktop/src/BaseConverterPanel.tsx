import { useState } from "react";

export function BaseConverterPanel() {
  const [val, setVal] = useState("255");
  const n = Number(val);
  const ok = Number.isInteger(n) && n >= 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Number Base Converter</h3>
      <input value={val} onChange={(e) => setVal(e.target.value)} style={{ padding: 6 }} />
      {ok && (
        <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>
          Dec: {n} | Hex: {n.toString(16).toUpperCase()} | Bin: {n.toString(2)} | Oct: {n.toString(8)}
        </div>
      )}
    </div>
  );
}
