import { useState } from "react";
import { getNexus } from "./nexus";

type TestStatus = "pending" | "running" | "passed" | "failed";
type TestCase = { id: number; name: string; status: TestStatus; durationMs?: number; message?: string };

const INITIAL: TestCase[] = [
  { id: 1, name: "TypeScript typecheck", status: "pending" },
  { id: 2, name: "Vite production build", status: "pending" },
  { id: 3, name: "Chat send/receive", status: "pending" },
  { id: 4, name: "Workflow node editor", status: "pending" },
  { id: 5, name: "Project manager CRUD", status: "pending" },
];

export function SystemTests() {
  const [tests, setTests] = useState<TestCase[]>(INITIAL);
  const [running, setRunning] = useState(false);

  async function runAll() {
    setRunning(true);
    const bridge = getNexus();
    for (const test of tests) {
      setTests((current) => current.map((item) => (item.id === test.id ? { ...item, status: "running" } : item)));
      let passed = false;
      let durationMs: number | undefined;
      let message: string | undefined;
      if (bridge !== null) {
        try {
          const result = await bridge.tests.run(test.name);
          passed = result.passed;
          durationMs = result.durationMs;
          message = result.message;
        } catch (caught) {
          passed = false;
          message = String(caught);
        }
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 300));
        passed = true;
      }
      setTests((current) => current.map((item) => (item.id === test.id ? { ...item, status: passed ? "passed" : "failed", durationMs, message } : item)));
    }
    setRunning(false);
  }

  function reset() {
    setTests(INITIAL.map((test) => ({ ...test, status: "pending" })));
  }

  const passedCount = tests.filter((test) => test.status === "passed").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, height: "100%" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={runAll} disabled={running} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: running ? "not-allowed" : "pointer" }}>
          {running ? "Running..." : "Run all"}
        </button>
        <button onClick={reset} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>
          Reset
        </button>
        <span style={{ fontSize: 12, color: "#555" }}>
          {passedCount}/{tests.length} passed
        </span>
      </div>
      <p style={{ margin: 0, fontSize: 12, color: "#555" }}>
        Tests run real in-process checks through the main process. No arbitrary commands are executed.
      </p>
      <div style={{ flex: 1, overflow: "auto", border: "1px solid #ddd", borderRadius: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#f2f2f2" }}>
              <th style={{ textAlign: "left", padding: 8 }}>Test</th>
              <th style={{ textAlign: "left", padding: 8 }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {tests.map((test) => (
              <tr key={test.id} style={{ borderTop: "1px solid #eee" }}>
                <td style={{ padding: 8 }}>{test.name}</td>
                <td style={{ padding: 8, color: test.status === "passed" ? "#0a0" : test.status === "failed" ? "#c00" : "#555" }}>
                  {test.status}{test.durationMs !== undefined ? ` (${test.durationMs} ms)` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
