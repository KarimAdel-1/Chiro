import {
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { assertKeyInScope, StorageError } from "./keys";

export type StorageConfig = {
  endpoint: string;
  /**
   * The host desktops and browsers reach for presigned URLs (spec 06 task 21.1); the server keeps
   * using `endpoint`. Unset: presigned URLs use `endpoint` too.
   */
  publicEndpoint?: string;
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

  const signer = config.publicEndpoint
    ? new S3Client({
        endpoint: config.publicEndpoint,
        region: config.region,
        forcePathStyle: true,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      })
    : client;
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
        signer,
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
        signer,
        new GetObjectCommand({ Bucket: config.bucket, Key: input.key }),
        { expiresIn: ttl },
      );
      return { url, method: "GET", expiresAt: new Date(Date.now() + ttl * 1000) };
    },

    /** Server-side upload of bytes the API has already validated (spec 04 Req 7.3). */
    async putObject(
      ctx: StorageContext,
      input: { key: string; body: Uint8Array; contentType: string },
    ): Promise<void> {
      assertKeyInScope(ctx.workspaceId, input.key);
      if (input.body.byteLength < 1 || input.body.byteLength > maxUploadBytes) {
        throw new StorageError("INVALID_UPLOAD", "Invalid content type or size.");
      }
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: config.bucket,
            Key: input.key,
            Body: input.body,
            ContentType: input.contentType,
            ContentLength: input.body.byteLength,
          }),
        );
      } catch {
        throw new StorageError("IO", "Could not store the file.");
      }
    },

    /** Read a whole object (worker jobs, e.g. CV text extraction). */
    async getObject(ctx: StorageContext, input: { key: string }): Promise<Uint8Array> {
      assertKeyInScope(ctx.workspaceId, input.key);
      try {
        const res = await client.send(
          new GetObjectCommand({ Bucket: config.bucket, Key: input.key }),
        );
        if (!res.Body) throw new Error("empty body");
        return await res.Body.transformToByteArray();
      } catch {
        throw new StorageError("IO", "Could not read the file.");
      }
    },

    /** Delete one object. Deleting a missing key succeeds (idempotent). */
    async deleteObject(ctx: StorageContext, input: { key: string }): Promise<void> {
      assertKeyInScope(ctx.workspaceId, input.key);
      try {
        await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: input.key }));
      } catch {
        throw new StorageError("IO", "Could not delete the file.");
      }
    },

    /**
     * Delete every object under `prefix` (e.g. a candidate's folder when they're deleted,
     * Req 6.4). The prefix must lie inside the caller's workspace and end with "/".
     */
    async deletePrefix(ctx: StorageContext, prefix: string): Promise<number> {
      if (!prefix.endsWith("/")) {
        throw new StorageError("INVALID_KEY", "A prefix must end with '/'.");
      }
      assertKeyInScope(ctx.workspaceId, `${prefix}x`);
      let deleted = 0;
      let token: string | undefined;
      try {
        do {
          const page = await client.send(
            new ListObjectsV2Command({
              Bucket: config.bucket,
              Prefix: prefix,
              ContinuationToken: token,
            }),
          );
          const keys = (page.Contents ?? []).map((o) => o.Key).filter((k): k is string => !!k);
          if (keys.length > 0) {
            await client.send(
              new DeleteObjectsCommand({
                Bucket: config.bucket,
                Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
              }),
            );
            deleted += keys.length;
          }
          token = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (token);
      } catch {
        throw new StorageError("IO", "Could not delete the files.");
      }
      return deleted;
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
