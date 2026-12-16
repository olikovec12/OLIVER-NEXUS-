import { useEffect, useState } from "react";

export function DateTimePanel() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Date & Time</h3>
      <div style={{ fontSize: 18, fontFamily: "monospace" }}>{now.toLocaleString()}</div>
      <div style={{ fontSize: 14 }}>ISO: {now.toISOString()}</div>
      <div style={{ fontSize: 14 }}>Unix: {Math.floor(now.getTime() / 1000)}</div>
    </div>
  );
}
