import { useEffect, useRef, useState } from "react";

type Obj = { id: string; type: "cube"; x: number; y: number; z: number; size: number };

export function SceneEditor() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [objects, setObjects] = useState<Obj[]>([
    { id: "1", type: "cube", x: 0, y: 0, z: 0, size: 1 },
  ]);
  const [selected, setSelected] = useState<string | null>("1");

  function addCube() {
    const id = String(Date.now());
    setObjects((c) => [...c, { id, type: "cube", x: Math.random() * 4 - 2, y: Math.random() * 4 - 2, z: Math.random() * 4 - 2, size: 1 }]);
    setSelected(id);
  }

  function removeSelected() {
    if (selected === null) return;
    setObjects((c) => c.filter((o) => o.id !== selected));
    setSelected(null);
  }

  function moveSelected(dx: number, dy: number, dz: number) {
    if (selected === null) return;
    setObjects((c) => c.map((o) => (o.id === selected ? { ...o, x: o.x + dx, y: o.y + dy, z: o.z + dz } : o)));
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    let raf = 0;
    let angle = 0;
    function drawCube(cx: number, cy: number, cz: number, size: number, color: string) {
      const s = size / 2;
      const verts = [
        [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
        [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
      ].map(([x, y, z]) => ({ x: x + cx, y: y + cy, z: z + cz }));
      const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      function project(v: { x: number; y: number; z: number }) {
        const rx = v.x * cos + v.z * sin;
        const ry = v.y;
        const scale = 60;
        return { x: canvas!.width / 2 + rx * scale, y: canvas!.height / 2 - ry * scale };
      }
      ctx!.strokeStyle = color;
      ctx!.lineWidth = 1;
      for (const [a, b] of edges) {
        const pa = project(verts[a]);
        const pb = project(verts[b]);
        ctx!.beginPath();
        ctx!.moveTo(pa.x, pa.y);
        ctx!.lineTo(pb.x, pb.y);
        ctx!.stroke();
      }
    }
    function tick() {
      angle += 0.01;
      ctx!.fillStyle = "#f7f7f7";
      ctx!.fillRect(0, 0, canvas!.width, canvas!.height);
      for (const o of objects) {
        drawCube(o.x, o.y, o.z, o.size, o.id === selected ? "#c00" : "#111");
      }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [objects, selected]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>3D Scene Editor</h3>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={addCube} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Add cube</button>
        <button onClick={removeSelected} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Remove</button>
      </div>
      <div style={{ display: "flex", gap: 4 }}>
        <button onClick={() => moveSelected(0.2, 0, 0)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>+X</button>
        <button onClick={() => moveSelected(-0.2, 0, 0)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>-X</button>
        <button onClick={() => moveSelected(0, 0.2, 0)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>+Y</button>
        <button onClick={() => moveSelected(0, -0.2, 0)} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #ddd", cursor: "pointer" }}>-Y</button>
      </div>
      <canvas ref={canvasRef} width={480} height={360} style={{ border: "1px solid #ddd", borderRadius: 8, background: "#f7f7f7" }} />
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
        {objects.map((o) => (
          <li key={o.id} style={{ color: o.id === selected ? "#c00" : "#111", cursor: "pointer" }} onClick={() => setSelected(o.id)}>
            {o.type} at ({o.x.toFixed(1)}, {o.y.toFixed(1)}, {o.z.toFixed(1)})
          </li>
        ))}
      </ul>
    </div>
  );
}
