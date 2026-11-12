import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { assertKeyInScope, StorageError } from "./keys";

export type StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

/** Who is asking. Only the workspace ID matters here; authorization happens before this layer. */
export type StorageContext = { workspaceId: string };

/** Signed URLs live at most 15 minutes (Req 10.2). */
export const MAX_TTL_SECONDS = 15 * 60;
export const DEFAULT_TTL_SECONDS = 5 * 60;

function resolveTtl(ttlSeconds: number | undefined): number {
  const ttl = ttlSeconds ?? DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_SECONDS) {
    throw new StorageError("INVALID_TTL", "Signed URL lifetime must be 1 to 900 seconds.");
  }
  return ttl;
}

export type SignUploadInput = {
  key: string;
  contentType: string;
  /** Exact size of the object. It is part of the signature, so a larger body is rejected. */
  contentLength: number;
  ttlSeconds?: number;
};

export type SignedRequest = { url: string; method: "PUT" | "GET"; expiresAt: Date };

export function createStorage(config: StorageConfig, options: { maxUploadBytes?: number } = {}) {
  const maxUploadBytes = options.maxUploadBytes ?? 2 * 1024 ** 3;
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true, // SeaweedFS and most self-hosted S3 servers use path-style URLs.
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Don't add optional checksum headers to presigned URLs; clients wouldn't know to send them.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  return {
    /** Presigned PUT for one object in the caller's workspace. */
    async signUpload(ctx: StorageContext, input: SignUploadInput): Promise<SignedRequest> {
      assertKeyInScope(ctx.workspaceId, input.key);
      const ttl = resolveTtl(input.ttlSeconds);
      if (
        !Number.isInteger(input.contentLength) ||
        input.contentLength < 1 ||
        input.contentLength > maxUploadBytes ||
        !/^[\w.+-]+\/[\w.+-]+$/.test(input.contentType)
      ) {
        throw new StorageError("INVALID_UPLOAD", "Invalid content type or size.");
      }
      const url = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: input.key,
          ContentType: input.contentType,
          ContentLength: input.contentLength,
        }),
        { expiresIn: ttl, signableHeaders: new Set(["content-type", "content-length"]) },
      );
      return { url, method: "PUT", expiresAt: new Date(Date.now() + ttl * 1000) };
    },

    /** Presigned GET for one object in the caller's workspace. */
    async signDownload(
      ctx: StorageContext,
      input: { key: string; ttlSeconds?: number },
    ): Promise<SignedRequest> {
      assertKeyInScope(ctx.workspaceId, input.key);
      const ttl = resolveTtl(input.ttlSeconds);
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: config.bucket, Key: input.key }),
        { expiresIn: ttl },
      );
      return { url, method: "GET", expiresAt: new Date(Date.now() + ttl * 1000) };
    },

    /** Readiness probe: true if the bucket answers. Never exposes errors. */
    async ping(): Promise<boolean> {
      try {
        await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
        return true;
      } catch {
        return false;
      }
    },

    /** Create the bucket if missing (dev and CI). Buckets are private by default; no policy is set. */
    async ensureBucket(): Promise<void> {
      try {
        await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
      } catch {
        try {
          await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
        } catch {
          throw new StorageError("IO", "Could not create the storage bucket.");
        }
      }
    },

    destroy: () => client.destroy(),
  };
}

export type Storage = ReturnType<typeof createStorage>;
