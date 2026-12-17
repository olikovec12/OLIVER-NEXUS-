import { useState } from "react";

export function WordCountPanel() {
  const [text, setText] = useState("");
  const words = text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length;
  const chars = text.length;
  const lines = text.length === 0 ? 0 : text.split("\n").length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Word Counter</h3>
      <textarea value={text} onChange={(e) => setText(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 120 }} />
      <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>Words: {words} | Chars: {chars} | Lines: {lines}</div>
    </div>
  );
}
