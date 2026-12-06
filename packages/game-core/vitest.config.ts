import { defineConfig } from "vitest/config";

// many-seeds.test.ts validates 6,000 generated runs; give slow CI machines room.
export default defineConfig({ test: { testTimeout: 120_000 } });
