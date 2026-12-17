import { useState } from "react";

export function SlugPanel() {
  const [text, setText] = useState("");
  const slug = text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Slug Generator</h3>
      <input value={text} onChange={(e) => setText(e.target.value)} style={{ padding: 6 }} />
      <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>{slug}</div>
    </div>
  );
}
