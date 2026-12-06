/** A3 onboarding: coach-mark steps as data (same sequence as the 2D client, 3D wording). */
export interface TutorialStep {
  id: string;
  title: string;
  desktop: string;
  touch: string;
  /** what completes the step automatically */
  until: "move" | "look" | "prompt" | "closeup" | "notebook" | "click";
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  { id: "move", title: "Walk around", desktop: "Use W A S D (or the arrow keys) to walk. Hold Shift to hurry.", touch: "Drag the stick at bottom-left to walk.", until: "move" },
  { id: "look", title: "Look around", desktop: "Drag with the mouse to turn the camera. Scroll to zoom.", touch: "Drag anywhere on the right side to look around.", until: "look" },
  { id: "prompt", title: "Find something that glints", desktop: "Walk up to anything sparkling until a “Press E” prompt appears.", touch: "Walk up to anything sparkling, or tap it to walk there.", until: "prompt" },
  { id: "inspect", title: "Take a closer look", desktop: "Press E to inspect. Clues you find are private: tell your team in chat.", touch: "Tap the big Inspect button. Clues you find are private: tell your team.", until: "closeup" },
  { id: "notebook", title: "Your notebook", desktop: "Press Tab to open your notebook with clues, the team and hints.", touch: "Tap 📓 to open your notebook with clues, the team and hints.", until: "notebook" },
];
