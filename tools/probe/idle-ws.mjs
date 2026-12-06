/* global WebSocket */
// Probe: does an idle live WebSocket get closed by Cloudflare? Two players join a lobby, then go quiet.
const S = process.env.SERVER ?? "https://mysteryscapes-server.ctarunsai.workers.dev";
const t0 = Date.now(); const T = () => ((Date.now() - t0) / 1000).toFixed(1) + "s";
const { roomCode } = await (await fetch(S + "/api/rooms", { method: "POST" })).json();
console.log("room", roomCode);
const mk = (name) => new Promise((res) => {
  const ws = new WebSocket(S.replace("https", "wss") + "/ws/" + roomCode);
  ws.onopen = () => { ws.send(JSON.stringify({ type: "hello", profileId: "probe_" + name + "_" + Math.random().toString(36).slice(2, 10), customization: { name } })); res(ws); };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type !== "state") console.log(T(), name, "msg", m.type, m.event?.e ?? "", m.event?.text ?? ""); else { const v=m.view; console.log(T(), name, "state players", v.players.map(p=>p.customization.name+(p.connected?"":"(off)")+(p.left?"(left)":"")).join(",")); } };
  ws.onclose = (e) => console.log(T(), name, "CLOSED", e.code, e.reason);
  ws.onerror = () => console.log(T(), name, "error");
});
const a = await mk("A"); const b = await mk("B");
setTimeout(() => { console.log(T(), "done"); a.close(); b.close(); process.exit(0); }, Number(process.env.SECS ?? 300) * 1000);
