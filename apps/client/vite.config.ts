import { defineConfig } from "vite";

// In dev, the Vite server proxies API + WebSocket traffic to the local room server (npm run dev:server).
const target = process.env.MYSTERYSCAPES_SERVER ?? "http://localhost:8787";

export default defineConfig({
  server: {
    port: 5173,
    host: true,
    proxy: {
      "/api": { target, changeOrigin: true },
      "/ws": { target: target.replace(/^http/, "ws"), ws: true },
    },
  },
  build: { outDir: "dist", chunkSizeWarningLimit: 2000 },
});
