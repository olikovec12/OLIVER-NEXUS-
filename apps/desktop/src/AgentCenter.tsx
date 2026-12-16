import { useEffect, useState } from "react";
import { getNexus } from "./nexus";

type Step = { id: string; title: string; description: string; dependsOn: string[] };
type Result = { stepId: string; ok: boolean; output: string; attempts: number; error?: string };
type ProgressEvent = {
  type: string;
  runId?: string;
  goal?: string;
  stepId?: string;
  agentId?: string;
  message?: string;
  steps?: Step[];
  result?: Result;
  results?: Result[];
  ok?: boolean;
};

export function AgentCenter() {
  const bridge = getNexus();
  const [goal, setGoal] = useState("");
  const [context, setContext] = useState("");
  const [model, setModel] = useState("gpt-4o");
  const [providerId, setProviderId] = useState("");
  const [providers, setProviders] = useState<{ id: string; name: string; connected: boolean }[]>([]);
  const [models, setModels] = useState<string[]>(["gpt-4o"]);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [active, setActive] = useState<string>("");
  const [results, setResults] = useState<Result[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (bridge === null) return;
    bridge.ai.providers().then(setProviders).catch(() => {});
    bridge.ai.models().then((list) => {
      if (list.length > 0) {
        setModels(list);
        setModel(list[0]);
      }
    }).catch(() => {});
  }, [bridge]);

  useEffect(() => {
    if (bridge === null) return;
    const unsubscribe = bridge.agents.onProgress((event: ProgressEvent) => {
      const message = event.message ? `${event.type}: ${event.message}` : event.type;
      setLog((current) => [...current, message]);
      if (event.type === "plan-created" && Array.isArray(event.steps)) setSteps(event.steps);
      if (event.type === "step-started") setActive(event.stepId || "");
      if (event.type === "step-completed" || event.type === "step-failed") {
        if (event.result) {
          setResults((current) => {
            const next = current.filter((item) => item.stepId !== event.result!.stepId);
            return [...next, event.result!];
          });
        }
        setActive("");
      }
      if (event.type === "run-completed") {
        setRunning(false);
        setStopped(false);
        if (Array.isArray(event.results)) setResults(event.results);
        if (event.ok === false) setError("Agent run completed with failures");
      }
      if (event.type === "run-stopped") {
        setRunning(false);
        setStopped(true);
        if (Array.isArray(event.results)) setResults(event.results);
      }
      if (event.type === "run-failed") {
        setRunning(false);
        setError(event.message || "Agent run failed");
      }
      if (event.type === "run-started") {
        setSteps([]);
        setResults([]);
        setLog([]);
        setError("");
        setStopped(false);
      }
    });
    return unsubscribe;
  }, [bridge]);

  async function run() {
    if (bridge === null) return;
    if (goal.trim().length === 0) {
      setError("Goal is required");
      return;
    }
    setRunning(true);
    setError("");
    try {
      await bridge.agents.run({ goal: goal.trim(), context: context.trim() || undefined, model, providerId: providerId || undefined });
    } catch (caught) {
      setRunning(false);
      setError(String(caught));
    }
  }

  async function stop() {
    if (bridge === null) return;
    await bridge.agents.stop();
    setStopped(true);
  }

  const connectedProviders = providers.filter((item) => item.connected);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, height: "100%" }}>
      <h3 style={{ marginTop: 0 }}>AI Agent Center</h3>
      {bridge === null && <p>Browser mode: AI agents are unavailable.</p>}
      <textarea
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        placeholder="Describe the task for the main AI agent"
        style={{ minHeight: 80, padding: 8, borderRadius: 6, border: "1px solid #ddd" }}
      />
      <textarea
        value={context}
        onChange={(e) => setContext(e.target.value)}
        placeholder="Optional context"
        style={{ minHeight: 60, padding: 8, borderRadius: 6, border: "1px solid #ddd" }}
      />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <select value={model} onChange={(e) => setModel(e.target.value)} style={{ padding: 6, borderRadius: 6 }}>
          {models.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select value={providerId} onChange={(e) => setProviderId(e.target.value)} style={{ padding: 6, borderRadius: 6 }}>
          <option value="">Auto</option>
          {connectedProviders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {running ? (
          <button onClick={() => void stop()} style={{ padding: "8px 12px", borderRadius: 6, border: "none", background: "#c00", color: "#fff", cursor: "pointer" }}>STOP</button>
        ) : (
          <button onClick={() => void run()} disabled={bridge === null} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: bridge === null ? "not-allowed" : "pointer" }}>Run agent</button>
        )}
      </div>
      {stopped && <p style={{ color: "#c00" }}>Task stopped.</p>}
      {error && <p style={{ color: "#c00" }}>{error}</p>}
      <div style={{ display: "flex", gap: 12, flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, border: "1px solid #ddd", borderRadius: 8, padding: 8, overflow: "auto" }}>
          <h4 style={{ marginTop: 0 }}>Plan</h4>
          {steps.length === 0 && <p style={{ color: "#555" }}>No plan yet.</p>}
          <ul style={{ paddingLeft: 18 }}>
            {steps.map((step) => {
              const result = results.find((item) => item.stepId === step.id);
              return (
                <li key={step.id} style={{ marginBottom: 8 }}>
                  <strong>{step.title}</strong> {active === step.id ? "(running)" : ""}
                  {result && <span style={{ color: result.ok ? "#0a0" : "#c00", marginLeft: 8 }}>{result.ok ? "done" : "failed"}</span>}
                  <div style={{ fontSize: 12, color: "#555" }}>{step.description}</div>
                  {result && (
                    <pre style={{ whiteSpace: "pre-wrap", background: "#f7f7f7", padding: 6, borderRadius: 4, fontSize: 12 }}>{result.output}</pre>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <div style={{ flex: 1, border: "1px solid #ddd", borderRadius: 8, padding: 8, overflow: "auto" }}>
          <h4 style={{ marginTop: 0 }}>Progress</h4>
          {log.map((line, index) => <div key={index} style={{ fontSize: 12, borderBottom: "1px solid #eee", padding: "4px 0" }}>{line}</div>)}
        </div>
      </div>
    </div>
  );
}