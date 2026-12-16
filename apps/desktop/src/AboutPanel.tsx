export function AboutPanel() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>About OLIVER NEXUS</h3>
      <p>Version: 0.1.0</p>
      <p>Desktop UI built with Electron + React.</p>
      <p>Connects to NEXUS CORE via Electron IPC bridge.</p>
    </div>
  );
}
