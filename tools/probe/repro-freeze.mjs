// Repro: 2 players in a live 2D room, freeze the guest page (CDP lifecycle "frozen") and watch the host's screen.
import { chromium } from "playwright";
const BASE = process.env.BASE_URL ?? "https://mysteryscapes.pages.dev";
const FREEZE_S = Number(process.env.FREEZE_S ?? 150);
const PHASE = process.env.PHASE ?? "playing";
const t0 = Date.now(); const T = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + "s";
const browser = await chromium.launch({ args: (process.env.FLAGS ?? "").split(" ").filter(Boolean) });
const mk = async () => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 } }); return c.newPage(); };
const host = await mk(), guest = await mk();
const wsLog = [];
guest.on("websocket", (ws) => { wsLog.push(`${T()} guest ws open`); ws.on("close", () => wsLog.push(`${T()} guest ws CLOSE`)); });
const v = (p) => p.evaluate(() => window.__mysteryscapes?.view ?? null);
await host.goto(BASE + "/?res=1"); await host.fill("[data-testid=name-input]", "Host"); await host.press("[data-testid=name-input]", "Tab");
await host.click("[data-testid=create-room]");
await host.waitForFunction(() => window.__mysteryscapes?.view?.phase === "lobby");
const code = (await v(host)).roomCode; console.log("room", code);
await guest.goto(`${BASE}/?room=${code}&res=1`); await guest.fill("[data-testid=name-input]", "Guest"); await guest.press("[data-testid=name-input]", "Tab");
await guest.click("[data-testid=join-room]");
await guest.waitForFunction(() => window.__mysteryscapes?.view?.phase === "lobby");
if (PHASE === "playing") {
  await host.click("[data-testid=room-select-study]");
  for (const p of [host, guest]) await p.click("[data-testid=ready]");
  await host.waitForFunction(() => window.__mysteryscapes.view.players.every((p) => p.ready));
  await host.click("[data-testid=start]");
  await host.waitForFunction(() => window.__mysteryscapes?.view?.phase === "playing" && window.__mysteryscapes.chars.length === 2, null, { timeout: 60000 });
}
const report = async () => {
  const hv = await v(host);
  const g = hv.players.find((p) => p.customization.name === "Guest");
  const chars = PHASE === "playing" ? await host.evaluate(() => window.__mysteryscapes.chars.length) : "-";
  console.log(T(), "host sees guest:", g ? `connected=${g.connected} left=${g.left}` : "GONE", "chars:", chars);
};
await report();
const cdp = await guest.context().newCDPSession(guest);
if (process.env.DROP) { await guest.evaluate(() => window.__mysteryscapes.drop()); }
console.log(T(), "FREEZE guest", FREEZE_S, "s", process.env.DROP ? "(after socket drop, as when a phone/OS suspends the tab)" : "");
await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
for (let s = 0; s < FREEZE_S; s += 15) { await new Promise((r) => setTimeout(r, 15000)); await report(); }
console.log(T(), "UNFREEZE guest");
await cdp.send("Page.setWebLifecycleState", { state: "active" });
for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 5000)); await report(); }
const gv = await v(guest).catch(() => null); console.log(T(), "guest screen:", await guest.evaluate(() => document.querySelector("[data-testid=create-room]") ? "MENU" : "game").catch(()=>"?")); console.log(T(), "guest own view phase", gv?.phase, "players", gv?.players.map((p) => p.customization.name + (p.connected ? "" : "(off)")).join(","));
console.log(wsLog.join("\n"));
await browser.close();
