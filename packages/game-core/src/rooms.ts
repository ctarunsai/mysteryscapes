import type { RoomTheme } from "./types.js";

export const ROOM_THEMES: RoomTheme[] = [
  {
    id: "haunted_mansion",
    name: "The Haunted Mansion",
    description:
      "A decrepit Victorian mansion where a séance went wrong. Find the medium's journal and escape before midnight.",
    storyVariants: [
      "The medium was murdered during the séance — find who did it and break the curse.",
      "The spirits have locked the doors — appease them by solving their riddles to earn passage.",
      "A treasure map is hidden in the mansion — decode the ghosts' warnings to find the safe.",
    ],
    puzzleSlots: 4,
    timerMinutes: 10,
    background: "mansion",
  },
  {
    id: "space_station",
    name: "Space Station Omega",
    description:
      "The station's AI has gone rogue and sealed the airlocks. Override the systems before oxygen runs out.",
    storyVariants: [
      "The AI is protecting a secret experiment — hack the terminals to discover the truth and escape.",
      "A solar flare has scrambled the systems — recalibrate each module to restore life support.",
      "An alien signal has corrupted the AI — decode the transmission and purge the virus.",
    ],
    puzzleSlots: 4,
    timerMinutes: 12,
    background: "station",
  },
];
