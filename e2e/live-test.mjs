/**
 * LIVE multiplayer test against a deployed client (Cloudflare Pages) + server (Worker/Durable Objects).
 * Complements play-through.mjs (run that too with BASE_URL=<pages url> for the 3->4 player + dev-ads flow).
 *
 *   BASE_URL=https://mysteryscapes.pages.dev SERVER_URL=https://mysteryscapes-server.<sub>.workers.dev \
 *   SCREENSHOT_DIR=/path/to/live node --import tsx e2e/live-test.mjs
 *
 * Covers: 2-player run of both rooms (join by typed code), 3-player run incl. a phone-sized browser
 * (join by invite link), roles/ready, private clues, chat/emote/ping, hint modal (free token, coins, no-ads build),
 * reconnect after a dropped socket, different puzzles per run, console/CORS/WebSocket errors, round-trip latency,
 * and a scan of every WebSocket frame for seeds/answers/tokens.
 */
import { chromium, devices } from "playwright";
import WebSocket from "ws";
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { join } from "node:path";
import { getRoom } from "../packages/game-core/src/index.ts";
import { root, log, sleep, stats, check, view, waitView, shot, clickCanvasObject, setShotDir, playRoom } from "./lib.mjs";

const BASE = (process.env.BASE_URL ?? "").replace(/\/$/, "");
const SERVER = (process.env.SERVER_URL ?? "").replace(/\/$/, "");
if (!BASE || !SERVER) {
  console.error("Set BASE_URL (client) and SERVER_URL (worker)");
  process.exit(2);
}
const SHOTS = process.env.SCREENSHOT_DIR ?? join(root, "e2e", "screenshots", "live");
setShotDir(SHOTS);

const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  check(ok, `${name}${detail ? ` — ${detail}` : ""}`);
}

