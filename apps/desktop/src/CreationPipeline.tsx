import { useState } from "react";

type StepStatus = "pending" | "running" | "done" | "failed";
type Step = { id: string; name: string; status: StepStatus };

const INITIAL: Step[] = [
  { id: "1", name: "Collect inputs", status: "pending" },
  { id: "2", name: "Generate assets", status: "pending" },
  { id: "3", name: "Build output", status: "pending" },
  { id: "4", name: "Export package", status: "pending" },
];

export function CreationPipeline() {
  const [steps, setSteps] = useState<Step[]>(INITIAL);
  const [running, setRunning] = useState(false);

  async function run() {
    if (running) return;
    setRunning(true);
    setSteps(INITIAL.map((s) => ({ ...s, status: "pending" })));
    for (let i = 0; i < INITIAL.length; i++) {
      setSteps((current) => current.map((s, idx) => (idx === i ? { ...s, status: "running" } : s)));
      await new Promise((resolve) => setTimeout(resolve, 600));
      const failed = Math.random() < 0.05;
      setSteps((current) => current.map((s, idx) => (idx === i ? { ...s, status: failed ? "failed" : "done" } : s)));
      if (failed) break;
    }
    setRunning(false);
  }

  function reset() {
    setSteps(INITIAL.map((s) => ({ ...s, status: "pending" })));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Creation Pipeline</h3>
      <ol style={{ margin: 0, paddingLeft: 18 }}>
        {steps.map((s) => (
          <li key={s.id} style={{ marginBottom: 4, color: s.status === "failed" ? "#c00" : s.status === "done" ? "#137333" : "#111" }}>
            {s.name} — {s.status}
          </li>
        ))}
      </ol>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => void run()} disabled={running} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>
          {running ? "Running..." : "Run pipeline"}
        </button>
        <button onClick={reset} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Reset</button>
      </div>
    </div>
  );
}
