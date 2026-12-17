import { useState } from "react";

const LABELS = ["Minute", "Hour", "Day of month", "Month", "Day of week"];

export function CronPanel() {
  const [expr, setExpr] = useState("*/5 * * * *");
  const parts = expr.trim().split(/\s+/);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Cron Expression</h3>
      <input value={expr} onChange={(e) => setExpr(e.target.value)} style={{ padding: 6 }} />
      <div style={{ padding: 8, background: "#f5f5f5", borderRadius: 6 }}>
        {parts.map((p, i) => (
          <div key={i}>{LABELS[i] ?? `Field ${i + 1}`}: {p}</div>
        ))}
      </div>
    </div>
  );
}
