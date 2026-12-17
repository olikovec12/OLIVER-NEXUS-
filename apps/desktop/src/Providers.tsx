import { useEffect, useState } from "react";
import { getNexus } from "./nexus";

type Provider = { id: string; name: string; connected: boolean };

export function Providers() {
  const [list, setList] = useState<Provider[]>([]);
  const [key, setKey] = useState("");

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.ai.providers().then(setList).catch(() => {});
  }, []);

  async function refresh() {
    const bridge = getNexus();
    if (bridge === null) return;
    const l = await bridge.ai.providers();
    setList(l);
  }

  async function connect(id: string) {
    const bridge = getNexus();
    if (bridge !== null) {
      await bridge.ai.connect({ id, apiKey: key });
      setKey("");
      await refresh();
    } else {
      setList((current) => current.map((p) => (p.id === id ? { ...p, connected: true } : p)));
    }
  }

  async function disconnect(id: string) {
    const bridge = getNexus();
    if (bridge !== null) {
      await bridge.ai.disconnect(id);
      await refresh();
    } else {
      setList((current) => current.map((p) => (p.id === id ? { ...p, connected: false } : p)));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>AI Providers</h3>
      <input
        value={key}
        onChange={(e) => setKey(e.target.value)}
        placeholder="API key (optional for local)"
        style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd" }}
      />
      <div style={{ border: "1px solid #ddd", borderRadius: 8, overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#f2f2f2" }}>
              <th style={{ textAlign: "left", padding: 8 }}>Provider</th>
              <th style={{ textAlign: "left", padding: 8 }}>Status</th>
              <th style={{ textAlign: "left", padding: 8 }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} style={{ borderTop: "1px solid #eee" }}>
                <td style={{ padding: 8 }}>{p.name}</td>
                <td style={{ padding: 8 }}>{p.connected ? "connected" : "disconnected"}</td>
                <td style={{ padding: 8 }}>
                  {p.connected ? (
                    <button onClick={() => void disconnect(p.id)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>Disconnect</button>
                  ) : (
                    <button onClick={() => void connect(p.id)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>Connect</button>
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
