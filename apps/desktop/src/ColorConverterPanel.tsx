import { useState } from "react";

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.replace("#", "").match(/^([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

export function ColorConverterPanel() {
  const [hex, setHex] = useState("#ff0000");
  const rgb = hexToRgb(hex);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Color Converter</h3>
      <input value={hex} onChange={(e) => setHex(e.target.value)} style={{ padding: 6 }} />
      {rgb && <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>rgb({rgb.r}, {rgb.g}, {rgb.b})</div>}
      <div style={{ width: 60, height: 30, background: hex, border: "1px solid #ddd", borderRadius: 6 }} />
    </div>
  );
}
