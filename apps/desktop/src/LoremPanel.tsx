import { useState } from "react";

const WORDS = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua".split(" ");

export function LoremPanel() {
  const [count, setCount] = useState(3);
  const [text, setText] = useState("");

  function gen() {
    const sentences: string[] = [];
    for (let i = 0; i < count; i++) {
      const len = 8 + Math.floor(Math.random() * 8);
      const s = Array.from({ length: len }, () => WORDS[Math.floor(Math.random() * WORDS.length)]).join(" ");
      sentences.push(s.charAt(0).toUpperCase() + s.slice(1) + ".");
    }
    setText(sentences.join(" "));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ marginTop: 0 }}>Lorem Ipsum</h3>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input type="number" value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ width: 60, padding: 6 }} />
        <span>sentences</span>
        <button onClick={gen} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer" }}>Generate</button>
      </div>
      <textarea value={text} readOnly style={{ padding: 8, borderRadius: 6, border: "1px solid #ddd", minHeight: 120 }} />
    </div>
  );
}
