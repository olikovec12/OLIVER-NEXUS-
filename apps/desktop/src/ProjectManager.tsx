import { useState } from "react";

type Project = { id: number; name: string; path: string; lastOpened: string };

const INITIAL: Project[] = [
  { id: 1, name: "Demo Project", path: "/projects/demo", lastOpened: "2026-12-15" },
];

export function ProjectManager() {
  const [projects, setProjects] = useState<Project[]>(INITIAL);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  function create() {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    setProjects((current) => [
      ...current,
      { id: Date.now(), name: trimmed, path: path.trim() || `/projects/${trimmed}`, lastOpened: new Date().toISOString().slice(0, 10) },
    ]);
    setName("");
    setPath("");
  }

  function remove(id: number) {
    setProjects((current) => current.filter((project) => project.id !== id));
    setConfirmDelete(null);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, height: "100%" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Project name"
          style={{ flex: 1, minWidth: 120, padding: 8, borderRadius: 6, border: "1px solid #ddd" }}
        />
        <input
          value={path}
          onChange={(event) => setPath(event.target.value)}
          placeholder="Path (optional)"
          style={{ flex: 2, minWidth: 160, padding: 8, borderRadius: 6, border: "1px solid #ddd" }}
        />
        <button onClick={create} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>
          Create
        </button>
      </div>
      <div style={{ flex: 1, overflow: "auto", border: "1px solid #ddd", borderRadius: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#f2f2f2" }}>
              <th style={{ textAlign: "left", padding: 8 }}>Name</th>
              <th style={{ textAlign: "left", padding: 8 }}>Path</th>
              <th style={{ textAlign: "left", padding: 8 }}>Last opened</th>
              <th style={{ textAlign: "left", padding: 8 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((project) => (
              <tr key={project.id} style={{ borderTop: "1px solid #eee" }}>
                <td style={{ padding: 8 }}>{project.name}</td>
                <td style={{ padding: 8, fontFamily: "monospace", fontSize: 12 }}>{project.path}</td>
                <td style={{ padding: 8 }}>{project.lastOpened}</td>
                <td style={{ padding: 8, display: "flex", gap: 4 }}>
                  <button style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>Open</button>
                  {confirmDelete === project.id ? (
                    <>
                      <button onClick={() => remove(project.id)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #c00", color: "#c00", cursor: "pointer" }}>
                        Confirm
                      </button>
                      <button onClick={() => setConfirmDelete(null)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button onClick={() => setConfirmDelete(project.id)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>
                      Delete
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
