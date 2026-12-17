import { useState } from "react";

const HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>OLIVER NEXUS Game</title></head>
<body style="margin:0;background:#f7f7f7;font-family:system-ui">
<canvas id="c" width="480" height="360" style="display:block;margin:20px auto;border:1px solid #ddd"></canvas>
<script>
const c=document.getElementById('c'),x=c.getContext('2d');
let px=50,py=50,score=0,dot={x:200,y:150};
const keys={};
window.addEventListener('keydown',e=>keys[e.key]=true);
window.addEventListener('keyup',e=>keys[e.key]=false);
function tick(){
  if(keys.ArrowRight)px=Math.min(c.width-10,px+3);
  if(keys.ArrowLeft)px=Math.max(10,px-3);
  if(keys.ArrowDown)py=Math.min(c.height-10,py+3);
  if(keys.ArrowUp)py=Math.max(10,py-3);
  if(Math.hypot(px-dot.x,py-dot.y)<16){score++;dot={x:20+Math.random()*(c.width-40),y:20+Math.random()*(c.height-40)};}
  x.fillStyle='#f7f7f7';x.fillRect(0,0,c.width,c.height);
  x.fillStyle='#e0a800';x.beginPath();x.arc(dot.x,dot.y,8,0,Math.PI*2);x.fill();
  x.fillStyle='#111';x.fillRect(px-8,py-8,16,16);
  x.fillStyle='#555';x.font='14px system-ui';x.fillText('Score: '+score,8,20);
  requestAnimationFrame(tick);
}
tick();
</script></body></html>`;

export function PublishPanel() {
  const [status, setStatus] = useState("");

  function publish() {
    const blob = new Blob([HTML], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "oliver-nexus-game.html";
    a.click();
    URL.revokeObjectURL(url);
    setStatus("Published game.html");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h3 style={{ marginTop: 0 }}>Publish</h3>
      <button onClick={publish} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #ddd", cursor: "pointer", alignSelf: "flex-start" }}>
        Download standalone game
      </button>
      {status && <div style={{ fontSize: 12, color: "#555" }}>{status}</div>}
    </div>
  );
}
