import "server-only";
import { createStorage, type Storage } from "@ii/storage";
import { getEnv } from "./env";

const globalForStorage = globalThis as typeof globalThis & { __iiStorage?: Storage };

/** The app's private object storage client (one per process). */
export function getStorage(): Storage {
  if (!globalForStorage.__iiStorage) {
    const env = getEnv();
    globalForStorage.__iiStorage = createStorage({
      endpoint: env.OBJECT_STORAGE_ENDPOINT,
      // Presigned URLs for desktops and browsers use the host they can reach (spec 06 task 21.1).
      ...(env.OBJECT_STORAGE_PUBLIC_ENDPOINT
        ? { publicEndpoint: env.OBJECT_STORAGE_PUBLIC_ENDPOINT }
        : {}),
      region: env.OBJECT_STORAGE_REGION,
      bucket: env.OBJECT_STORAGE_BUCKET,
      accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY,
    });
  }
  return globalForStorage.__iiStorage;
}

/** Release the storage client's sockets (graceful shutdown and test teardown). */
export function closeStorage(): void {
  const storage = globalForStorage.__iiStorage;
  globalForStorage.__iiStorage = undefined;
  storage?.destroy();
}

export async function pingStorage(): Promise<boolean> {
  try {
    return await getStorage().ping();
  } catch {
    return false;
  }
}
