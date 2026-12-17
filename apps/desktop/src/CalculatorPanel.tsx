import { useState } from "react";
import { evaluateMathExpression } from "../../../shared/safe-math";

export function CalculatorPanel() {
  const [expr, setExpr] = useState("");
  const [result, setResult] = useState("");

  function compute() {
    try {
      const r = evaluateMathExpression(expr);
      setResult(String(r));
    } catch (e) {
      setResult("Error");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 320 }}>
      <h3 style={{ marginTop: 0 }}>Calculator</h3>
      <input value={expr} onChange={(e) => setExpr(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") compute(); }} placeholder="e.g. 2 + 3 * 4" style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd" }} />
      <button onClick={compute} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>Compute</button>
      <div style={{ fontSize: 18, fontWeight: 600 }}>{result}</div>
    </div>
  );
}
