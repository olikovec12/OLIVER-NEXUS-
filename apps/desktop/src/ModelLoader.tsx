import { useRef, useState } from "react";

type Vec3 = { x: number; y: number; z: number };
type Stats = { vertices: number; faces: number; min: Vec3; max: Vec3 };

export function ModelLoader() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    setName(file.name);
    setError("");
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      try {
        const parsed = parseObj(text);
        setStats(parsed);
        draw(parsed);
      } catch (e) {
        setError(String(e));
        setStats(null);
      }
    };
    reader.readAsText(file);
    event.target.value = "";
  }

  function parseObj(text: string): Stats {
    const verts: Vec3[] = [];
    const faces: number[][] = [];
    for (const line of text.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts[0] === "v" && parts.length >= 4) {
        verts.push({ x: Number(parts[1]), y: Number(parts[2]), z: Number(parts[3]) });
      } else if (parts[0] === "f" && parts.length >= 4) {
        faces.push(parts.slice(1).map((p) => Number(p.split("/")[0]) - 1));
      }
    }
    if (verts.length === 0) throw new Error("No vertices found");
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const v of verts) {
      min.x = Math.min(min.x, v.x); min.y = Math.min(min.y, v.y); min.z = Math.min(min.z, v.z);
      max.x = Math.max(max.x, v.x); max.y = Math.max(max.y, v.y); max.z = Math.max(max.z, v.z);
    }
    (window as any).__objFaces = faces;
    (window as any).__objVerts = verts;
    return { vertices: verts.length, faces: faces.length, min, max };
  }

  function draw(s: Stats) {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const verts: Vec3[] = (window as any).__objVerts;
    const faces: number[][] = (window as any).__objFaces;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = "#f7f7f7";
    ctx.fillRect(0, 0, w, h);
    const cx = (s.min.x + s.max.x) / 2;
    const cy = (s.min.y + s.max.y) / 2;
    const cz = (s.min.z + s.max.z) / 2;
    const size = Math.max(s.max.x - s.min.x, s.max.y - s.min.y, s.max.z - s.min.z) || 1;
    const scale = (Math.min(w, h) * 0.8) / size;
    const angle = Math.PI / 6;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    function project(v: Vec3) {
      const x = (v.x - cx) * scale;
      const y = (v.y - cy) * scale;
      const z = (v.z - cz) * scale;
      const rx = x * cos + z * sin;
      const ry = y;
      return { x: w / 2 + rx, y: h / 2 - ry };
    }
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 1;
    for (const face of faces) {
      ctx.beginPath();
      for (let i = 0; i < face.length; i++) {
        const a = verts[face[i]];
        const b = verts[face[(i + 1) % face.length]];
        if (!a || !b) continue;
        const pa = project(a);
        const pb = project(b);
        if (i === 0) ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
      }
      ctx.stroke();
    }
    if (faces.length === 0) {
      ctx.fillStyle = "#111";
      for (const v of verts) {
        const p = project(v);
        ctx.fillRect(p.x, p.y, 2, 2);
      }
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>3D Model Loader</h3>
      <input type="file" accept=".obj" onChange={onFile} />
      {name && <div style={{ fontSize: 12, color: "#555" }}>File: {name}</div>}
      {error && <div style={{ fontSize: 12, color: "#c00" }}>{error}</div>}
      {stats && (
        <div style={{ fontSize: 12, color: "#555" }}>
          Vertices: {stats.vertices}, Faces: {stats.faces} — bbox min ({stats.min.x.toFixed(2)}, {stats.min.y.toFixed(2)}, {stats.min.z.toFixed(2)}) max ({stats.max.x.toFixed(2)}, {stats.max.y.toFixed(2)}, {stats.max.z.toFixed(2)})
        </div>
      )}
      <canvas ref={canvasRef} width={480} height={360} style={{ border: "1px solid #ddd", borderRadius: 8, background: "#f7f7f7" }} />
    </div>
  );
}
