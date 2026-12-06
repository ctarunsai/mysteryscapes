/**
 * Every third-party asset used by the 3D client. All are CC0 1.0 (public domain).
 * `npm run assets -w @mysteryscapes/client-3d` downloads + optimises them into public/assets/
 * (meshopt geometry, KTX2/Basis textures capped at 1024 px). ASSETS.md is generated from this list.
 */
export const POLYHAVEN_MODELS = [
  // id, out name, used for, [max texture px], [meshopt simplify error (fraction of extent), for dense scans]
  ["vintage_grandfather_clock_01", "study/astro_clock", "Study: astronomical clock (moon-phase dial)"],
  ["GreenChair_01", "study/armchair", "Study: armchair"],
  ["vintage_cabinet_01", "study/display_case", "Study: curiosity cabinet / display case", 1024, 0.001],
  ["fancy_picture_frame_02", "study/portrait_frame", "Study: gilded portrait frame (canvas replaced by our portrait)"],
  ["Chandelier_01", "study/chandelier", "Study: chandelier"],
  ["mantel_clock_01", "study/mantel_clock", "Study: mantel clock on the fireplace", 512, 0.001],
  ["vintage_oil_lamp", "study/oil_lamp", "Study: desk oil lamp", 512],
  ["ceramic_pot", "study/fern_pot", "Study: pot for the fern", 512],
  ["treasure_chest", "lighthouse/sea_chest", "Lighthouse: the keeper's sea chest", 1024, 0.001],
  ["lifebuoy", "lighthouse/lifebuoy", "Lighthouse: lifebuoy on the wall", 512],
  ["vintage_radio_transceiver", "lighthouse/telegraph", "Lighthouse: telegraph / radio set", 1024, 0.001],
  ["Lantern_01", "lighthouse/lantern", "Lighthouse: hanging oil lantern", 512, 0.001],
  ["wooden_ladder", "lighthouse/ladder", "Lighthouse: ladder to the hatch"],
  ["WoodenTable_01", "lighthouse/table", "Lighthouse: chart table"],
];

export const TEVY_MODELS = [
  // slug, lod, out name, used for
  ["library-oak-bookcase", 0, "study/bookshelf", "Study: oak bookcase"],
  ["scholars-writing-desk", 0, "study/desk", "Study: writing desk"],
  ["persian-wool-rug", 1, "study/rug", "Study: Persian rug"],
  ["male-fern", 1, "study/fern", "Study: potted fern"],
  ["brass-candelabra", 0, "study/candelabra", "Study: candelabra on the mantel"],
  ["upright-book-row", 0, "common/book_row", "Both rooms: rows of books on shelves / mantel"],
  ["lying-book-stack", 0, "common/book_stack", "Both rooms: book stacks"],
  ["open-book", 0, "common/open_book", "Study: open book on the desk"],
  ["wooden-barrel", 1, "lighthouse/barrel", "Lighthouse: barrels"],
  ["coiled-rope", 0, "lighthouse/rope", "Lighthouse: coiled ropes"],
  ["ship-anchor", 1, "lighthouse/anchor", "Lighthouse: old anchor and chain"],
  ["pine-supply-crate", 1, "lighthouse/crate", "Lighthouse: supply crate"],
  ["bookshelf", 0, "lighthouse/logbook_shelf", "Lighthouse: logbook shelf (painted bookshelf)"],
  ["closed-leather-spellbook", 1, "lighthouse/logbook", "Lighthouse: the keeper's logbook"],
  ["dungeon-oak-door", 0, "lighthouse/hatch", "Lighthouse: iron-strapped storm door"],
  ["storm-lantern", 0, "lighthouse/storm_lantern", "Lighthouse: hurricane lanterns"],
  ["fishing-landing-net", 0, "lighthouse/landing_net", "Lighthouse: landing net under the nets"],
  ["casual-walker", 0, "characters/casual_walker", "Player character (body: classic)"],
  ["hiker", 0, "characters/hiker", "Player character (body: round)"],
  ["dog-walker", 0, "characters/dog_walker", "Player character (body: tall)"],
  ["cyclist", 0, "characters/cyclist", "Player character (body: tiny)"],
];

/** Poly Haven PBR texture sets: diffuse (sRGB), normal (GL), ARM (AO/rough/metal). */
export const POLYHAVEN_TEXTURES = [
  ["herringbone_parquet", "Study floor"],
  ["dark_wood", "Study wainscot panelling, door, mantel"],
  ["painted_plaster_wall", "Study upper walls (tinted green)"],
  ["red_brick", "Study fireplace firebox"],
  ["large_sandstone_blocks", "Study fireplace surround"],
  ["metal_plate", "Study wall safe"],
  ["white_plaster_02", "Study ceiling"],
  ["seaworn_sandstone_brick", "Lighthouse walls"],
  ["seaworn_stone_tiles", "Lighthouse floor"],
  ["weathered_planks", "Lighthouse ceiling beams / platforms"],
  ["rusty_metal_02", "Lighthouse ironwork, porthole ring, gear backplate"],
];

export const POLYHAVEN_HDRIS = [
  ["reading_room", "Study image-based lighting (reflections only, not shown as background)"],
  ["storeroom", "Lighthouse image-based lighting"],
];
