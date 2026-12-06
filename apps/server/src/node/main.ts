import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./server";
import { JsonFileProfileStore, JsonlFeedbackStore } from "./file-store";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..", here.endsWith("dist") ? "" : "..");
const port = Number(process.env.PORT ?? 8787);
const dataDir = process.env.DATA_DIR ?? resolve(appRoot, ".data");
const clientDist = process.env.CLIENT_DIST ?? resolve(appRoot, "..", "client", "dist");

const server = await startServer({
  port,
  store: new JsonFileProfileStore(dataDir),
  feedbackStore: new JsonlFeedbackStore(dataDir),
  clientDist,
  log: (m, d) => console.log(new Date().toISOString(), m, d !== undefined ? JSON.stringify(d) : ""),
});
console.log(`Mysteryscapes server on http://localhost:${server.port}  (ws: /ws/:code, api: /api/rooms, data: ${dataDir})`);
const stop = async () => {
  await server.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
