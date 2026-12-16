import { useState } from "react";

function renderMd(src: string): string {
  return src
    .replace(/^### (.*)$/gm, "<h3>$1</h3>")
    .replace(/^## (.*)$/gm, "<h2>$1</h2>")
    .replace(/^# (.*)$/gm, "<h1>$1</h1>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/\n/g, "<br/>");
}

export function MarkdownPanel() {
  const [src, setSrc] = useState("# Hello\n\nThis is **bold** and *italic*.");

  return (
    <div style={{ display: "flex", gap: 12, height: "100%" }}>
      <textarea value={src} onChange={(e) => setSrc(e.target.value)} style={{ flex: 1, padding: 8, borderRadius: 6, border: "1px solid #ddd", fontFamily: "monospace", minHeight: 200 }} />
      <div style={{ flex: 1, padding: 8, border: "1px solid #eee", borderRadius: 6, overflow: "auto" }} dangerouslySetInnerHTML={{ __html: renderMd(src) }} />
    </div>
  );
}
