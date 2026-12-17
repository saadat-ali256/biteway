import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  assertMongoToolAvailable,
  verifyRecoveryBundle,
  type BackupManifest
} from "./backupRecovery";
import {
  createPrivateDocumentBackup,
  restorePrivateDocuments,
  verifyPrivateDocumentBackup
} from "../utils/privateDocumentBackup";

async function checksum(filePath: string): Promise<string> {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function run(): Promise<void> {
  const testRoot = await mkdtemp(path.join(os.tmpdir(), "food-delivery-backup-recovery-"));
  const sourceRoot = path.join(testRoot, "source-private");
  const bundleRoot = path.join(testRoot, "backup-bundle");
  const restoreRoot = path.join(testRoot, "restored-private");

  try {
    await mkdir(path.join(sourceRoot, "restaurant-documents", "empty-subfolder"), { recursive: true });
    await mkdir(path.join(sourceRoot, "rider-documents"), { recursive: true });
    const restaurantFile = path.join(sourceRoot, "restaurant-documents", "synthetic-registration.pdf");
    const riderFile = path.join(sourceRoot, "rider-documents", "synthetic-id.png");
    await writeFile(restaurantFile, Buffer.from("%PDF-1.4 synthetic backup test"));
    await writeFile(riderFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 7, 8, 9]));
    const sourceHashes = [await checksum(restaurantFile), await checksum(riderFile)];
    await mkdir(bundleRoot);

    const manifest = await createPrivateDocumentBackup(sourceRoot, bundleRoot);
    assert.equal(manifest.fileCount, 2);
    assert.equal(manifest.directories.length, 3);
    await verifyPrivateDocumentBackup(bundleRoot, manifest);

    const archivePath = path.join(bundleRoot, "database.archive.gz");
    const archive = Buffer.from("synthetic database archive for integrity tests");
    await writeFile(archivePath, archive);
    const backupId = "food-delivery-20261130T113851Z-0123456789abcdef";
    const bundleManifest: BackupManifest = {
      formatVersion: 1,
      backupId,
      backupStartedAt: "2026-11-30T11:38:51.000Z",
      createdAt: "2026-11-30T11:38:52.000Z",
      sourceDatabase: "food_delivery_synthetic",
      databaseArchive: {
        file: "database.archive.gz",
        size: archive.length,
        sha256: createHash("sha256").update(archive).digest("hex")
      },
      collectionCounts: [{ name: "synthetic_records", count: 1 }],
      privateDocuments: manifest
    };
    await writeFile(path.join(bundleRoot, "manifest.json"), JSON.stringify(bundleManifest));
    await verifyRecoveryBundle(bundleRoot, bundleManifest);

    await restorePrivateDocuments(bundleRoot, manifest, restoreRoot, sourceRoot);
    assert.equal(await checksum(path.join(restoreRoot, "restaurant-documents", "synthetic-registration.pdf")), sourceHashes[0]);
    assert.equal(await checksum(path.join(restoreRoot, "rider-documents", "synthetic-id.png")), sourceHashes[1]);
    assert.equal(await checksum(restaurantFile), sourceHashes[0]);
    assert.equal(await checksum(riderFile), sourceHashes[1]);

    const existingTarget = path.join(testRoot, "existing-target");
    await mkdir(existingTarget);
    const sentinel = path.join(existingTarget, "keep.txt");
    await writeFile(sentinel, "must remain untouched");
    await assert.rejects(restorePrivateDocuments(bundleRoot, manifest, existingTarget, sourceRoot));
    assert.equal(await readFile(sentinel, "utf8"), "must remain untouched");

    const traversalManifest = {
      ...manifest,
      fileCount: manifest.fileCount + 1,
      files: [...manifest.files, { path: "../outside.pdf", size: 0, sha256: "0".repeat(64) }]
    };
    await assert.rejects(verifyPrivateDocumentBackup(bundleRoot, traversalManifest as typeof manifest), /unsafe relative path/);
    await writeFile(archivePath, Buffer.from("altered archive"));
    await assert.rejects(verifyRecoveryBundle(bundleRoot, bundleManifest), /archive is missing or failed integrity verification/);
    await rm(path.join(bundleRoot, "documents", "rider-documents", "synthetic-id.png"));
    await assert.rejects(verifyPrivateDocumentBackup(bundleRoot, manifest), /contents do not match|checksum or size/);
    await assert.rejects(
      createPrivateDocumentBackup("relative-source", bundleRoot),
      /absolute paths/
    );
    await assert.rejects(
      assertMongoToolAvailable("mongodump-intentionally-unavailable-test"),
      /required but was not found/
    );

    console.log("Backup recovery tests passed: document backup/restore, checksums, empty directories, traversal/incomplete bundle rejection, no-overwrite target, source preservation, invalid paths, and missing MongoDB tool handling.");
  } finally {
    await rm(testRoot, { recursive: true, force: true });
  }
}

run().catch((error: unknown) => {
  console.error("Backup recovery tests failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
