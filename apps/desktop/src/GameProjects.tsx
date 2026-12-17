import { useEffect, useState } from "react";
import { getNexus } from "./nexus";

type Game = { id: string; name: string; engine: string; status: string };

export function GameProjects() {
  const [list, setList] = useState<Game[]>([]);
  const [name, setName] = useState("");
  const [engine, setEngine] = useState("canvas");

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.games.list().then(setList).catch(() => {});
  }, []);

  async function refresh() {
    const bridge = getNexus();
    if (bridge === null) return;
    setList(await bridge.games.list());
  }

  async function create() {
    const bridge = getNexus();
    if (bridge !== null) {
      await bridge.games.create({ name, engine });
      setName("");
      await refresh();
    } else {
      setList((c) => [...c, { id: String(Date.now()), name, engine, status: "draft" }]);
      setName("");
    }
  }

  async function remove(id: string) {
    const bridge = getNexus();
    if (bridge !== null) {
      await bridge.games.remove(id);
      await refresh();
    } else {
      setList((c) => c.filter((g) => g.id !== id));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Game Projects</h3>
      <div style={{ display: "flex", gap: 8 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Game name" style={{ flex: 1, padding: 8, borderRadius: 6, border: "1px solid #ddd" }} />
        <select value={engine} onChange={(e) => setEngine(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd" }}>
          <option value="canvas">Canvas 2D</option>
          <option value="three">Three.js</option>
        </select>
        <button onClick={() => void create()} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Create</button>
      </div>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {list.map((g) => (
          <li key={g.id} style={{ marginBottom: 4 }}>
            {g.name} ({g.engine}) - {g.status}{" "}
            <button onClick={() => void remove(g.id)} style={{ marginLeft: 8, padding: "2px 6px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>Remove</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
