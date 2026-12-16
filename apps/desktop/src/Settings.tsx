import { useEffect, useState } from "react";
import { getNexus } from "./nexus";
import { ApplicationManager } from "./ApplicationManager";

export function Settings() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [defaultModel, setDefaultModel] = useState("gpt-4o");
  const [workspacePath, setWorkspacePath] = useState("/workspace");
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.settings
      .get()
      .then((s) => {
        setTheme(s.theme === "dark" ? "dark" : "light");
        setDefaultModel(s.defaultModel);
        setWorkspacePath(s.workspacePath);
      })
      .catch(() => {});
  }, []);

  async function save() {
    const bridge = getNexus();
    if (bridge !== null) {
      try {
        await bridge.settings.set({ theme, defaultModel, workspacePath });
        setStatus("Saved to NEXUS CORE.");
      } catch (error) {
        setStatus(`Save failed: ${String(error)}`);
        return;
      }
    } else {
      setStatus("Browser mode: not persisted.");
    }
    setSaved(true);
    window.setTimeout(() => {
      setSaved(false);
      setStatus("");
    }, 1500);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, height: "100%", overflow: "auto" }}>
      <section style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
        <h3 style={{ marginTop: 0 }}>Appearance</h3>
        <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          Theme
          <select value={theme} onChange={(event) => setTheme(event.target.value as "light" | "dark")} style={{ padding: 6, borderRadius: 6 }}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </section>
      <section style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
        <h3 style={{ marginTop: 0 }}>AI</h3>
        <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          Default model
          <select value={defaultModel} onChange={(event) => setDefaultModel(event.target.value)} style={{ padding: 6, borderRadius: 6 }}>
            <option value="gpt-4o">gpt-4o</option>
            <option value="claude-sonnet">claude-sonnet</option>
            <option value="local-ollama">local-ollama</option>
          </select>
        </label>
      </section>
      <section style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
        <h3 style={{ marginTop: 0 }}>Paths</h3>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          Workspace path
          <input value={workspacePath} onChange={(event) => setWorkspacePath(event.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd" }} />
        </label>
      </section>
      <section style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
        <h3 style={{ marginTop: 0 }}>Applications</h3>
        <div style={{ height: 240 }}>
          <ApplicationManager />
        </div>
      </section>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={save} style={{ padding: "8px 16px", borderRadius: 6, border: "none", background: "#111", color: "#fff", cursor: "pointer" }}>
          Save
        </button>
        {saved && <span style={{ color: "#0a0" }}>Saved.</span>}
        {status && <span style={{ color: "#555", fontSize: 12 }}>{status}</span>}
      </div>
    </div>
  );
}