const players = [];
async function newPlayer(browser, name, ctxOpts = { viewport: { width: 1440, height: 900 } }) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const p = { name, page, frames: [], sent: [], errors: [], sockets: 0 };
  page.on("pageerror", (e) => p.errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/favicon/.test(t)) return;
    p.errors.push(`console: ${t}`);
  });
  page.on("requestfailed", (r) => {
    if (/favicon/.test(r.url())) return;
    p.errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`);
  });
  page.on("websocket", (ws) => {
    p.sockets++;
    ws.on("framereceived", (f) => p.frames.push({ t: Date.now(), payload: String(f.payload) }));
    ws.on("framesent", (f) => p.sent.push({ t: Date.now(), payload: String(f.payload) }));
    ws.on("socketerror", (e) => p.errors.push(`socketerror: ${e}`));
  });
  players.push(p);
  return p;
}

async function setupMenu(p, url, color) {
  await p.page.goto(url);
  await p.page.fill("[data-testid=name-input]", p.name);
  await p.page.press("[data-testid=name-input]", "Tab");
  if (color) await p.page.click(`[data-testid=opt-color-${color}]`);
}

const answers = []; // { session, answer, t }
const signatures = {}; // label -> [pub json per lock]
const onAnswerFor = (session, label) => (pub, answer, t) => {
  answers.push({ session, answer, t });
  (signatures[label] ??= []).push(JSON.stringify({ kind: pub.kind, title: pub.title, prompt: pub.prompt, input: pub.input }));
};

async function chatLatency(from, to, text) {
  const t0 = Date.now();
  await from.page.fill("[data-testid=chat-input]", text);
  await from.page.press("[data-testid=chat-input]", "Enter");
  await waitView(to.page, (v) => v.chat.some((c) => c.text === text), "chat arrives");
  return Date.now() - t0;
}

async function wsLatency() {
  const out = { http: [], chat: [], cors: null, preflight: null };
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    await fetch(`${SERVER}/api/health`, { headers: { Origin: BASE } });
    out.http.push(Date.now() - t0);
  }
  const res = await fetch(`${SERVER}/api/rooms`, { method: "POST", headers: { Origin: BASE } });
  out.cors = res.headers.get("access-control-allow-origin");
  const pre = await fetch(`${SERVER}/api/rooms`, { method: "OPTIONS", headers: { Origin: BASE, "Access-Control-Request-Method": "POST" } });
  out.preflight = { status: pre.status, allow: pre.headers.get("access-control-allow-origin") };
  const { roomCode } = await res.json();
  const ws = new WebSocket(`${SERVER.replace(/^http/, "ws")}/ws/${roomCode}`, { headers: { Origin: BASE } });
  const waiters = [];
  ws.on("message", (d) => {
    const m = JSON.parse(String(d));
    for (const w of [...waiters]) {
      if (!w.pred(m)) continue;
      waiters.splice(waiters.indexOf(w), 1);
      w.res(m);
    }
  });
  const wait = (pred) => new Promise((res, rej) => (waiters.push({ pred, res }), setTimeout(() => rej(new Error("ws timeout")), 8000)));
  const tOpen = Date.now();
  await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
  out.connect = Date.now() - tOpen;
  ws.send(JSON.stringify({ type: "hello", profileId: `live-latency-${Date.now().toString(36)}`, customization: { name: "Probe", color: "mint", body: "round", hat: "none" } }));
  out.protocol = (await wait((m) => m.type === "welcome")).protocol;
  out.roomCode = roomCode;
  // round trip = client message -> Durable Object -> state broadcast back (ready toggles are not rate limited)
  for (let i = 0; i < 15; i++) {
    const ready = i % 2 === 0;
    const t0 = performance.now();
    ws.send(JSON.stringify({ type: "set_ready", ready }));
    await wait((m) => m.type === "state" && m.view.players[0]?.ready === ready);
    out.chat.push(Math.round(performance.now() - t0));
  }
  ws.send(JSON.stringify({ type: "leave" }));
  ws.close();
  return out;
}
const stat = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return { min: s[0], median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))], max: s[s.length - 1] };
};

const HEARTBEAT_FRAMES = new Set(["hb", "hb-ack"]);
const FORBIDDEN_KEYS = new Set(["seed", "answer", "answers", "holder", "holders", "profileId", "secret"]);
function scanFrames(p) {
  const problems = [];
  const walk = (v, path, msg) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, msg));
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        if (FORBIDDEN_KEYS.has(k)) problems.push(`${p.name}: key "${k}" at ${path}.${k}`);
        if (k === "token" && msg.type !== "welcome") problems.push(`${p.name}: token outside welcome at ${path}`);
        walk(x, `${path}.${k}`, msg);
      }
  };
  const strings = (v, acc = []) => {
    if (typeof v === "string") acc.push(v);
    else if (Array.isArray(v)) v.forEach((x) => strings(x, acc));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, acc));
    return acc;
  };
  for (const f of p.frames) {
    // Playtest 1 keep-alive: the server (Cloudflare auto-response) answers the client's plain-text "hb" with "hb-ack".
    if (HEARTBEAT_FRAMES.has(f.payload)) continue;
    let m;
    try {
      m = JSON.parse(f.payload);
    } catch {
      problems.push(`${p.name}: non-JSON frame ${JSON.stringify(String(f.payload).slice(0, 40))}`);
      continue;
    }
    walk(m, "$", m);
    const strs = strings(m);
    for (const a of answers) {
      if (a.session !== p.session || f.t >= a.t) continue;
      // answers are upper-case words / digit strings / glyph strings / comma lists; match case-sensitively as a whole token
      // (room objects such as the Lighthouse's "anchor" / "Old Anchor" share words with the cipher pool but are not answers)
      const re = new RegExp(`(^|[^A-Za-z0-9])${a.answer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9])`);
      const hit = strs.find((s) => s === a.answer || (a.answer.length >= 4 && re.test(s)));
      if (hit) problems.push(`${p.name}: answer "${a.answer}" visible before it was submitted in "${hit.slice(0, 80)}"`);
    }
  }
  return problems;
}

async function hintCheckNoAds(p, label) {
  await p.page.click("[data-testid=hint]");
  await p.page.waitForSelector("[data-testid=hint-modal]");
  const adBtn = p.page.locator("[data-testid=hint-ad]");
  const disabled = await adBtn.isDisabled();
  const txt = await adBtn.textContent();
  record(`${label}: hint modal offers ad + coins; ad path disabled on the no-ads production build`, disabled && /unavailable/i.test(txt), `"${txt.trim()}"`);
  return p.page.locator("[data-testid=hint-coins]");
}

/** Everything the live test creates on production, removed at the end through the admin endpoints. */
const cleanup = { rooms: [], feedback: [] };
async function cleanupLive() {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return log("cleanup skipped (no ADMIN_TOKEN): test rooms expire on their own after 30 min idle");
  const auth = { Authorization: `Bearer ${token}`, Origin: BASE };
  let fb = 0;
  let rooms = 0;
  for (const id of cleanup.feedback) if ((await fetch(`${SERVER}/api/feedback/${id}`, { method: "DELETE", headers: auth }).catch(() => null))?.ok) fb++;
  for (const code of new Set(cleanup.rooms.filter(Boolean))) if ((await fetch(`${SERVER}/api/rooms/${code}`, { method: "DELETE", headers: auth }).catch(() => null))?.ok) rooms++;
  record("cleanup: test feedback and rooms removed from production", fb === cleanup.feedback.length && rooms === new Set(cleanup.rooms.filter(Boolean)).size, `${fb}/${cleanup.feedback.length} feedback, ${rooms} rooms`);
}

async function main() {
  log("client:", BASE, "server:", SERVER);
  const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  const lat = {};
  try {
    // ---------- 0. Server reachability, CORS, latency ----------
    const l = await wsLatency();
    lat.http = stat(l.http);
    lat.wsChat = stat(l.chat);
    lat.connect = l.connect;
    record("CORS: API allows the Pages origin", l.cors === "*" || l.cors === BASE, `allow-origin=${l.cors}; preflight ${l.preflight.status} ${l.preflight.allow}`);
    record("server speaks protocol v3", l.protocol === 3, `welcome.protocol=${l.protocol}`);
    cleanup.rooms.push(l.roomCode);
    // origin allow-list: other sites can neither create rooms nor open sockets
    const evil = "https://evil.example";
    const evilPost = await fetch(`${SERVER}/api/rooms`, { method: "POST", headers: { Origin: evil } });
    const evilWs = await new Promise((res) => {
      const w = new WebSocket(`${SERVER.replace(/^http/, "ws")}/ws/${l.roomCode}`, { headers: { Origin: evil } });
      w.once("open", () => (w.close(), res("opened")));
      w.once("unexpected-response", (_q, r) => res(`refused ${r.statusCode}`));
      w.once("error", (e) => res(`error ${e.message}`));
    });
    record("origin check: foreign Origin refused for room creation and WebSocket", evilPost.status === 403 && evilWs !== "opened", `POST ${evilPost.status}, WS ${evilWs}`);
    // feedback: submit one clearly-labelled test entry, read it back through the admin endpoint
    const fbText = `[LIVE TEST - ignore] automated check ${new Date().toISOString()}`;
    const fbPost = await fetch(`${SERVER}/api/feedback`, { method: "POST", headers: { Origin: BASE, "Content-Type": "application/json" }, body: JSON.stringify({ kind: "idea", client: "2d", text: fbText + " <b>html stripped?</b>", roomId: "study", protocolVersion: 3, viewport: "1440x900", userAgent: "live-test", guestId: "fb_livetest_probe" }) });
    const fbJson = await fbPost.json().catch(() => ({}));
    if (fbJson.id) cleanup.feedback.push(fbJson.id);
    record("feedback: POST /api/feedback accepted", fbPost.status === 201 && !!fbJson.id, `status ${fbPost.status} id ${fbJson.id ?? fbJson.error}`);
    const fbAnon = await fetch(`${SERVER}/api/feedback`);
    record("feedback: admin GET refused without the token", fbAnon.status === 401, `status ${fbAnon.status}`);
    if (process.env.ADMIN_TOKEN) {
      const fbGet = await fetch(`${SERVER}/api/feedback?limit=20&kind=idea`, { headers: { Authorization: `Bearer ${process.env.ADMIN_TOKEN}` } });
      const items = fbGet.ok ? (await fbGet.json()).items : [];
      const mine = items.find((x) => x.id === fbJson.id);
      record("feedback: admin GET returns the test entry, HTML stripped, guest id hashed", !!mine && !/[<>]/.test(mine.text) && !JSON.stringify(mine).includes("fb_livetest_probe"), mine ? `"${mine.text}"` : `status ${fbGet.status}`);
    } else record("feedback: admin GET (ADMIN_TOKEN not provided to the test)", false);
    record("WebSocket round-trip latency measured (box → Cloudflare edge)", lat.wsChat.median < 1500, `message→state round trip median ${lat.wsChat.median} ms, p95 ${lat.wsChat.p95} ms; /api/health median ${lat.http.median} ms; WS connect ${l.connect} ms`);

    // ---------- A. Two players, both rooms, join by typed code ----------
    log("=== Session A: 2 players (join by code) ===");
    const a1 = await newPlayer(browser, "Asha");
    const a2 = await newPlayer(browser, "Ravi");
    a1.session = a2.session = "A";
    await setupMenu(a1, BASE, "ruby");
    await a1.page.click("[data-testid=create-room]");
    const codeA = (await waitView(a1.page, (v) => v.phase === "lobby", "A host lobby")).roomCode;
    cleanup.rooms.push(codeA);
    record("create room on live server", /^[A-Z2-9]{5}$/.test(codeA), `code ${codeA}`);
    await setupMenu(a2, BASE, "mint");
    await a2.page.fill("[data-testid=join-code]", codeA.toLowerCase());
    await a2.page.click("[data-testid=join-room]");
    await waitView(a1.page, (v) => v.players.length === 2, "2 players");
    record("join by typing the room code", true);
    await a2.page.click("[data-testid=role-engineer]");
    await a1.page.click("[data-testid=room-select-study]");
    for (const p of [a1, a2]) await p.page.click("[data-testid=ready]");
    const lvA = await waitView(a1.page, (v) => v.players.every((p) => p.ready) && v.players.some((p) => p.role === "engineer"), "A ready");
    record("lobby: roles chosen + ready-up synced", new Set(lvA.players.map((p) => p.role)).size === 2, lvA.players.map((p) => `${p.customization.name}=${p.role}`).join(", "));
    await shot(a1.page, "A01-lobby-2-players.png");
    await a1.page.click("[data-testid=start]");
    const chatMs = [];
    await playRoom([a1.page, a2.page], "study", "A·Study (2p)", {
      0: async (pub, perPlayer) => {
        record("A·Study: private clues differ per player", perPlayer[0].join() !== perPlayer[1].join() && perPlayer.every((c) => c.length > 0), perPlayer.map((c) => c.length).join(" / ") + " clues");
        for (let i = 0; i < 3; i++) chatMs.push(await chatLatency(a2, a1, `live chat ${i} ${Date.now().toString(36)}`));
        await a1.page.click("[data-testid=emote-2]");
        await a1.page.keyboard.down("Shift");
        await clickCanvasObject(a1.page, "study", getRoom("study").devices[pub.kind]);
        await a1.page.keyboard.up("Shift");
        await sleep(400);
        record("chat delivered between players", chatMs.length === 3, `browser→browser chat ${chatMs.join(", ")} ms`);
        await a1.page.click("[data-testid=hint]");
        await a1.page.click("[data-testid=hint-token]");
        await waitView(a1.page, (v) => v.run.hints.length === 1, "token hint");
        record("hint modal: free token reveals a hint", true);
        await shot(a2.page, "A02-study-ravi-private-clues-chat.png");
      },
      1: async () => {
        // simulate a dropped socket (not a reload): the client must auto-reconnect and resume its seat
        const before = await view(a2.page);
        const socketsBefore = a2.sockets;
        await a2.page.evaluate(() => window.__mysteryscapes.drop());
        await waitView(a1.page, (v) => v.players.find((p) => p.id === before.you)?.connected === false, "host sees Ravi drop", 8000).catch(() => null);
        const t0 = Date.now();
        await waitView(a1.page, (v) => v.players.find((p) => p.id === before.you)?.connected === true, "Ravi back", 20000);
        const after = await waitView(a2.page, (v) => v.phase === "playing" && v.serverNow > before.serverNow, "Ravi view", 10000);
        record(
          "reconnect after dropped socket keeps seat + private clues",
          a2.sockets > socketsBefore && after.you === before.you && JSON.stringify(after.myClues.map((c) => c.id)) === JSON.stringify(before.myClues.map((c) => c.id)),
          `new socket #${a2.sockets}, back in ~${Date.now() - t0} ms after host noticed`,
        );
        await a1.page.click("[data-testid=hint]");
        await a1.page.click("[data-testid=hint-token]");
        await waitView(a1.page, (v) => v.run.hintTokens === 0, "tokens used");
        await sleep(300);
        await hintCheckNoAds(a1, "A·Study");
        await shot(a1.page, "A03-hint-modal-no-ads-build.png");
        await a1.page.click("[data-testid=hint-cancel]");
      },
    }, onAnswerFor("A", "A-study"));
    await sleep(300);
    await shot(a1.page, "A04-study-escaped.png");
    const rA = (await view(a1.page)).result;
    const walletA = (await view(a1.page)).wallet.coins;
    record("2 players escape The Study", rA.escaped, `${rA.stars}★ score ${rA.score} +${rA.coins} coins, wallet ${walletA}`);
    record("no-ads build: rewarded bonus button disabled", await a1.page.locator("[data-testid=bonus-ad]").isDisabled());
    await a1.page.click("[data-testid=next-room]");
    await waitView(a1.page, (v) => v.phase === "lobby", "back to lobby");
    record("no interstitial on the no-ads build", (await a2.page.locator("[data-testid=ad-overlay-interstitial]").count()) === 0);
    for (const p of [a1, a2]) await p.page.click("[data-testid=ready]");
    await waitView(a1.page, (v) => v.players.every((p) => p.ready) && v.selectedRoom === "lighthouse", "A ready 2");
    await a1.page.click("[data-testid=start]");
    await playRoom([a1.page, a2.page], "lighthouse", "A·Lighthouse (2p)", {
      0: async () => {
        await a1.page.click("[data-testid=hint]");
        await a1.page.click("[data-testid=hint-token]");
        await waitView(a1.page, (v) => v.run.hints.length === 1, "lh token 1");
      },
      1: async () => {
        await a1.page.click("[data-testid=hint]");
        await a1.page.click("[data-testid=hint-token]");
        await waitView(a1.page, (v) => v.run.hintTokens === 0, "lh tokens used");
      },
      2: async () => {
        await sleep(200);
        const coinsBtn = await hintCheckNoAds(a1, "A·Lighthouse");
        const before = (await view(a1.page)).wallet.coins;
        if (before >= 15) {
          await shot(a1.page, "A05-hint-modal-coins.png");
          await coinsBtn.click();
          const v = await waitView(a1.page, (v) => v.run.hints.length === 1 && v.wallet.coins === before - 15, "coin hint", 8000).catch(() => null);
          record("hint modal: coins path (server deducts 15 coins, reveals a hint)", !!v, `${before} → ${v?.wallet.coins}`);
        } else record("hint modal: coins path", false, `only ${before} coins`);
      },
    }, onAnswerFor("A", "A-lighthouse"));
    await sleep(300);
    await shot(a1.page, "A06-lighthouse-escaped.png");
    const rA2 = (await view(a1.page)).result;
    record("2 players escape the Lighthouse Cellar", rA2.escaped, `${rA2.stars}★ score ${rA2.score} +${rA2.coins} coins`);

    // ---------- B. Three players incl. a phone, invite link ----------
    log("=== Session B: 3 players incl. mobile (invite link) ===");
    const b1 = await newPlayer(browser, "Meera");
    const b2 = await newPlayer(browser, "Karthik");
    const b3 = await newPlayer(browser, "Phone", { ...devices["iPhone 13"] });
    for (const p of [b1, b2, b3]) p.session = "B";
    await setupMenu(b1, BASE, "violet");
    await b1.page.click("[data-testid=create-room]");
    const codeB = (await waitView(b1.page, (v) => v.phase === "lobby", "B lobby")).roomCode;
    cleanup.rooms.push(codeB);
    const invite = await b1.page.evaluate(() => window.location.href);
    record("lobby URL is a shareable invite link", invite.includes(`room=${codeB}`), invite);
    for (const [p, col] of [[b2, "sun"], [b3, "mint"]]) {
      await setupMenu(p, `${BASE}/?room=${codeB}`, col);
      const pre = await p.page.inputValue("[data-testid=join-code]");
      await p.page.click("[data-testid=join-room]");
      await waitView(p.page, (v) => v.phase === "lobby", `${p.name} lobby`);
      record(`${p.name}: joins via invite link (code pre-filled)`, pre === codeB);
    }
    const overflow = await b3.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    record("mobile viewport: lobby fits (no horizontal overflow)", overflow <= 2, `overflow ${overflow}px at ${devices["iPhone 13"].viewport.width}px wide`);
    await shot(b3.page, "B01-mobile-lobby.png");
    for (const p of [b1, b2, b3]) await p.page.click("[data-testid=ready]");
    await b1.page.click("[data-testid=room-select-study]");
    await waitView(b1.page, (v) => v.players.length === 3 && v.players.every((p) => p.ready) && v.selectedRoom === "study", "B ready");
    await b1.page.click("[data-testid=start]");
    await waitView(b3.page, (v) => v.phase === "playing", "phone playing");
    await sleep(800);
    const canvasBox = await b3.page.locator("[data-testid=stage] canvas").boundingBox();
    record("mobile viewport: game canvas renders on screen", !!canvasBox && canvasBox.width > 200 && canvasBox.x >= -1, canvasBox ? `${Math.round(canvasBox.width)}×${Math.round(canvasBox.height)}` : "missing");
    const scrollY = await b3.page.evaluate(() => window.scrollY);
    const cluePanel = await b3.page.locator("[data-testid=clue-list-empty], [data-testid=clue-list]").count();
    record("mobile viewport: bottom-sheet tabs + first-run coach shown", await b3.page.locator(".side-tabs").isVisible(), `coach ${await b3.page.locator("[data-testid=coach]:visible").count() ? "shown" : "not shown"}`);
    record("mobile viewport: play screen opens at the top with the clue panel rendered", scrollY === 0 && cluePanel === 1, `scrollY ${scrollY}, clue panel ${cluePanel ? "shown" : "missing"}`);
    await shot(b3.page, "B02-mobile-in-game.png");
    const firstHiding = getRoom("study").objects.find((o) => o.kind === "hiding").id;
    await b3.page.tap(`[data-testid=search-${firstHiding}]`);
    await waitView(b1.page, (v) => v.run.searched.some((s) => s.objectId === firstHiding && s.by.length >= 1), "phone tap search");
    record("mobile viewport: tapping search works and syncs", true);
    await playRoom([b1.page, b2.page, b3.page], "study", "B·Study (3p)", {
      0: async (_pub, perPlayer) => {
        record("B·Study: clues split across ≥2 of 3 players, none duplicated", perPlayer.filter((c) => c.length).length >= 2 && new Set(perPlayer.flat()).size === perPlayer.flat().length, perPlayer.map((c) => c.length).join(" / "));
        await b3.page.tap("[data-testid=emote-0]");
        await b2.page.click("[data-testid=quick-0]");
        await waitView(b3.page, (v) => v.chat.length >= 1, "quick phrase on phone");
        await shot(b3.page, "B03-mobile-clues-chat.png");
        const spot = getRoom("study").objects.filter((o) => o.kind === "hiding")[1].id;
        await b3.page.tap(`[data-testid=search-${spot}]`);
        await b3.page.waitForSelector(`[data-testid=closeup][data-object=${spot}]`, { timeout: 60000 }).catch(() => {});
        await sleep(1500);
        await shot(b3.page, "B03b-mobile-closeup.png");
        await b3.page.keyboard.press("Escape");
        await sleep(500);
      },
    }, onAnswerFor("B", "B-study"));
    const rB = (await view(b1.page)).result;
    record("3 players (one on a phone) escape The Study", rB.escaped, `${rB.stars}★ score ${rB.score}`);
    await shot(b1.page, "B04-study-escaped-3p.png");

    const sA = signatures["A-study"].join("|");
    const sB = signatures["B-study"].join("|");
    const kindsA = signatures["A-study"].map((s) => JSON.parse(s).kind).join(",");
    const kindsB = signatures["B-study"].map((s) => JSON.parse(s).kind).join(",");
    record("two runs of the same room generate different puzzles", sA !== sB, `run A: ${kindsA}; run B: ${kindsB}`);

    // ---------- Frame scan + errors ----------
    let total = 0;
    let bytes = 0;
    const problems = [];
    for (const p of players) {
      total += p.frames.length;
      bytes += p.frames.reduce((n, f) => n + f.payload.length, 0);
      problems.push(...scanFrames(p));
    }
    record("no seed / answer / other players' tokens in any WebSocket frame", problems.length === 0 && total > 0, `${total} frames (${Math.round(bytes / 1024)} KB) scanned${problems.length ? ": " + problems.slice(0, 5).join(" | ") : ""}`);
    const errs = players.flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
    const benign = errs.filter((e) => /WebSocket is closed before|WebSocket connection to .* failed/.test(e));
    const real = errs.filter((e) => !benign.includes(e));
    record("no console errors, failed requests, CORS or WebSocket errors", real.length === 0, real.length ? real.slice(0, 6).join(" | ") : benign.length ? `${benign.length} expected socket-close notices from the simulated drop` : "clean");
  } catch (e) {
    stats.failures++;
    record("live run completed without crashing", false, String(e.message ?? e));
    log("✘ ERROR", e.stack ?? e);
    for (const [i, p] of players.entries()) await p.page.screenshot({ path: join(SHOTS, `zz-live-failure-${i + 1}-${p.name}.png`) }).catch(() => {});
  } finally {
    await browser.close();
    await cleanupLive();
  }
  writeFileSync(join(SHOTS, "live-results.json"), JSON.stringify({ base: BASE, server: SERVER, at: new Date().toISOString(), latency: lat, results }, null, 2));
  log(stats.failures ? `LIVE: FAILED with ${stats.failures} problem(s)` : "LIVE: ALL CHECKS PASSED");
  process.exit(stats.failures ? 1 : 0);
}

main();
