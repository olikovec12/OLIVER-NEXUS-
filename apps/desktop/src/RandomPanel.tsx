import { useState } from "react";

export function RandomPanel() {
  const [min, setMin] = useState(1);
  const [max, setMax] = useState(100);
  const [result, setResult] = useState("");
  const [text, setText] = useState("");

  function genNum() {
    const n = Math.floor(Math.random() * (max - min + 1)) + min;
    setResult(String(n));
  }
  function genStr() {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let out = "";
    for (let i = 0; i < 16; i++) out += chars[Math.floor(Math.random() * chars.length)];
    setText(out);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Random Generator</h3>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="number" value={min} onChange={(e) => setMin(Number(e.target.value))} style={{ width: 80, padding: 6 }} />
        <span>to</span>
        <input type="number" value={max} onChange={(e) => setMax(Number(e.target.value))} style={{ width: 80, padding: 6 }} />
        <button onClick={genNum} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Number</button>
        <span style={{ fontWeight: 600 }}>{result}</span>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={genStr} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>String</button>
        <span style={{ fontFamily: "monospace" }}>{text}</span>
      </div>
    </div>
  );
}
