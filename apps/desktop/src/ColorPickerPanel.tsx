import { useState } from "react";

export function ColorPickerPanel() {
  const [hex, setHex] = useState("#3b82f6");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Color Picker</h3>
      <input type="color" value={hex} onChange={(e) => setHex(e.target.value)} />
      <input value={hex} onChange={(e) => setHex(e.target.value)} style={{ padding: 6 }} />
      <div style={{ width: 80, height: 80, background: hex, borderRadius: 8, border: "1px solid #ddd" }} />
    </div>
  );
}
