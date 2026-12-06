/**
 * Every third-party asset used by the 3D client. All are CC0 1.0 (public domain).
 * `npm run assets -w @mysteryscapes/client-3d` downloads + optimises them into public/assets/
 * (meshopt geometry, KTX2/Basis textures: 512 px for props, 1024 px only for hero devices seen in close-up).
 * ASSETS.md is generated from this list. `npm run assets:budget` checks every room stays under its download budget.
 */
export const POLYHAVEN_MODELS = [
  // id, out name, used for, [max texture px, default 512], [meshopt simplify error (fraction of extent), for dense scans]
  ["vintage_grandfather_clock_01", "study/astro_clock", "Study: astronomical clock (moon-phase dial)", 512, 0.001],
  ["GreenChair_01", "study/armchair", "Study: armchair", 512, 0.001],
  ["vintage_cabinet_01", "study/display_case", "Study: curiosity cabinet / display case", 512, 0.001],
  ["fancy_picture_frame_02", "study/portrait_frame", "Study: gilded portrait frame (canvas replaced by our portrait)", 512, 0.004],
  ["Chandelier_01", "study/chandelier", "Study: chandelier", 512, 0.004],
  ["mantel_clock_01", "study/mantel_clock", "Study: mantel clock on the fireplace", 512, 0.003],
  ["vintage_oil_lamp", "study/oil_lamp", "Study: desk oil lamp", 512, 0.002],
  ["ceramic_pot", "study/fern_pot", "Study: pot for the fern", 512, 0.002],
  ["treasure_chest", "lighthouse/sea_chest", "Lighthouse: the keeper's sea chest", 1024, 0.001],
  ["lifebuoy", "lighthouse/lifebuoy", "Lighthouse: lifebuoy on the wall", 512, 0.002],
  ["vintage_radio_transceiver", "lighthouse/telegraph", "Lighthouse: telegraph / radio set", 512, 0.003],
  ["Lantern_01", "lighthouse/lantern", "Lighthouse: hanging oil lantern", 512, 0.003],
  ["wooden_ladder", "lighthouse/ladder", "Lighthouse: ladder to the hatch", 512, 0.002],
  ["WoodenTable_01", "lighthouse/table", "Lighthouse: chart table"],
  // Moonlit Conservatory (round 2)
  ["seeding_tray_01", "conservatory/seed_tray", "Conservatory: the Seed Tray (device)", 1024],
  ["painted_wooden_table", "conservatory/potting_table", "Conservatory: potting table under the seed tray"],
  ["small_wooden_table_01", "conservatory/dye_table", "Conservatory: dye bench table"],
  ["painted_wooden_cabinet", "conservatory/tool_locker", "Conservatory: tool locker (padlocked cabinet)"],
  ["side_table_tall_01", "conservatory/lectern", "Conservatory: stand for the herbarium book"],
  ["potted_plant_01", "conservatory/palm", "Conservatory: potted palm", 512, 0.008],
  ["potted_plant_02", "conservatory/orchid", "Conservatory: potted orchids on the shelf", 512, 0.008],
  ["marble_bust_01", "conservatory/bust", "Conservatory: marble bust on its plinth (the statue)", 512, 0.003],
  ["Rockingchair_01", "conservatory/chair", "Conservatory: rocking chair", 512, 0.002],
  ["planter_pot_clay", "conservatory/clay_pot", "Conservatory: stacked clay flower pots"],
  ["fern_02", "conservatory/fern", "Conservatory: ferns in the corner beds", 512, 0.006],
];

export const TEVY_MODELS = [
  // slug, lod, out name, used for
  ["library-oak-bookcase", 1, "study/bookshelf", "Study: oak bookcase"],
  ["scholars-writing-desk", 1, "study/desk", "Study: writing desk"],
  ["persian-wool-rug", 2, "study/rug", "Study: Persian rug"],
  ["male-fern", 2, "study/fern", "Study: potted fern"],
  ["brass-candelabra", 0, "study/candelabra", "Study: candelabra on the mantel"],
  ["upright-book-row", 0, "common/book_row", "Both rooms: rows of books on shelves / mantel"],
  ["lying-book-stack", 0, "common/book_stack", "Both rooms: book stacks"],
  ["open-book", 0, "common/open_book", "Study: open book on the desk"],
  ["wooden-barrel", 1, "lighthouse/barrel", "Lighthouse: barrels"],
  ["coiled-rope", 0, "lighthouse/rope", "Lighthouse: coiled ropes"],
  ["ship-anchor", 2, "lighthouse/anchor", "Lighthouse: old anchor and chain"],
  ["pine-supply-crate", 2, "lighthouse/crate", "Lighthouse: supply crate"],
  ["bookshelf", 1, "lighthouse/logbook_shelf", "Lighthouse: logbook shelf (painted bookshelf)"],
  ["closed-leather-spellbook", 1, "lighthouse/logbook", "Lighthouse: the keeper's logbook"],
  ["dungeon-oak-door", 1, "lighthouse/hatch", "Lighthouse: iron-strapped storm door"],
  ["storm-lantern", 1, "lighthouse/storm_lantern", "Lighthouse: hurricane lanterns"],
  ["fishing-landing-net", 0, "lighthouse/landing_net", "Lighthouse: landing net under the nets"],
  ["casual-walker", 1, "characters/casual_walker", "Player character (body: classic)"],
  ["hiker", 1, "characters/hiker", "Player character (body: round)"],
  ["dog-walker", 1, "characters/dog_walker", "Player character (body: tall)"],
  ["cyclist", 1, "characters/cyclist", "Player character (body: tiny)"],
];

/** Poly Haven PBR texture sets: diffuse (sRGB), normal (GL), ARM (AO/rough/metal). [id, used for, max px (default 1024)] */
export const POLYHAVEN_TEXTURES = [
  ["herringbone_parquet", "Study floor"],
  ["dark_wood", "Study wainscot panelling, door, mantel"],
  ["painted_plaster_wall", "Study upper walls (tinted green)"],
  ["red_brick", "Study fireplace firebox", 512],
  ["large_sandstone_blocks", "Study fireplace surround", 512],
  ["metal_plate", "Study wall safe", 512],
  ["white_plaster_02", "Study ceiling", 512],
  ["seaworn_sandstone_brick", "Lighthouse walls"],
  ["seaworn_stone_tiles", "Lighthouse floor"],
  ["weathered_planks", "Lighthouse ceiling beams / platforms"],
  ["rusty_metal_02", "Lighthouse ironwork, porthole ring, gear backplate", 512],
  ["floor_klinkers_01", "Conservatory brick paver floor"],
];

export const POLYHAVEN_HDRIS = [
  ["reading_room", "Study image-based lighting (reflections only, not shown as background)"],
  ["storeroom", "Lighthouse image-based lighting"],
  ["moonlit_golf", "Conservatory night sky through the glass + image-based lighting"],
];

/**
 * Download budget per room (bytes): the room's own models/textures/HDRI plus the shared ones it loads.
 * Characters are shared by every room and budgeted separately. Checked by `npm run assets:budget`.
 */
export const ROOM_BUDGET_BYTES = 7 * 1024 * 1024;
export const CHARACTER_BUDGET_BYTES = 3 * 1024 * 1024;
