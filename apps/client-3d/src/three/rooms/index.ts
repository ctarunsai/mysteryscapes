import type { RoomId } from "@mysteryscapes/game-core";
import type { BuildCtx, BuiltRoom } from "./types";
import { buildStudy } from "./study";
import { buildLighthouse } from "./lighthouse";
import { buildConservatory } from "./conservatory";

export const ROOM_BUILDERS: Record<RoomId, (ctx: BuildCtx) => Promise<BuiltRoom>> = {
  study: buildStudy,
  lighthouse: buildLighthouse,
  conservatory: buildConservatory,
};
export type { BuiltRoom, Interactable } from "./types";
