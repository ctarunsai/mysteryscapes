/**
 * Floor plans (walkable areas, obstacles, approach points) for each room, in 960x540 stage units.
 * Traced from the realistic room art (apps/client/public/assets/rooms/*). A 3D client can reuse the same
 * plan as its navigation area (x = left/right, y = depth).
 */
import type { RoomId, Vec2 } from "../types";
import type { FloorPlan } from "../movement";

const P = (pts: [number, number][]): Vec2[] => pts.map(([x, y]) => ({ x, y }));

const STUDY_PLAN: FloorPlan = {
  walkable: P([[20, 352], [255, 343], [600, 340], [700, 352], [870, 398], [946, 462], [946, 534], [14, 534]]),
  obstacles: [
    P([[14, 352], [112, 352], [112, 420], [14, 420]]), // potted fern
    P([[252, 330], [502, 330], [502, 392], [252, 392]]), // writing desk (against the wall)
    P([[696, 350], [874, 350], [874, 403], [696, 403]]), // armchair
    P([[864, 394], [960, 394], [960, 456], [864, 456]]), // globe stand
  ],
  spawn: P([[470, 470], [560, 480], [380, 488], [650, 492]]),
  approach: {
    bookshelf: { x: 132, y: 372, facing: "NW" },
    portrait: { x: 236, y: 360, facing: "N" },
    display_case: { x: 182, y: 366, facing: "N" },
    plant: { x: 128, y: 440, facing: "W" },
    desk: { x: 318, y: 410, facing: "N" },
    typewriter: { x: 436, y: 408, facing: "N" },
    astro_clock: { x: 372, y: 412, facing: "N" },
    door: { x: 538, y: 360, facing: "N" },
    fireplace: { x: 648, y: 368, facing: "N" },
    safe: { x: 842, y: 416, facing: "NE" },
    armchair: { x: 762, y: 424, facing: "N" },
    globe: { x: 852, y: 476, facing: "NE" },
    rug: { x: 560, y: 452, facing: "S" },
  },
  depth: { yBack: 340, yFront: 540, hBack: 205, hFront: 300 },
};

const LIGHTHOUSE_PLAN: FloorPlan = {
  walkable: P([[86, 366], [540, 362], [700, 370], [842, 394], [950, 455], [950, 534], [8, 534], [8, 482], [52, 400]]),
  obstacles: [
    P([[48, 398], [286, 398], [286, 480], [48, 480]]), // sea chest
    P([[430, 424], [648, 424], [648, 480], [430, 480]]), // tide gears plinth
    P([[540, 352], [706, 352], [706, 372], [540, 372]]), // telegraph table legs
    P([[660, 366], [836, 366], [836, 413], [660, 413]]), // supply crate
    P([[795, 405], [956, 405], [956, 456], [795, 456]]), // anchor
    P([[268, 352], [352, 352], [352, 374], [268, 374]]), // signal lamp tripod
  ],
  spawn: P([[350, 500], [560, 505], [250, 512], [700, 500]]),
  approach: {
    barrels: { x: 104, y: 386, facing: "W" },
    nets: { x: 200, y: 382, facing: "N" },
    signal_lamp: { x: 312, y: 388, facing: "N" },
    door: { x: 470, y: 378, facing: "N" },
    telegraph: { x: 590, y: 384, facing: "N" },
    porthole: { x: 646, y: 386, facing: "N" },
    tide_chart: { x: 770, y: 430, facing: "N" },
    logbook: { x: 790, y: 470, facing: "NE" },
    anchor: { x: 878, y: 480, facing: "N" },
    crate: { x: 712, y: 428, facing: "N" },
    tide_gears: { x: 540, y: 496, facing: "N" },
    ropes: { x: 372, y: 480, facing: "N" },
    sea_chest: { x: 168, y: 498, facing: "N" },
  },
  depth: { yBack: 360, yFront: 540, hBack: 200, hFront: 290 },
};

export const FLOOR_PLANS: Record<RoomId, FloorPlan> = { study: STUDY_PLAN, lighthouse: LIGHTHOUSE_PLAN };

export function getFloorPlan(id: RoomId): FloorPlan | undefined {
  return FLOOR_PLANS[id];
}
