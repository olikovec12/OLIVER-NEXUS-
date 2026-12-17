import { useState } from "react";

export function RegexPanel() {
  const [pattern, setPattern] = useState("");
  const [flags, setFlags] = useState("g");
  const [text, setText] = useState("");
  const [matches, setMatches] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    try {
      const re = new RegExp(pattern, flags);
      const m = text.match(re) ?? [];
      setMatches(m);
    } catch (e) {
      setError(String(e));
      setMatches([]);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Regex Tester</h3>
      <div style={{ display: "flex", gap: 6 }}>
        <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="pattern" style={{ flex: 1, padding: 6 }} />
        <input value={flags} onChange={(e) => setFlags(e.target.value)} placeholder="flags" style={{ width: 60, padding: 6 }} />
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 80 }} />
      <button onClick={run} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Test</button>
      {error && <pre style={{ color: "#c00" }}>{error}</pre>}
      <pre style={{ padding: 8, background: "#f5f5f5", borderRadius: 6, overflow: "auto" }}>{matches.join("\n")}</pre>
    </div>
  );
}
