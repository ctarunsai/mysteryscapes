import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**", "**/.wrangler/**", "**/.data/**", "e2e/screenshots/**", "apps/client-3d/public/libs/**", "apps/client-3d/asset-src/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-control-regex": "off", // we deliberately strip control characters from chat/names
    },
  },
  {
    files: ["**/*.mjs", "**/*.js"],
    languageOptions: { globals: { process: "readonly", console: "readonly", window: "readonly", document: "readonly", setTimeout: "readonly", URL: "readonly", fetch: "readonly", Buffer: "readonly" } },
  },
);
