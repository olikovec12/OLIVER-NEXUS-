import { useState } from "react";

export function TextCasePanel() {
  const [text, setText] = useState("hello world");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Text Case</h3>
      <textarea value={text} onChange={(e) => setText(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button onClick={() => setText(text.toUpperCase())} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>UPPER</button>
        <button onClick={() => setText(text.toLowerCase())} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>lower</button>
        <button onClick={() => setText(text.replace(/\b\w/g, (c) => c.toUpperCase()))} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Title</button>
      </div>
    </div>
  );
}
