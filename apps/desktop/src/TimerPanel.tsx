import { useEffect, useState } from "react";

export function TimerPanel() {
  const [seconds, setSeconds] = useState(0);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  function reset() {
    setRunning(false);
    setSeconds(0);
  }

  const m = Math.floor(seconds / 60);
  const s = seconds % 60;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Timer</h3>
      <div style={{ fontSize: 32, fontWeight: 600, fontFamily: "monospace" }}>
        {String(m).padStart(2, "0")}:{String(s).padStart(2, "0")}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => setRunning((r) => !r)} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>
          {running ? "Pause" : "Start"}
        </button>
        <button onClick={reset} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Reset</button>
      </div>
    </div>
  );
}
