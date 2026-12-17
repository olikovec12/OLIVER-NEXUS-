import { useState } from "react";

export function AboutPanel() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen((value) => !value)}>About</button>
      {open ? (
        <div>
          <p>OLIVER NEXUS</p>
          <p>Version: 2.0.0</p>
        </div>
      ) : null}
    </div>
  );
}
