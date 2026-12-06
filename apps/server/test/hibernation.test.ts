import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import {
  MemoryProfileStore,
  type ClientView,
  type ServerMessage,
} from "@mysteryscapes/game-core";
import { RoomSession, type Conn } from "../src/session";

const deps = (store: MemoryProfileStore) => ({
  store,
  now: () => Date.now(),
  randomHex: (n: number) => randomBytes(n).toString("hex"),
  random: Math.random,
});

function fakeConn() {
  const views: ClientView[] = [];
  const conn: Conn = {
    send: (d: string) => {
      const m = JSON.parse(d) as ServerMessage;
      if (m.type === "state") views.push(m.view);
    },
    close: () => {},
  };
  return { conn, views };
}

describe("Durable Object hibernation", () => {
  it("state views still carry every player's wallet after the session is rebuilt from a snapshot", async () => {
    const store = new MemoryProfileStore();
    const profA = "p_" + "a".repeat(20);
    const profB = "p_" + "b".repeat(20);
    await store.addCoins(profA, 30, "test");
    await store.addCoins(profB, 15, "test");

    const s1 = new RoomSession("ABCDE", deps(store));
    const a = fakeConn();
    const b = fakeConn();
    s1.connect(a.conn);
    s1.connect(b.conn);
    await s1.receive(
      a.conn,
      JSON.stringify({ type: "hello", profileId: profA, customization: {} }),
    );
    await s1.receive(
      b.conn,
      JSON.stringify({ type: "hello", profileId: profB, customization: {} }),
    );
    const idA = s1.state.players[0].id;
    const idB = s1.state.players[1].id;

    // Hibernation: a fresh session object from the stored snapshot, sockets re-attached by player id.
    const s2 = new RoomSession(
      "ABCDE",
      deps(store),
      structuredClone(s1.state),
      false,
    );
    const a2 = fakeConn();
    const b2 = fakeConn();
    s2.connect(a2.conn, idA);
    s2.connect(b2.conn, idB);
    await s2.receive(
      a2.conn,
      JSON.stringify({ type: "set_ready", ready: true }),
    );

    expect(a2.views.at(-1)?.wallet?.coins).toBe(30);
    expect(b2.views.at(-1)?.wallet?.coins).toBe(15);
  });
});
