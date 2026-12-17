import { useState } from "react";

const PRESETS = ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#8b5cf6", "#ec4899", "#111827", "#6b7280"];

export function ColorPalettePanel() {
  const [color, setColor] = useState("#3b82f6");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Color Palette</h3>
      <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      <div style={{ fontSize: 14, fontFamily: "monospace" }}>{color}</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {PRESETS.map((c) => (
          <button key={c} onClick={() => setColor(c)} style={{ width: 28, height: 28, borderRadius: 6, border: "1px solid #ddd", background: c, cursor: "pointer" }} />
        ))}
      </div>
      <div style={{ width: "100%", height: 60, borderRadius: 8, background: color }} />
    </div>
  );
}
