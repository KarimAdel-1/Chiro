import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

/** Per-computer preferences (no secrets): the chosen workspace and audio devices (Req 9.2). */
export const Prefs = z.object({
  workspaceId: z.uuid().nullable().default(null),
  micDeviceId: z.string().max(256).nullable().default(null),
  systemDeviceId: z.string().max(256).nullable().default(null),
});
export type Prefs = z.infer<typeof Prefs>;

export class PrefsStore {
  private value: Prefs | null = null;
  constructor(private readonly file: string) {}

  async get(): Promise<Prefs> {
    if (this.value) return this.value;
    try {
      this.value = Prefs.parse(JSON.parse(await readFile(this.file, "utf8")));
    } catch {
      this.value = Prefs.parse({});
    }
    return this.value;
  }

  async update(patch: Partial<Prefs>): Promise<Prefs> {
    const next = Prefs.parse({ ...(await this.get()), ...patch });
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(next, null, 2));
    this.value = next;
    return next;
  }
}
