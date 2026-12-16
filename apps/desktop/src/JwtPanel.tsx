import { useState } from "react";

export function JwtPanel() {
  const [token, setToken] = useState("");
  const [out, setOut] = useState("");

  function decode() {
    try {
      const parts = token.split(".");
      if (parts.length < 2) throw new Error("invalid token");
      const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const json = JSON.parse(atob(payload.padEnd(payload.length + (4 - (payload.length % 4)) % 4, "=")));
      setOut(JSON.stringify(json, null, 2));
    } catch (e) {
      setOut("Error: " + String(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>JWT Decoder</h3>
      <textarea value={token} onChange={(e) => setToken(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <button onClick={decode} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Decode</button>
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{out}</pre>
    </div>
  );
}
