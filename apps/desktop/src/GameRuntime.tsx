import { useEffect, useRef, useState } from "react";

export function GameRuntime() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [score, setScore] = useState(0);
  const stateRef = useRef({ x: 50, y: 50, vx: 0, vy: 0, dot: { x: 200, y: 150 }, score: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const keys = new Set<string>();
    function onDown(e: KeyboardEvent) { keys.add(e.key); }
    function onUp(e: KeyboardEvent) { keys.delete(e.key); }
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    let raf = 0;
    function tick() {
      const s = stateRef.current;
      s.vx = (keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0);
      s.vy = (keys.has("ArrowDown") ? 1 : 0) - (keys.has("ArrowUp") ? 1 : 0);
      s.x = Math.max(10, Math.min(canvas!.width - 10, s.x + s.vx * 3));
      s.y = Math.max(10, Math.min(canvas!.height - 10, s.y + s.vy * 3));
      const dx = s.x - s.dot.x;
      const dy = s.y - s.dot.y;
      if (Math.hypot(dx, dy) < 16) {
        s.score += 1;
        setScore(s.score);
        s.dot = { x: 20 + Math.random() * (canvas!.width - 40), y: 20 + Math.random() * (canvas!.height - 40) };
      }
      ctx!.fillStyle = "#f7f7f7";
      ctx!.fillRect(0, 0, canvas!.width, canvas!.height);
      ctx!.fillStyle = "#e0a800";
      ctx!.beginPath();
      ctx!.arc(s.dot.x, s.dot.y, 8, 0, Math.PI * 2);
      ctx!.fill();
      ctx!.fillStyle = "#111";
      ctx!.fillRect(s.x - 8, s.y - 8, 16, 16);
      ctx!.fillStyle = "#555";
      ctx!.font = "12px system-ui";
      ctx!.fillText("Use arrow keys. Collect dots.", 8, 14);
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, []);

  function reset() {
    stateRef.current = { x: 50, y: 50, vx: 0, vy: 0, dot: { x: 200, y: 150 }, score: 0 };
    setScore(0);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Game Runtime</h3>
      <div style={{ fontSize: 14 }}>Score: {score}</div>
      <canvas ref={canvasRef} width={480} height={360} style={{ border: "1px solid #ddd", borderRadius: 8, background: "#f7f7f7" }} tabIndex={0} />
      <button onClick={reset} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Reset</button>
    </div>
  );
}
