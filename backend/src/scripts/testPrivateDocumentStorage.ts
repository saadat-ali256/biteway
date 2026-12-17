import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decodePrivateDocument,
  safeDocumentOriginalName,
  validatePrivateDocumentMimeType,
  validatePrivateDocumentSignature
} from "../utils/documentValidation";
import { storeRestaurantDocument } from "../utils/restaurantDocumentStorage";
import { storeRiderDocument } from "../utils/riderDocumentStorage";
import {
  createLocalPrivateDocumentStorage,
  getPrivateDocumentStorage,
  initializePrivateDocumentStorage,
  PrivateDocumentStorageError,
  resolvePrivateDocumentStorageRoot
} from "../utils/privateDocumentStorage";
import { errorHandler } from "../middleware/errorHandler";

function assertStorageError(error: unknown, code: PrivateDocumentStorageError["code"]): void {
  assert(error instanceof PrivateDocumentStorageError);
  assert.equal(error.code, code);
}

async function run(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "food-delivery-private-docs-"));
  const previousRoot = process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
  const previousNodeEnv = process.env.NODE_ENV;
  let server: Server | undefined;

  try {
    process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = root;
    await initializePrivateDocumentStorage();
    const storage = getPrivateDocumentStorage();
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const key = "rider-test-compatible-name.png";

    await storage.put("rider-documents", key, png);
    assert.equal(await storage.exists("rider-documents", key), true);
    assert.deepEqual(await storage.get("rider-documents", key), png);
    assert.deepEqual(await createLocalPrivateDocumentStorage(root).get("rider-documents", key), png);
    await storage.put("platform-assets", "hero-test.png", png);
    assert.deepEqual(await storage.get("platform-assets", "hero-test.png"), png);
    assert.equal(await storage.delete("platform-assets", "hero-test.png"), true);
    const mp4 = Buffer.from("homepage video");
    const webm = Buffer.from("homepage video");
    await storage.put("platform-assets", "homepage-ad-video.mp4", mp4);
    await storage.put("platform-assets", "homepage-ad-video.webm", webm);
    assert.deepEqual(await storage.get("platform-assets", "homepage-ad-video.mp4"), mp4);
    assert.deepEqual(await storage.get("platform-assets", "homepage-ad-video.webm"), webm);
    await assert.rejects(storage.put("rider-documents", "homepage-ad-video.mp4", mp4), (error) => {
      assertStorageError(error, "DOCUMENT_UNAVAILABLE");
      return true;
    });
    assert.equal(await storage.exists("restaurant-documents", key), false);
    assert.equal(await storage.delete("rider-documents", key), true);
    assert.equal(await storage.delete("rider-documents", key), false);

    await assert.rejects(storage.get("rider-documents", "../outside.png"), (error) => {
      assertStorageError(error, "DOCUMENT_UNAVAILABLE");
      return true;
    });
    await assert.rejects(storage.put("rider-documents", "..\\outside.png", png), (error) => {
      assertStorageError(error, "DOCUMENT_UNAVAILABLE");
      return true;
    });

    const storedRiderDocument = await storeRiderDocument("LICENSE", {
      fileName: "C:\\private\\license.png",
      mimeType: "image/png",
      base64: png.toString("base64")
    });
    assert.equal(storedRiderDocument.originalName, "license.png");
    assert.deepEqual(await storage.get("rider-documents", storedRiderDocument.storagePath), png);

    const pdf = Buffer.from("%PDF-1.4 test document");
    const storedRestaurantDocument = await storeRestaurantDocument("BUSINESS_REGISTRATION", {
      fileName: "../../registration.pdf",
      mimeType: "application/pdf",
      base64: pdf.toString("base64")
    });
    assert.equal(storedRestaurantDocument.originalName, "registration.pdf");
    assert.deepEqual(await storage.get("restaurant-documents", storedRestaurantDocument.storagePath), pdf);
    assert.equal(await readFile(path.join(root, "restaurant-documents", storedRestaurantDocument.storagePath), "utf8"), pdf.toString("utf8"));

    const signatureCases = [
      { mimeType: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0x00]) },
      { mimeType: "image/png", data: png },
      { mimeType: "image/webp", data: Buffer.from("RIFF0000WEBP", "ascii") },
      { mimeType: "application/pdf", data: pdf }
    ];
    for (const item of signatureCases) {
      validatePrivateDocumentSignature(item.data, item.mimeType);
    }

    assert.equal(safeDocumentOriginalName("..\\..\\identity.pdf"), "identity.pdf");
    assert.throws(() => decodePrivateDocument("%%%="));
    assert.throws(() => decodePrivateDocument(Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64")));
    assert.throws(() => validatePrivateDocumentMimeType("text/html"));
    assert.throws(() => validatePrivateDocumentSignature(pdf, "image/png"));
    await assert.rejects(storeRestaurantDocument("LOGO", {
      fileName: "fake.png",
      mimeType: "image/png",
      base64: pdf.toString("base64")
    }));

    process.env.NODE_ENV = "production";
    assert.throws(
      () => resolvePrivateDocumentStorageRoot({ NODE_ENV: "production" }, process.cwd()),
      (error) => {
        assertStorageError(error, "STORAGE_CONFIGURATION_ERROR");
        return true;
      }
    );
    delete process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
    await assert.rejects(initializePrivateDocumentStorage(), (error) => {
      assertStorageError(error, "STORAGE_CONFIGURATION_ERROR");
      return true;
    });
    process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = root;
    assert.throws(
      () => resolvePrivateDocumentStorageRoot({ PRIVATE_DOCUMENT_STORAGE_ROOT: "relative/path" }, process.cwd()),
      (error) => {
        assertStorageError(error, "STORAGE_CONFIGURATION_ERROR");
        return true;
      }
    );
    assert.throws(
      () => resolvePrivateDocumentStorageRoot(
        { PRIVATE_DOCUMENT_STORAGE_ROOT: path.resolve(process.cwd(), "..", "frontend", "public", "private") },
        process.cwd()
      ),
      (error) => {
        assertStorageError(error, "STORAGE_CONFIGURATION_ERROR");
        return true;
      }
    );

    const rootFile = path.join(root, "not-a-directory");
    await writeFile(rootFile, "not a directory");
    const unavailableStorage = createLocalPrivateDocumentStorage(path.join(rootFile, "storage"));
    await assert.rejects(unavailableStorage.put("rider-documents", "blocked.png", png), (error) => {
      assertStorageError(error, "STORAGE_UNAVAILABLE");
      return true;
    });

    const api = express();
    api.get("/storage-failure", (_req, _res, next) => {
      next(new PrivateDocumentStorageError("STORAGE_UNAVAILABLE", `Filesystem path must not leak: ${root}`));
    });
    api.use(errorHandler);
    server = api.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    assert(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/storage-failure`);
    const payload = await response.json() as { error?: { code?: string }; message?: string };
    assert.equal(response.status, 503);
    assert.equal(payload.error?.code, "DOCUMENT_STORAGE_UNAVAILABLE");
    assert(!JSON.stringify(payload).includes(root), "Storage failure response leaked its filesystem path.");

    console.log("Private document storage tests passed: CRUD, namespaces, legacy-safe keys, traversal rejection, filename sanitization, MIME/signature/size validation, production configuration, and safe HTTP storage failures.");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (previousRoot === undefined) delete process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
    else process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = previousRoot;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    await rm(root, { recursive: true, force: true });
  }
}

run().catch((error: unknown) => {
  console.error("Private document storage tests failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
