import { useState } from "react";
import { getNexus } from "./nexus";

export function ExportPanel() {
  const [status, setStatus] = useState("");

  async function exportAll() {
    const bridge = getNexus();
    const data: Record<string, unknown> = {};
    if (bridge !== null) {
      try {
        data.projects = await bridge.projects.list();
        data.workflows = await bridge.workflows.list();
        data.apps = await bridge.apps.list();
        data.games = await bridge.games.list();
        data.providers = await bridge.ai.providers();
        data.settings = await bridge.settings.get();
      } catch (error) {
        setStatus(`Export failed: ${String(error)}`);
        return;
      }
    } else {
      data.mode = "browser";
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "oliver-nexus-export.json";
    a.click();
    URL.revokeObjectURL(url);
    setStatus("Exported.");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Export Data</h3>
      <button onClick={() => void exportAll()} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>
        Download JSON snapshot
      </button>
      {status && <div style={{ fontSize: 12, color: "#555" }}>{status}</div>}
    </div>
  );
}
