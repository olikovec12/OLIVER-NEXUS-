import { useEffect, useRef } from "react";

export function Viewer3D() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;

    const vertices = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
    ];
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];

    let angle = 0;
    let raf = 0;
    function project(v: number[]) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = v[0] * cos - v[2] * sin;
      const z = v[0] * sin + v[2] * cos;
      const scale = 80 / (4 + z);
      return [canvas!.width / 2 + x * scale, canvas!.height / 2 + v[1] * scale];
    }

    function draw() {
      ctx!.fillStyle = "#fff";
      ctx!.fillRect(0, 0, canvas!.width, canvas!.height);
      ctx!.strokeStyle = "#111";
      ctx!.lineWidth = 1.5;
      for (const [a, b] of edges) {
        const p1 = project(vertices[a]);
        const p2 = project(vertices[b]);
        ctx!.beginPath();
        ctx!.moveTo(p1[0], p1[1]);
        ctx!.lineTo(p2[0], p2[1]);
        ctx!.stroke();
      }
      angle += 0.01;
      raf = requestAnimationFrame(draw);
    }
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>3D Viewer</h3>
      <canvas ref={canvasRef} width={400} height={300} style={{ border: "1px solid #ddd", borderRadius: 8 }} />
      <p style={{ color: "#555", fontSize: 12 }}>Rotating wireframe cube. Replace with model loader later.</p>
    </div>
  );
}
