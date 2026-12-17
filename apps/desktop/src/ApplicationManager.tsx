import { useEffect, useState } from "react";
import { getNexus } from "./nexus";

type AppStatus = "installed" | "running" | "stopped" | "not installed";
type AppEntry = { id: string; name: string; version: string; status: AppStatus };

const FALLBACK: AppEntry[] = [
  { id: "core", name: "OLIVER NEXUS Core", version: "1.0.0", status: "installed" },
  { id: "runner", name: "Workflow Runner", version: "0.9.0", status: "stopped" },
  { id: "assistant", name: "AI Assistant", version: "1.2.0", status: "not installed" },
];

export function ApplicationManager() {
  const [apps, setApps] = useState<AppEntry[]>(FALLBACK);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.apps
      .list()
      .then((list) => setApps(list as AppEntry[]))
      .catch(() => {});
  }, []);

  async function call(id: string, action: "install" | "start" | "stop") {
    const bridge = getNexus();
    if (bridge !== null) {
      try {
        if (action === "install") await bridge.apps.install(id);
        if (action === "start") await bridge.apps.start(id);
        if (action === "stop") await bridge.apps.stop(id);
        const list = await bridge.apps.list();
        setApps(list as AppEntry[]);
      } catch (error) {
        setStatus(`Action failed: ${String(error)}`);
        return;
      }
    } else {
      setApps((current) =>
        current.map((app) => {
          if (app.id !== id) return app;
          if (action === "install") return { ...app, status: "installed" };
          if (action === "start") return { ...app, status: "running" };
          return { ...app, status: "stopped" };
        }),
      );
    }
    setStatus("");
  }

  const visible = apps.filter((app) => app.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, height: "100%" }}>
      {status && <div style={{ fontSize: 12, color: "#c00" }}>{status}</div>}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter applications..."
          style={{ flex: 1, padding: 8, borderRadius: 6, border: "1px solid #ddd" }}
        />
        <button onClick={() => setApps((current) => [...current, { id: String(Date.now()), name: "New App", version: "0.0.1", status: "not installed" }])} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>
          + Add
        </button>
      </div>
      <div style={{ flex: 1, overflow: "auto", border: "1px solid #ddd", borderRadius: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#f2f2f2" }}>
              <th style={{ textAlign: "left", padding: 8 }}>Name</th>
              <th style={{ textAlign: "left", padding: 8 }}>Version</th>
              <th style={{ textAlign: "left", padding: 8 }}>Status</th>
              <th style={{ textAlign: "left", padding: 8 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((app) => (
              <tr key={app.id} style={{ borderTop: "1px solid #eee" }}>
                <td style={{ padding: 8 }}>{app.name}</td>
                <td style={{ padding: 8 }}>{app.version}</td>
                <td style={{ padding: 8 }}>{app.status}</td>
                <td style={{ padding: 8, display: "flex", gap: 4 }}>
                  {app.status === "not installed" && (
                    <button onClick={() => void call(app.id, "install")} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
                      Install
                    </button>
                  )}
                  {app.status === "installed" && (
                    <button onClick={() => void call(app.id, "start")} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
                      Start
                    </button>
                  )}
                  {app.status === "running" && (
                    <button onClick={() => void call(app.id, "stop")} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
                      Stop
                    </button>
                  )}
                  {app.status === "stopped" && (
                    <button onClick={() => void call(app.id, "start")} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
                      Start
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
