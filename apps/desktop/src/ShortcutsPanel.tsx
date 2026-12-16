export function ShortcutsPanel() {
  const shortcuts = [
    { keys: "Arrow keys", action: "Move player in Game Runtime" },
    { keys: "Enter", action: "Send chat message" },
    { keys: "Ctrl/Cmd + S", action: "Save notes (manual)" },
    { keys: "Tab", action: "Navigate UI" },
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Keyboard Shortcuts</h3>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr>
            <th style={{ textAlign: "left", padding: 6, borderBottom: "1px solid #ddd" }}>Keys</th>
            <th style={{ textAlign: "left", padding: 6, borderBottom: "1px solid #ddd" }}>Action</th>
          </tr>
        </thead>
        <tbody>
          {shortcuts.map((s, i) => (
            <tr key={i}>
              <td style={{ padding: 6, borderBottom: "1px solid #eee", fontFamily: "monospace" }}>{s.keys}</td>
              <td style={{ padding: 6, borderBottom: "1px solid #eee" }}>{s.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
