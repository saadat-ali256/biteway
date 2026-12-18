import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http, { type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import sharp from "sharp";
import {
  clearObjectStorageCache,
  createS3ObjectStorageProvider,
  getObjectStorageProvider,
  ObjectStorageError,
  resolveS3Config,
  resolveStorageConfig
} from "../utils/objectStorage";
import { applyMediaRollback, parseMediaRollbackManifest } from "./migrateMediaStorage";
import {
  checkPrivateDocumentStorageAvailability,
  initializePrivateDocumentStorage
} from "../utils/privateDocumentStorage";
import { deleteMenuImage, readMenuImage, storeMenuImage } from "../utils/menuImageStorage";
import { readRestaurantDocument, storeRestaurantDocument } from "../utils/restaurantDocumentStorage";
import { readSafeRiderDocument, storeRiderDocument } from "../utils/riderDocumentStorage";
import {
  getCommunityMediaStorage,
  processAndStoreCommunityImage
} from "../utils/communityMediaStorage";
import {
  deleteChatAttachment,
  readChatAttachment,
  storeChatAttachment
} from "../utils/chatAttachmentStorage";
import { setPublicMediaHeaders } from "../utils/mediaHeaders";
import { errorHandler } from "../middleware/errorHandler";
import { RiderError } from "../utils/riderErrors";

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function startMockS3Server(): Promise<{
  server: Server;
  baseUrl: string;
  objects: Map<string, { body: Buffer; contentType: string }>;
  requestLog: Array<{ method: string; url: string; authHeader: string }>;
}> {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const requestLog: Array<{ method: string; url: string; authHeader: string }> = [];

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const authHeader = String(req.headers.authorization ?? "");
    const amzDate = String(req.headers["x-amz-date"] ?? "");
    const contentSha = String(req.headers["x-amz-content-sha256"] ?? "");
    requestLog.push({ method: req.method ?? "", url: reqUrl.pathname + reqUrl.search, authHeader });

    if (!authHeader.startsWith("AWS4-HMAC-SHA256 ") || !amzDate || !contentSha) {
      res.statusCode = 403;
      res.end("Missing SigV4 auth headers");
      return;
    }

    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const bodyHash = createHash("sha256").update(body).digest("hex");
      if (contentSha !== bodyHash) {
        res.statusCode = 400;
        res.end("Payload SHA-256 mismatch");
        return;
      }

      // Path-style: /<bucket> or /<bucket>/<key...>
      const trimmedPath = reqUrl.pathname.replace(/^\/+/, "");
      const slashIndex = trimmedPath.indexOf("/");
      const bucket = slashIndex === -1 ? trimmedPath : trimmedPath.slice(0, slashIndex);
      const objectKey = slashIndex === -1 ? "" : decodeURIComponent(trimmedPath.slice(slashIndex + 1));

      if (!bucket) {
        res.statusCode = 400;
        res.end("Missing bucket");
        return;
      }

      if (req.method === "GET" && objectKey === "" && reqUrl.searchParams.get("list-type") === "2") {
        const prefix = reqUrl.searchParams.get("prefix") ?? "";
        const matching = Array.from(objects.keys())
          .filter((key) => key.startsWith(`${bucket}/`) && key.slice(bucket.length + 1).startsWith(prefix))
          .map((key) => key.slice(bucket.length + 1))
          .sort();
        const xml = `<?xml version="1.0" encoding="UTF-8"?>` +
          `<ListBucketResult><IsTruncated>false</IsTruncated>` +
          matching.map((k) => `<Contents><Key>${xmlEscape(k)}</Key></Contents>`).join("") +
          `</ListBucketResult>`;
        res.setHeader("Content-Type", "application/xml");
        res.statusCode = 200;
        res.end(xml);
        return;
      }

      const mapKey = `${bucket}/${objectKey}`;
      if (req.method === "PUT" && objectKey) {
        objects.set(mapKey, {
          body,
          contentType: String(req.headers["content-type"] ?? "application/octet-stream")
        });
        res.statusCode = 200;
        res.end();
        return;
      }

      if (req.method === "HEAD" && objectKey) {
        const entry = objects.get(mapKey);
        if (!entry) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Length", String(entry.body.length));
        res.setHeader("Content-Type", entry.contentType);
        res.statusCode = 200;
        res.end();
        return;
      }

      if (req.method === "GET" && objectKey) {
        const entry = objects.get(mapKey);
        if (!entry) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Length", String(entry.body.length));
        res.setHeader("Content-Type", entry.contentType);
        res.statusCode = 200;
        res.end(entry.body);
        return;
      }

      if (req.method === "DELETE" && objectKey) {
        const existed = objects.delete(mapKey);
        res.statusCode = existed ? 204 : 404;
        res.end();
        return;
      }

      res.statusCode = 404;
      res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  return { server, baseUrl: `http://127.0.0.1:${addr.port}`, objects, requestLog };
}

async function createSamplePng(): Promise<Buffer> {
  return sharp({
    create: { width: 48, height: 48, channels: 3, background: { r: 224, g: 82, b: 25 } }
  })
    .png()
    .toBuffer();
}

async function run(): Promise<void> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "biteway-image-storage-"));
  const savedEnv = { ...process.env };
  const samplePng = await createSamplePng();
  let mockS3: Awaited<ReturnType<typeof startMockS3Server>> | undefined;
  let httpAppServer: Server | undefined;

  try {
    // 1. Local storage mode + restart persistence + MIME validation + 404 handling
    delete process.env.STORAGE_PROVIDER;
    delete process.env.COMMUNITY_STORAGE_PROVIDER;
    delete process.env.S3_BUCKET;
    delete process.env.S3_ENDPOINT;
    delete process.env.AWS_ENDPOINT_URL_S3;
    delete process.env.AWS_S3_BUCKET_NAME;
    process.env.NODE_ENV = "test";
    process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = tempRoot;
    clearObjectStorageCache();

    await initializePrivateDocumentStorage();
    const storedMenuLocal = await storeMenuImage({
      fileName: "biryani.png",
      mimeType: "image/png",
      base64: samplePng.toString("base64")
    });

    // Simulate backend restart by clearing in-memory storage cache
    clearObjectStorageCache();
    const readMenuLocal = await readMenuImage(storedMenuLocal.storagePath, "image/png");
    assert.deepEqual(readMenuLocal.buffer, samplePng);
    assert.equal(readMenuLocal.mimeType, "image/png");

    // Missing menu image must return HTTP 404 RiderError (never HTTP 500)
    await assert.rejects(
      readMenuImage("00000000000000000000000000000000.png", "image/png"),
      (err: unknown) => err instanceof RiderError && err.status === 404 && err.code === "NOT_FOUND"
    );
    await assert.rejects(
      readMenuImage("../etc/passwd.png", "image/png"),
      (err: unknown) => err instanceof RiderError && err.status === 404
    );
    assert.equal(await deleteMenuImage(storedMenuLocal.storagePath), true);
    assert.equal(await deleteMenuImage(storedMenuLocal.storagePath), false);

    // Community image processing (Sharp main + _thumb) in local mode
    const communityLocal = await processAndStoreCommunityImage({
      buffer: samplePng,
      declaredMimeType: "image/png",
      originalName: "dish.png",
      kind: "POST",
      maxSizeBytes: 5 * 1024 * 1024,
      allowedFormats: ["image/jpeg", "image/png", "image/webp"]
    });
    assert.equal(communityLocal.storageProvider, "local");
    assert.equal(await getCommunityMediaStorage().exists(communityLocal.storageKey), true);
    assert.equal(await getCommunityMediaStorage().exists(communityLocal.thumbnailKey), true);

    // Chat attachment round-trip + missing 404
    const chatLocal = await storeChatAttachment({
      originalname: "receipt.png",
      mimetype: "image/png",
      size: samplePng.length,
      buffer: samplePng
    });
    assert.deepEqual(await readChatAttachment(chatLocal.storageKey), samplePng);
    await deleteChatAttachment(chatLocal.storageKey);
    await assert.rejects(
      readChatAttachment(chatLocal.storageKey),
      (err: unknown) => err instanceof RiderError && err.status === 404
    );

    // 2. S3-compatible object storage mode (no local PRIVATE_DOCUMENT_STORAGE_ROOT!)
    mockS3 = await startMockS3Server();
    delete process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
    delete process.env.COMMUNITY_MEDIA_STORAGE_ROOT;
    process.env.STORAGE_PROVIDER = "s3";
    process.env.S3_ENDPOINT = mockS3.baseUrl;
    process.env.S3_BUCKET = "biteway-prod-media";
    process.env.S3_REGION = "auto";
    process.env.S3_ACCESS_KEY_ID = "test-access-key";
    process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
    process.env.S3_KEY_PREFIX = "prod";
    process.env.S3_FORCE_PATH_STYLE = "true";
    clearObjectStorageCache();

    await initializePrivateDocumentStorage();
    await checkPrivateDocumentStorageAvailability();

    // Menu image S3 CRUD
    const storedMenuS3 = await storeMenuImage({
      fileName: "tikka.png",
      mimeType: "image/png",
      base64: samplePng.toString("base64")
    });
    assert(
      mockS3.objects.has(`biteway-prod-media/prod/menu-images/${storedMenuS3.storagePath}`),
      "Expected menu image inside prefixed S3 key"
    );
    clearObjectStorageCache();
    const readMenuS3 = await readMenuImage(storedMenuS3.storagePath, "image/png");
    assert.deepEqual(readMenuS3.buffer, samplePng);
    await assert.rejects(
      readMenuImage("ffffffffffffffffffffffffffffffff.png", "image/png"),
      (err: unknown) => err instanceof RiderError && err.status === 404
    );

    // Restaurant & Rider document S3 CRUD WITHOUT PRIVATE_DOCUMENT_STORAGE_ROOT
    const storedRestS3 = await storeRestaurantDocument("LOGO", {
      fileName: "logo.png",
      mimeType: "image/png",
      base64: samplePng.toString("base64")
    });
    const readRestS3 = await readRestaurantDocument(storedRestS3.storagePath, "image/png", storedRestS3.originalName);
    assert.deepEqual(readRestS3.buffer, samplePng);

    const storedRiderS3 = await storeRiderDocument("PROFILE_PHOTO", {
      fileName: "rider.png",
      mimeType: "image/png",
      base64: samplePng.toString("base64")
    });
    const readRiderS3 = await readSafeRiderDocument(storedRiderS3.storagePath, "image/png", storedRiderS3.originalName);
    assert.deepEqual(readRiderS3.buffer, samplePng);

    // Community media S3 CRUD
    const communityS3 = await processAndStoreCommunityImage({
      buffer: samplePng,
      declaredMimeType: "image/png",
      originalName: "post.png",
      kind: "POST",
      maxSizeBytes: 5 * 1024 * 1024,
      allowedFormats: ["image/jpeg", "image/png", "image/webp"]
    });
    assert.equal(communityS3.storageProvider, "s3");
    const communityProviderS3 = getCommunityMediaStorage();
    assert.equal(communityProviderS3.providerName, "s3");
    assert.equal(await communityProviderS3.exists(communityS3.storageKey), true);
    assert.equal(await communityProviderS3.exists(communityS3.thumbnailKey), true);
    const listedCommunity = await communityProviderS3.listKeys();
    assert(listedCommunity.includes(communityS3.storageKey));
    assert(listedCommunity.includes(communityS3.thumbnailKey));
    assert.equal(await communityProviderS3.deleteObject(communityS3.thumbnailKey), true);
    assert.equal(await communityProviderS3.exists(communityS3.thumbnailKey), false);

    // Chat attachment S3 CRUD
    const chatS3 = await storeChatAttachment({
      originalname: "proof.png",
      mimetype: "image/png",
      size: samplePng.length,
      buffer: samplePng
    });
    assert.deepEqual(await readChatAttachment(chatS3.storageKey), samplePng);
    assert(mockS3.requestLog.every((entry) => entry.authHeader.startsWith("AWS4-HMAC-SHA256 ")));

    // Production S3 HTTPS configuration check & Railway env compatibility
    assert.throws(
      () =>
        resolveS3Config({
          NODE_ENV: "production",
          AWS_ENDPOINT_URL_S3: "http://insecure.storageapi.dev",
          AWS_S3_BUCKET_NAME: "my-bucket",
          AWS_ACCESS_KEY_ID: "abc",
          AWS_SECRET_ACCESS_KEY: "xyz"
        }),
      (err: unknown) => err instanceof ObjectStorageError && err.code === "STORAGE_CONFIGURATION_ERROR"
    );
    const railwayResolved = resolveS3Config({
      NODE_ENV: "production",
      AWS_ENDPOINT_URL_S3: "https://t3.storageapi.dev",
      AWS_S3_BUCKET_NAME: "biteway-bucket-prod",
      AWS_ACCESS_KEY_ID: "abc",
      AWS_SECRET_ACCESS_KEY: "xyz",
      AWS_REGION: "auto"
    });
    assert.equal(railwayResolved.bucket, "biteway-bucket-prod");
    assert.equal(railwayResolved.forcePathStyle, false);

    // Railway production ephemeral disk guard (Docker image sets PRIVATE_DOCUMENT_STORAGE_ROOT=/app/private)
    assert.throws(
      () =>
        resolveStorageConfig({
          NODE_ENV: "production",
          RAILWAY_ENVIRONMENT: "production",
          PRIVATE_DOCUMENT_STORAGE_ROOT: "/app/private"
        }),
      (err: unknown) => err instanceof ObjectStorageError && err.code === "STORAGE_CONFIGURATION_ERROR"
    );
    const railwayAutoS3 = resolveStorageConfig({
      NODE_ENV: "production",
      RAILWAY_ENVIRONMENT: "production",
      PRIVATE_DOCUMENT_STORAGE_ROOT: "/app/private",
      AWS_ENDPOINT_URL_S3: "https://t3.storageapi.dev",
      AWS_S3_BUCKET_NAME: "biteway-bucket-prod",
      AWS_ACCESS_KEY_ID: "abc",
      AWS_SECRET_ACCESS_KEY: "xyz",
      AWS_REGION: "auto"
    });
    assert.equal(railwayAutoS3.provider, "s3");

    // Virtual-hosted S3 SigV4 addressing verification (Railway Bucket default)
    const originalFetch = globalThis.fetch;
    const virtualRequests: Array<{ url: string; method: string; auth: string; contentType?: string }> = [];
    const virtualObjects = new Map<string, Buffer>();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const targetUrl = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      if (targetUrl.hostname === "biteway-bucket-prod.t3.storageapi.dev") {
        const headers = new Headers(init?.headers);
        const method = (init?.method ?? "GET").toUpperCase();
        virtualRequests.push({
          url: targetUrl.toString(),
          method,
          auth: headers.get("Authorization") ?? "",
          contentType: headers.get("Content-Type") ?? undefined
        });
        assert(headers.get("Authorization")?.startsWith("AWS4-HMAC-SHA256 "));
        const key = targetUrl.pathname.replace(/^\/+/, "");
        if (method === "PUT") {
          const bodyBuf = Buffer.from(init?.body as Uint8Array);
          virtualObjects.set(key, bodyBuf);
          return new Response(null, { status: 200 });
        }
        if (method === "HEAD") {
          return new Response(null, { status: virtualObjects.has(key) ? 200 : 404 });
        }
        if (method === "GET" && targetUrl.searchParams.get("list-type") === "2") {
          const prefix = targetUrl.searchParams.get("prefix") ?? "";
          const keys = Array.from(virtualObjects.keys()).filter((k) => k.startsWith(prefix)).sort();
          const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${keys
            .map((k) => `<Contents><Key>${xmlEscape(k)}</Key></Contents>`)
            .join("")}</ListBucketResult>`;
          return new Response(xml, { status: 200, headers: { "Content-Type": "application/xml" } });
        }
        if (method === "GET") {
          const hit = virtualObjects.get(key);
          if (!hit) return new Response(null, { status: 404 });
          return new Response(new Uint8Array(hit), { status: 200 });
        }
        if (method === "DELETE") {
          const deleted = virtualObjects.delete(key);
          return new Response(null, { status: deleted ? 204 : 404 });
        }
      }
      return originalFetch(input as any, init);
    }) as typeof fetch;

    try {
      const virtualS3 = createS3ObjectStorageProvider(railwayResolved);
      await virtualS3.checkHealth();
      await virtualS3.put("menu-images", "vhost-test.png", samplePng, { contentType: "image/png" });
      assert.equal(await virtualS3.exists("menu-images", "vhost-test.png"), true);
      assert.deepEqual(await virtualS3.get("menu-images", "vhost-test.png"), samplePng);
      const vKeys = await virtualS3.list("menu-images");
      assert.deepEqual(vKeys, ["vhost-test.png"]);
      assert.equal(await virtualS3.delete("menu-images", "vhost-test.png"), true);
      assert(virtualRequests.some((r) => r.url === "https://biteway-bucket-prod.t3.storageapi.dev/menu-images/vhost-test.png" && r.method === "PUT"));
      assert(virtualRequests.some((r) => r.url.includes("list-type=2") && r.url.includes("max-keys=1")));
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 3. HTTP CORP, Vercel-to-Railway CORS & 404 verification (global same-site vs public image cross-origin)
    const testApp = express();
    testApp.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
    testApp.use(cors({
      origin: (origin, callback) => callback(null, !origin || origin === "https://biteway.vercel.app"),
      credentials: true
    }));
    testApp.get("/api/private-ping", (_req, res) => {
      res.json({ ok: true });
    });
    testApp.get("/api/restaurants/:id/menu-images/:imageId", async (req, res, next) => {
      try {
        const file = await readMenuImage(req.params.imageId, "image/png");
        setPublicMediaHeaders(res, {
          mimeType: file.mimeType,
          size: file.size,
          cacheControl: "public, max-age=31536000, immutable"
        });
        res.send(file.buffer);
      } catch (err) {
        next(err);
      }
    });
    testApp.use(errorHandler);

    httpAppServer = testApp.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      httpAppServer!.once("listening", resolve);
      httpAppServer!.once("error", reject);
    });
    const addr = httpAppServer.address();
    assert(addr && typeof addr !== "string");

    const privateRes = await fetch(`http://127.0.0.1:${addr.port}/api/private-ping`);
    assert.equal(privateRes.status, 200);
    assert.equal(privateRes.headers.get("cross-origin-resource-policy"), "same-site");

    const publicImageRes = await fetch(
      `http://127.0.0.1:${addr.port}/api/restaurants/507f1f77bcf86cd799439011/menu-images/${storedMenuS3.storagePath}`,
      { headers: { Origin: "https://biteway.vercel.app" } }
    );
    assert.equal(publicImageRes.status, 200);
    assert.equal(publicImageRes.headers.get("access-control-allow-origin"), "https://biteway.vercel.app");
    assert.equal(publicImageRes.headers.get("cross-origin-resource-policy"), "cross-origin");
    assert.equal(publicImageRes.headers.get("content-type"), "image/png");
    assert.equal(publicImageRes.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await publicImageRes.arrayBuffer()), samplePng);

    const missingImageRes = await fetch(
      `http://127.0.0.1:${addr.port}/api/restaurants/507f1f77bcf86cd799439011/menu-images/ffffffffffffffffffffffffffffffff.png`
    );
    assert.equal(missingImageRes.status, 404);
    const missingBody = await missingImageRes.json() as { error?: { code?: string } };
    assert.equal(missingBody.error?.code, "NOT_FOUND");
    assert(!JSON.stringify(missingBody).includes(tempRoot));
    assert(!JSON.stringify(missingBody).includes("test-secret-key"));

    // 4. Cache signature rotation & clearObjectStorageCache behavior
    const providerA = getObjectStorageProvider({
      STORAGE_PROVIDER: "s3",
      S3_ENDPOINT: mockS3.baseUrl,
      S3_BUCKET: "biteway-prod-media",
      S3_ACCESS_KEY_ID: "same-key",
      S3_SECRET_ACCESS_KEY: "secret-v1",
      S3_FORCE_PATH_STYLE: "true"
    });
    const providerB = getObjectStorageProvider({
      STORAGE_PROVIDER: "s3",
      S3_ENDPOINT: mockS3.baseUrl,
      S3_BUCKET: "biteway-prod-media",
      S3_ACCESS_KEY_ID: "same-key",
      S3_SECRET_ACCESS_KEY: "secret-v2",
      S3_FORCE_PATH_STYLE: "true"
    });
    assert.notEqual(providerA, providerB, "Rotating S3_SECRET_ACCESS_KEY must produce a fresh storage provider instance");
    clearObjectStorageCache();
    const providerA2 = getObjectStorageProvider({
      STORAGE_PROVIDER: "s3",
      S3_ENDPOINT: mockS3.baseUrl,
      S3_BUCKET: "biteway-prod-media",
      S3_ACCESS_KEY_ID: "same-key",
      S3_SECRET_ACCESS_KEY: "secret-v1",
      S3_FORCE_PATH_STYLE: "true"
    });
    assert.notEqual(providerA, providerA2, "clearObjectStorageCache() must evict cached providers");

    // 5. Migration rollback manifest parsing & mock reversal safety test
    const communityId = "507f1f77bcf86cd799439021";
    const slotId = "507f1f77bcf86cd799439022";
    const mockCommunityDb = new Map<string, { storageProvider: string }>([[communityId, { storageProvider: "s3" }]]);
    const mockSlotDb = new Map<string, { storagePath: string }>([[slotId, { storagePath: "slot-1.png" }]]);
    const parsedManifest = parseMediaRollbackManifest(JSON.stringify({
      createdAt: "2026-12-18T09:00:00.000Z",
      communityImageIdsRevertedToLocal: [communityId],
      marketingSlots: [{ id: slotId, restoreStoragePath: "/app/storage/marketing-slots/slot-1.png" }]
    }));
    const rollbackSummary = await applyMediaRollback(parsedManifest, {
      revertCommunityImagesToLocal: async (ids) => {
        let count = 0;
        for (const id of ids) {
          const row = mockCommunityDb.get(id);
          if (row) { row.storageProvider = "local"; count++; }
        }
        return count;
      },
      restoreMarketingSlotPath: async (id, restorePath) => {
        const row = mockSlotDb.get(id);
        if (!row) return 0;
        row.storagePath = restorePath;
        return 1;
      }
    });
    assert.equal(rollbackSummary.communityImagesReverted, 1);
    assert.equal(rollbackSummary.marketingSlotsRestored, 1);
    assert.equal(mockCommunityDb.get(communityId)?.storageProvider, "local");
    assert.equal(mockSlotDb.get(slotId)?.storagePath, "/app/storage/marketing-slots/slot-1.png");
    assert.throws(() => parseMediaRollbackManifest("{\"invalid\":true}"), /invalid/i);
    assert.throws(() => parseMediaRollbackManifest("{\"createdAt\":\"now\",\"communityImageIdsRevertedToLocal\":[\"bad-id\"],\"marketingSlots\":[]}"), /invalid/i);

    console.log(
      "Image storage & CORP tests passed: local restart persistence, S3 SigV4 mock CRUD (menu, restaurant, rider, community, chat), Railway config validation, cache eviction, rollback safety, missing 404 handling, and CORP cross-origin vs same-site policy."
    );
  } finally {
    if (httpAppServer?.listening) {
      await new Promise<void>((resolve, reject) => httpAppServer!.close((e) => (e ? reject(e) : resolve())));
    }
    if (mockS3?.server.listening) {
      await new Promise<void>((resolve, reject) => mockS3!.server.close((e) => (e ? reject(e) : resolve())));
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
    clearObjectStorageCache();
    await rm(tempRoot, { recursive: true, force: true });
  }
}

run().catch((error: unknown) => {
  console.error("Image storage & CORP tests failed:", error instanceof Error ? error.stack || error.message : "Unknown error.");
  process.exitCode = 1;
});
