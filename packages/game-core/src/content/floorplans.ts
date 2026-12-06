/**
 * Floor plans (walkable areas, obstacles, approach points) for each room, in 960x540 stage units.
 * Traced from the realistic room art (apps/client/public/assets/rooms/*). A 3D client can reuse the same
 * plan as its navigation area (x = left/right, y = depth).
 */
import type { RoomId, Vec2 } from "../types";
import type { FloorPlan } from "../movement";

const P = (pts: [number, number][]): Vec2[] => pts.map(([x, y]) => ({ x, y }));

const STUDY_PLAN: FloorPlan = {
  walkable: P([[20, 352], [120, 340], [255, 330], [600, 328], [810, 332], [900, 372], [946, 420], [946, 534], [14, 534]]),
  obstacles: [
    P([[14, 356], [100, 356], [100, 418], [14, 418]]), // potted fern
    P([[108, 328], [252, 328], [252, 354], [108, 354]]), // display case legs
    P([[258, 342], [500, 342], [500, 392], [258, 392]]), // writing desk (you can squeeze behind it)
    P([[704, 372], [888, 372], [888, 418], [704, 418]]), // wing armchair (room behind it, by the fire)
    P([[860, 394], [960, 394], [960, 458], [860, 458]]), // globe stand
  ],
  spawn: P([[470, 470], [560, 480], [380, 488], [650, 492]]),
  approach: {
    bookshelf: { x: 124, y: 378, facing: "NW" },
    portrait: { x: 238, y: 366, facing: "N" },
    display_case: { x: 182, y: 370, facing: "N" },
    plant: { x: 122, y: 442, facing: "W" },
    desk: { x: 318, y: 412, facing: "N" },
    typewriter: { x: 430, y: 410, facing: "N" },
    astro_clock: { x: 370, y: 336, facing: "N" },
    door: { x: 532, y: 346, facing: "N" },
    fireplace: { x: 660, y: 356, facing: "N" },
    safe: { x: 832, y: 354, facing: "N" },
    armchair: { x: 764, y: 438, facing: "N" },
    globe: { x: 846, y: 486, facing: "E" },
    rug: { x: 560, y: 452, facing: "S" },
  },
  depth: { yBack: 330, yFront: 540, hBack: 186, hFront: 272 },
};

const LIGHTHOUSE_PLAN: FloorPlan = {
  walkable: P([[10, 420], [100, 396], [176, 368], [300, 354], [540, 350], [720, 356], [860, 398], [950, 440], [950, 534], [10, 534]]),
  obstacles: [
    P([[52, 410], [285, 410], [285, 492], [52, 492]]), // sea chest
    P([[428, 428], [650, 428], [650, 482], [428, 482]]), // tide gears plinth
    P([[538, 345], [708, 345], [708, 390], [538, 390]]), // telegraph table
    P([[666, 368], [834, 368], [834, 414], [666, 414]]), // supply crate
    P([[800, 408], [950, 408], [950, 456], [800, 456]]), // anchor
    P([[268, 350], [354, 350], [354, 372], [268, 372]]), // signal lamp tripod
  ],
  spawn: P([[380, 505], [600, 510], [300, 520], [720, 500]]),
  approach: {
    barrels: { x: 192, y: 394, facing: "W" },
    nets: { x: 232, y: 384, facing: "N" },
    signal_lamp: { x: 312, y: 394, facing: "N" },
    door: { x: 462, y: 374, facing: "N" },
    telegraph: { x: 624, y: 404, facing: "N" },
    porthole: { x: 572, y: 400, facing: "N" },
    tide_chart: { x: 762, y: 432, facing: "N" },
    logbook: { x: 830, y: 472, facing: "NE" },
    anchor: { x: 906, y: 478, facing: "N" },
    crate: { x: 712, y: 430, facing: "N" },
    tide_gears: { x: 540, y: 502, facing: "N" },
    ropes: { x: 382, y: 478, facing: "N" },
    sea_chest: { x: 168, y: 508, facing: "N" },
  },
  depth: { yBack: 350, yFront: 540, hBack: 180, hFront: 262 },
};

const CONSERVATORY_PLAN: FloorPlan = {
  walkable: P([[150, 432], [230, 382], [420, 363], [600, 361], [690, 374], [790, 440], [960, 452], [960, 536], [150, 536], [118, 500]]),
  obstacles: [
    P([[232, 418], [410, 418], [410, 470], [232, 470]]), // stone fountain basin
    P([[660, 412], [776, 412], [776, 460], [660, 460]]), // wicker chair
    P([[815, 472], [960, 472], [960, 536], [815, 536]]), // flower pots + watering can
  ],
  spawn: P([[440, 500], [560, 505], [500, 526], [640, 500]]),
  approach: {
    palm: { x: 178, y: 440, facing: "W" },
    statue: { x: 162, y: 468, facing: "W" },
    ferns: { x: 170, y: 520, facing: "W" },
    birdcage: { x: 246, y: 394, facing: "N" },
    seed_tray: { x: 332, y: 392, facing: "N" },
    fountain: { x: 322, y: 492, facing: "N" },
    door: { x: 482, y: 374, facing: "N" },
    dye_bench: { x: 630, y: 380, facing: "N" },
    tool_locker: { x: 724, y: 400, facing: "N" },
    wicker_chair: { x: 716, y: 482, facing: "N" },
    herbarium: { x: 830, y: 460, facing: "N" },
    orchid_shelf: { x: 908, y: 462, facing: "N" },
    flower_pots: { x: 792, y: 500, facing: "E" },
    watering_can: { x: 800, y: 526, facing: "E" },
  },
  depth: { yBack: 361, yFront: 540, hBack: 176, hFront: 262 },
};

export const FLOOR_PLANS: Record<RoomId, FloorPlan> = { study: STUDY_PLAN, lighthouse: LIGHTHOUSE_PLAN, conservatory: CONSERVATORY_PLAN };

export function getFloorPlan(id: RoomId): FloorPlan | undefined {
  return FLOOR_PLANS[id];
}
