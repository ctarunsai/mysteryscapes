import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryProfileStore, type FeedbackEntry, type Profile, type RunRecord } from "@mysteryscapes/game-core";
import { MemoryFeedbackStore } from "../feedback";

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
  override async recordEscape(profileId: string, info: Parameters<MemoryProfileStore["recordEscape"]>[1], now: number) {
    const r = await super.recordEscape(profileId, info, now);
    this.flush();
    return r;
  }
  override async setTutorialDone(profileId: string) {
    const p = await super.setTutorialDone(profileId);
    this.flush();
    return p;
  }
  override async recordRun(record: RunRecord) {
    await super.recordRun(record);
    appendFileSync(this.runsFile, JSON.stringify(record) + "\n");
  }
}

/** Dev mirror of the Worker's FeedbackDO: feedback appended as JSON lines (data/feedback.jsonl), kept in memory for GET. */
export class JsonlFeedbackStore extends MemoryFeedbackStore {
  private fbFile: string;
  constructor(dir: string) {
    super();
    mkdirSync(dir, { recursive: true });
    this.fbFile = join(dir, "feedback.jsonl");
    if (existsSync(this.fbFile))
      for (const line of readFileSync(this.fbFile, "utf8").split("\n"))
        if (line.trim())
          try {
            this.items.push(JSON.parse(line) as FeedbackEntry);
          } catch {
            /* skip a torn line */
          }
  }
  override async add(e: FeedbackEntry): Promise<void> {
    await super.add(e);
    appendFileSync(this.fbFile, JSON.stringify(e) + "\n");
  }
  override async remove(id: string): Promise<boolean> {
    const ok = await super.remove(id);
    if (ok) writeFileSync(this.fbFile, this.items.map((e) => JSON.stringify(e) + "\n").join(""));
    return ok;
  }
}
