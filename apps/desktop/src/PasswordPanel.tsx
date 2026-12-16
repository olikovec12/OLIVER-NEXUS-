import { useState } from "react";

export function PasswordPanel() {
  const [len, setLen] = useState(16);
  const [out, setOut] = useState("");

  function gen() {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
    let s = "";
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    setOut(s);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Password Generator</h3>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input type="number" value={len} onChange={(e) => setLen(Number(e.target.value))} style={{ width: 60, padding: 6 }} />
        <span>length</span>
        <button onClick={gen} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Generate</button>
      </div>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto", wordBreak: "break-all" }}>{out}</pre>
    </div>
  );
}
