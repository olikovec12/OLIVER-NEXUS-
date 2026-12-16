import { useEffect, useState } from "react";

export function NotesPanel() {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    const stored = localStorage.getItem("oliver-notes");
    if (stored !== null) {
      setText(stored);
      setSaved(stored);
    }
  }, []);

  function save() {
    localStorage.setItem("oliver-notes", text);
    setSaved(text);
  }

  function clear() {
    localStorage.removeItem("oliver-notes");
    setText("");
    setSaved("");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Notes</h3>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} style={{ width: "100%", padding: 8, borderRadius: 6, border: "1px solid #ddd", fontFamily: "system-ui" }} />
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={save} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Save</button>
        <button onClick={clear} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Clear</button>
        <span style={{ fontSize: 12, color: "#555", alignSelf: "center" }}>{saved === text && text.length > 0 ? "Saved" : ""}</span>
      </div>
    </div>
  );
}
