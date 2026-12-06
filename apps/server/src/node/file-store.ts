import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryProfileStore, type Profile, type RunRecord } from "@mysteryscapes/game-core";

/** Local persistence for dev: profiles in a JSON file, run records appended as JSON lines. Swap for Supabase later. */
export class JsonFileProfileStore extends MemoryProfileStore {
  private file: string;
  private runsFile: string;
  constructor(dir: string) {
    super();
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "profiles.json");
    this.runsFile = join(dir, "runs.jsonl");
    if (existsSync(this.file)) {
      const data = JSON.parse(readFileSync(this.file, "utf8")) as Profile[];
      for (const p of data) this.profiles.set(p.profileId, p);
    }
  }
  private flush(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    writeFileSync(tmp, JSON.stringify([...this.profiles.values()], null, 1));
    renameSync(tmp, this.file);
  }
  override async addCoins(profileId: string, amount: number, reason: string) {
    const p = await super.addCoins(profileId, amount, reason);
    this.flush();
    return p;
  }
  override async purchase(profileId: string, itemId: string) {
    const r = await super.purchase(profileId, itemId);
    if (r.ok) this.flush();
    return r;
  }
  override async recordRun(record: RunRecord) {
    await super.recordRun(record);
    appendFileSync(this.runsFile, JSON.stringify(record) + "\n");
  }
}
