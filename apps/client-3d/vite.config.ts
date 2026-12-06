import { defineConfig } from "vite";

// Dev: Vite proxies API + WebSocket traffic to the local room server (npm run dev -w @mysteryscapes/server).
const target = process.env.MYSTERYSCAPES_SERVER ?? "http://localhost:8787";

export default defineConfig({
  // BASE_PATH lets the same build be served at "/" (own Pages project) or under "/3d/" of the main site.
  base: process.env.BASE_PATH ?? "/",
  server: {
    port: 5174,
    host: true,
    proxy: {
      "/api": { target, changeOrigin: true },
      "/ws": { target: target.replace(/^http/, "ws"), ws: true },
    },
  },
  preview: { port: 4174 },
  build: { outDir: "dist",
    assetsDir: "static", chunkSizeWarningLimit: 1500, target: "es2022", assetsInlineLimit: 0 },
});
