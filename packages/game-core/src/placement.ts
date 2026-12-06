import type { Fact, Fragment } from "./types";
import type { RoomDef } from "./content/rooms";
import { getTemplate } from "./puzzles";

/** Turn facts into fragments: who holds each clue and where it is hidden. */
export function placeFragments(
  puzzleId: string,
  facts: Fact[],
  holders: number[],
  objectIds: string[],
  room: RoomDef,
): Fragment[] {
  const tpl = (f: Fact) => {
    for (const kind of room.pool) {
      const text = getTemplate(kind).describe(f, room);
      if (text) return text;
    }
    return "";
  };
  return facts.map((fact, i) => ({
    id: `${puzzleId}f${i}`,
    puzzleId,
    holder: holders[i],
    objectId: objectIds[i],
    fact,
    text: tpl(fact),
  }));
}

