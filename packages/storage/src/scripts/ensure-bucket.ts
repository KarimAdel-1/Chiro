import { loadEnv, storageEnv } from "@ii/validation";
import { createStorage } from "../storage";

// Creates the private bucket if it is missing: `pnpm storage:init`.
// Retries for up to 60 s, so it works straight after `pnpm storage:local` starts
// (SeaweedFS takes a few seconds before its S3 API answers).
const env = loadEnv(storageEnv);
const storage = createStorage({
  endpoint: env.OBJECT_STORAGE_ENDPOINT,
  region: env.OBJECT_STORAGE_REGION,
  bucket: env.OBJECT_STORAGE_BUCKET,
  accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID,
  secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY,
});

const deadline = Date.now() + 60_000;
let ready = false;
while (!ready) {
  try {
    await storage.ensureBucket();
    ready = true;
  } catch {
    if (Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
}
storage.destroy();

if (!ready) {
  console.error(
    "Storage didn't answer within 60 s. Is it running (`pnpm storage:local` or `docker compose up -d`)?",
  );
  process.exit(1);
}
console.warn("Storage bucket is ready.");
