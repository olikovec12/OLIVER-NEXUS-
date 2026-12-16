import { useEffect, useState } from "react";
import { getNexus } from "./nexus";

type Info = { platform: string; arch: string; nodeVersion: string; electronVersion: string };

export function DeveloperCenter() {
  const [info, setInfo] = useState<Info | null>(null);

  useEffect(() => {
    const bridge = getNexus();
    if (bridge === null) return;
    bridge.system
      .info()
      .then((result) => setInfo(result))
      .catch(() => {});
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Developer Center</h3>
      <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
        <strong>System info</strong>
        {info === null ? (
          <div style={{ color: "#555", marginTop: 6 }}>Not available outside Electron.</div>
        ) : (
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            <li>Platform: {info.platform}</li>
            <li>Architecture: {info.arch}</li>
            <li>Node.js: {info.nodeVersion}</li>
            <li>Electron: {info.electronVersion}</li>
          </ul>
        )}
      </div>
      <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
        <strong>Documentation</strong>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          <li>Root README.md</li>
          <li>core/engine/README.md</li>
          <li>core/communication/README.md</li>
          <li>apps/desktop/README.md</li>
        </ul>
      </div>
    </div>
  );
}
