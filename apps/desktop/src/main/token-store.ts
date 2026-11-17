import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * The desktop session token, encrypted at rest with the OS key store (Electron `safeStorage`,
 * DPAPI on Windows). It lives in main only: the renderer never receives it (Req 1.4).
 */

export type Cipher = {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
};

export class TokenStore {
  private cached: string | null | undefined;

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
  ) {}

  async get(): Promise<string | null> {
    if (this.cached !== undefined) return this.cached;
    try {
      const data = await readFile(this.file);
      this.cached = this.cipher.decrypt(data);
    } catch {
      this.cached = null;
    }
    return this.cached;
  }

  async set(token: string): Promise<void> {
    if (!this.cipher.isAvailable()) throw new Error("secure storage unavailable");
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, this.cipher.encrypt(token), { mode: 0o600 });
    this.cached = token;
  }

  async clear(): Promise<void> {
    this.cached = null;
    await rm(this.file, { force: true });
  }
}
