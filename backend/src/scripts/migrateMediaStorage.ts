import "dotenv/config";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import {
  createS3ObjectStorageProvider,
  hasS3EnvironmentVariables,
  resolveS3Config,
  type ObjectStorageNamespace,
  type ObjectStorageProvider
} from "../utils/objectStorage";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { CommunityImage } from "../models/CommunityImage";
import { SiteSettings } from "../models/SiteSettings";
import { RestaurantMarketingSlot } from "../models/RestaurantMarketingSlot";
import { RiderProfile } from "../models/RiderProfile";
import { Delivery } from "../models/Delivery";
import { ChatMessage } from "../models/ChatMessage";

interface DiscoveredLocalFile {
  namespace: ObjectStorageNamespace;
  key: string;
  absolutePath: string;
  sizeBytes: number;
  sha256: string;
}

interface DbMediaReference {
  collection: string;
  recordId: string;
  field: string;
  namespace: ObjectStorageNamespace;
  storageKey: string;
  legacyStoragePath?: string;
  mimeType?: string;
  expectedSize?: number;
  availableLocally: boolean;
  localSha256?: string;
  localSize?: number;
}

interface MigrationReport {
  generatedAt: string;
  mode: "dry-run" | "backup" | "migrate";
  databaseConnected: boolean;
  databaseStatusNote?: string;
  s3Configured: boolean;
  localScanRoots: string[];
  backupDir: string | null;
  localFileCount: number;
  localTotalBytes: number;
  localFiles: Array<{
    namespace: ObjectStorageNamespace;
    key: string;
    sizeBytes: number;
    sha256: string;
  }>;
  databaseReferences: {
    totalChecked: number;
    matchedCount: number;
    missingCount: number;
    missing: DbMediaReference[];
    matchedByNamespace: Record<string, number>;
  };
  migrationResults?: {
    uploadedCount: number;
    verifiedCount: number;
    skippedAlreadyPresentCount: number;
    failedCount: number;
    failures: Array<{ namespace: ObjectStorageNamespace; key: string; reason: string }>;
    databaseRecordsUpdated: {
      communityImagesProviderUpdated: number;
      marketingSlotsNormalized: number;
    };
    rollbackManifestPath: string | null;
  };
}

const NAMESPACES: ObjectStorageNamespace[] = [
  "menu-images",
  "community-media",
  "restaurant-documents",
  "rider-documents",
  "platform-assets",
  "chat-attachments",
  "marketing-slots"
];

export interface MediaRollbackManifest {
  createdAt: string;
  communityImageIdsRevertedToLocal: string[];
  marketingSlots: Array<{
    id: string;
    restoreStoragePath: string;
  }>;
}

export function parseMediaRollbackManifest(raw: string): MediaRollbackManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Rollback manifest contains invalid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Rollback manifest must be a JSON object.");
  }
  const record = parsed as Record<string, unknown>;
  if (
    typeof record.createdAt !== "string" ||
    !Array.isArray(record.communityImageIdsRevertedToLocal) ||
    !record.communityImageIdsRevertedToLocal.every((id) => typeof id === "string" && mongoose.Types.ObjectId.isValid(id)) ||
    !Array.isArray(record.marketingSlots) ||
    !record.marketingSlots.every((slot) =>
      typeof slot === "object" &&
      slot !== null &&
      !Array.isArray(slot) &&
      typeof (slot as Record<string, unknown>).id === "string" &&
      mongoose.Types.ObjectId.isValid((slot as Record<string, unknown>).id as string) &&
      typeof (slot as Record<string, unknown>).restoreStoragePath === "string" &&
      ((slot as Record<string, unknown>).restoreStoragePath as string).length > 0
    )
  ) {
    throw new Error("Rollback manifest structure or IDs are invalid.");
  }
  return {
    createdAt: record.createdAt,
    communityImageIdsRevertedToLocal: record.communityImageIdsRevertedToLocal as string[],
    marketingSlots: (record.marketingSlots as Array<{ id: string; restoreStoragePath: string }>).map((slot) => ({
      id: slot.id,
      restoreStoragePath: slot.restoreStoragePath
    }))
  };
}

export async function applyMediaRollback(
  manifest: MediaRollbackManifest,
  stores: {
    revertCommunityImagesToLocal: (ids: string[]) => Promise<number>;
    restoreMarketingSlotPath: (id: string, storagePath: string) => Promise<number>;
  }
): Promise<{ communityImagesReverted: number; marketingSlotsRestored: number }> {
  const communityImagesReverted = manifest.communityImageIdsRevertedToLocal.length > 0
    ? await stores.revertCommunityImagesToLocal(manifest.communityImageIdsRevertedToLocal)
    : 0;
  let marketingSlotsRestored = 0;
  for (const slot of manifest.marketingSlots) {
    marketingSlotsRestored += await stores.restoreMarketingSlotPath(slot.id, slot.restoreStoragePath);
  }
  return { communityImagesReverted, marketingSlotsRestored };
}

function parseCliArgs(argv: string[]) {
  const migrate = argv.includes("--migrate");
  const backup = argv.includes("--backup") || migrate;
  const dryRun = argv.includes("--dry-run") || !migrate;
  const backupDirArg = argv.find((arg) => arg.startsWith("--backup-dir="))?.slice("--backup-dir=".length);
  const reportArg = argv.find((arg) => arg.startsWith("--report="))?.slice("--report=".length);
  const rollbackArg = argv.find((arg) => arg.startsWith("--rollback="))?.slice("--rollback=".length);
  return { backup, dryRun, migrate, backupDirArg, reportArg, rollbackArg };
}

function sha256Buffer(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function inferMimeType(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  return "image/jpeg";
}

async function scanLocalFiles(): Promise<{ roots: string[]; files: DiscoveredLocalFile[] }> {
  const candidateBaseDirs = new Set<string>();
  const envRoot = process.env.PRIVATE_DOCUMENT_STORAGE_ROOT?.trim();
  if (envRoot && path.isAbsolute(envRoot)) {
    candidateBaseDirs.add(path.resolve(envRoot));
  }
  candidateBaseDirs.add(path.resolve(process.cwd(), "private"));

  const namespaceDirCandidates = new Map<ObjectStorageNamespace, string[]>();
  for (const ns of NAMESPACES) {
    const dirs = Array.from(candidateBaseDirs).map((base) => path.join(base, ns));
    if (ns === "community-media" && process.env.COMMUNITY_MEDIA_STORAGE_ROOT?.trim()) {
      const cRoot = process.env.COMMUNITY_MEDIA_STORAGE_ROOT.trim();
      if (path.isAbsolute(cRoot)) {
        dirs.unshift(path.join(cRoot, "community-media"));
      }
    }
    if (ns === "marketing-slots") {
      dirs.push(path.resolve(process.cwd(), "storage", "marketing-slots"));
    }
    namespaceDirCandidates.set(ns, Array.from(new Set(dirs)));
  }

  const discovered = new Map<string, DiscoveredLocalFile>();
  const existingRoots = new Set<string>();

  for (const ns of NAMESPACES) {
    for (const dir of namespaceDirCandidates.get(ns) ?? []) {
      let entries: string[];
      try {
        entries = await readdir(dir);
      } catch {
        continue;
      }
      existingRoots.add(dir);
      for (const entry of entries) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(entry)) continue;
        const abs = path.join(dir, entry);
        try {
          const info = await stat(abs);
          if (!info.isFile()) continue;
          const mapKey = `${ns}/${entry}`;
          if (discovered.has(mapKey)) continue;
          const bytes = await readFile(abs);
          discovered.set(mapKey, {
            namespace: ns,
            key: entry,
            absolutePath: abs,
            sizeBytes: bytes.length,
            sha256: sha256Buffer(bytes)
          });
        } catch {
          // Skip unreadable files cleanly
        }
      }
    }
  }

  return {
    roots: Array.from(existingRoots),
    files: Array.from(discovered.values()).sort((a, b) =>
      `${a.namespace}/${a.key}`.localeCompare(`${b.namespace}/${b.key}`)
    )
  };
}

async function createNonDestructiveBackup(
  files: DiscoveredLocalFile[],
  backupDir: string
): Promise<string> {
  await mkdir(backupDir, { recursive: true });
  const manifestEntries: Array<{
    namespace: ObjectStorageNamespace;
    key: string;
    sourcePath: string;
    backupRelativePath: string;
    sizeBytes: number;
    sha256: string;
  }> = [];

  for (const file of files) {
    const destDir = path.join(backupDir, file.namespace);
    await mkdir(destDir, { recursive: true });
    const destPath = path.join(destDir, file.key);
    await copyFile(file.absolutePath, destPath);
    const copiedBytes = await readFile(destPath);
    const copiedHash = sha256Buffer(copiedBytes);
    if (copiedHash !== file.sha256) {
      throw new Error(`Backup verification failed for ${file.namespace}/${file.key}.`);
    }
    manifestEntries.push({
      namespace: file.namespace,
      key: file.key,
      sourcePath: file.absolutePath,
      backupRelativePath: `${file.namespace}/${file.key}`,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256
    });
  }

  await writeFile(
    path.join(backupDir, "backup-manifest.json"),
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        fileCount: manifestEntries.length,
        totalBytes: manifestEntries.reduce((sum, item) => sum + item.sizeBytes, 0),
        files: manifestEntries
      },
      null,
      2
    ),
    "utf8"
  );

  return backupDir;
}

async function collectDatabaseReferences(
  localFileIndex: Map<string, DiscoveredLocalFile>
): Promise<{
  references: DbMediaReference[];
  communityLocalIds: string[];
  marketingSlotsToNormalize: Array<{ id: string; previousStoragePath: string; normalizedKey: string }>;
}> {
  const references: DbMediaReference[] = [];
  const communityLocalIds: string[] = [];
  const marketingSlotsToNormalize: Array<{ id: string; previousStoragePath: string; normalizedKey: string }> = [];

  const recordRef = (
    collection: string,
    recordId: string,
    field: string,
    namespace: ObjectStorageNamespace,
    rawKey: string,
    mimeType?: string,
    expectedSize?: number
  ) => {
    const normalizedKey = path.basename(rawKey);
    const found = localFileIndex.get(`${namespace}/${normalizedKey}`);
    references.push({
      collection,
      recordId,
      field,
      namespace,
      storageKey: normalizedKey,
      ...(normalizedKey !== rawKey ? { legacyStoragePath: rawKey } : {}),
      mimeType,
      expectedSize,
      availableLocally: Boolean(found),
      ...(found ? { localSha256: found.sha256, localSize: found.sizeBytes } : {})
    });
  };

  const menuItems = await MenuItem.find({ "image.storagePath": { $exists: true, $ne: "" } })
    .select("+image.storagePath image.mimeType image.size")
    .lean();
  for (const item of menuItems) {
    const img = (item as any).image;
    if (img?.storagePath) {
      recordRef("MenuItem", item._id.toString(), "image", "menu-images", img.storagePath, img.mimeType, img.size);
    }
  }

  const restaurants = await Restaurant.find({})
    .select(
      "+logo.storagePath +coverImage.storagePath +catalogPreviewImage.storagePath " +
      "+businessRegistrationDocument.storagePath +ownerIdentityDocument.storagePath +additionalDocument.storagePath " +
      "+galleryImages.storagePath"
    )
    .lean();
  for (const rest of restaurants) {
    const r = rest as any;
    for (const field of [
      "logo",
      "coverImage",
      "catalogPreviewImage",
      "businessRegistrationDocument",
      "ownerIdentityDocument",
      "additionalDocument"
    ]) {
      if (r[field]?.storagePath) {
        recordRef("Restaurant", rest._id.toString(), field, "restaurant-documents", r[field].storagePath, r[field].mimeType, r[field].size);
      }
    }
    for (const [idx, g] of (r.galleryImages ?? []).entries()) {
      if (g?.storagePath) {
        recordRef("Restaurant", rest._id.toString(), `galleryImages[${idx}]`, "restaurant-documents", g.storagePath, g.mimeType, g.size);
      }
    }
  }

  const communityImages = await CommunityImage.find({ status: { $ne: "DELETED" } }).lean();
  for (const cImg of communityImages) {
    if (cImg.storageKey) {
      recordRef("CommunityImage", cImg._id.toString(), "storageKey", "community-media", cImg.storageKey, cImg.mimeType, cImg.sizeBytes);
    }
    if (cImg.thumbnailKey) {
      recordRef("CommunityImage", cImg._id.toString(), "thumbnailKey", "community-media", cImg.thumbnailKey, cImg.mimeType);
    }
    if (cImg.storageProvider === "local") {
      communityLocalIds.push(cImg._id.toString());
    }
  }

  const siteSettingsDocs = await SiteSettings.find({})
    .select("+heroImage.storagePath +homepageAdVideo.storagePath +homepageAdVideos.storagePath +promotions.image.storagePath +categoryImages.image.storagePath")
    .lean();
  for (const doc of siteSettingsDocs) {
    const s = doc as any;
    if (s.heroImage?.storagePath) {
      recordRef("SiteSettings", doc._id.toString(), "heroImage", "platform-assets", s.heroImage.storagePath, s.heroImage.mimeType, s.heroImage.size);
    }
    if (s.homepageAdVideo?.storagePath) {
      recordRef("SiteSettings", doc._id.toString(), "homepageAdVideo", "platform-assets", s.homepageAdVideo.storagePath, s.homepageAdVideo.mimeType, s.homepageAdVideo.size);
    }
    for (const [idx, v] of (s.homepageAdVideos ?? []).entries()) {
      if (v?.storagePath) {
        recordRef("SiteSettings", doc._id.toString(), `homepageAdVideos[${idx}]`, "platform-assets", v.storagePath, v.mimeType, v.size);
      }
    }
    for (const [idx, p] of (s.promotions ?? []).entries()) {
      if (p?.image?.storagePath) {
        recordRef("SiteSettings", doc._id.toString(), `promotions[${idx}].image`, "platform-assets", p.image.storagePath, p.image.mimeType, p.image.size);
      }
    }
    for (const [idx, c] of (s.categoryImages ?? []).entries()) {
      if (c?.image?.storagePath) {
        recordRef("SiteSettings", doc._id.toString(), `categoryImages[${idx}].image`, "platform-assets", c.image.storagePath, c.image.mimeType, c.image.size);
      }
    }
  }

  const slots = await RestaurantMarketingSlot.find({ "media.storagePath": { $exists: true, $ne: "" } })
    .select("+media.storagePath media.mimeType media.size")
    .lean();
  for (const slot of slots) {
    const m = (slot as any).media;
    if (m?.storagePath) {
      const normalized = path.basename(m.storagePath);
      recordRef("RestaurantMarketingSlot", slot._id.toString(), "media", "marketing-slots", m.storagePath, m.mimeType, m.size);
      if (m.storagePath !== normalized) {
        marketingSlotsToNormalize.push({
          id: slot._id.toString(),
          previousStoragePath: m.storagePath,
          normalizedKey: normalized
        });
      }
    }
  }

  const riders = await RiderProfile.find({})
    .select(
      "+profilePhoto.storagePath +cnicFront.storagePath +cnicBack.storagePath " +
      "+drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath +insuranceDocument.storagePath"
    )
    .lean();
  for (const rider of riders) {
    const r = rider as any;
    for (const field of [
      "profilePhoto",
      "cnicFront",
      "cnicBack",
      "drivingLicenseImage",
      "vehicleRegistrationDocument",
      "insuranceDocument"
    ]) {
      if (r[field]?.storagePath) {
        recordRef("RiderProfile", rider._id.toString(), field, "rider-documents", r[field].storagePath, r[field].mimeType, r[field].size);
      }
    }
  }

  const deliveries = await Delivery.find({ "proofOfDelivery.photo.storagePath": { $exists: true, $ne: "" } })
    .select("+proofOfDelivery.photo.storagePath proofOfDelivery.photo.mimeType proofOfDelivery.photo.size")
    .lean();
  for (const delivery of deliveries) {
    const photo = (delivery as any).proofOfDelivery?.photo;
    if (photo?.storagePath) {
      recordRef("Delivery", delivery._id.toString(), "proofOfDelivery.photo", "rider-documents", photo.storagePath, photo.mimeType, photo.size);
    }
  }

  const messages = await ChatMessage.find({ "attachment.storageKey": { $exists: true, $ne: "" } })
    .select("+attachment.storageKey attachment.mimeType attachment.size")
    .lean();
  for (const msg of messages) {
    const att = (msg as any).attachment;
    if (att?.storageKey) {
      recordRef("ChatMessage", msg._id.toString(), "attachment", "chat-attachments", att.storageKey, att.mimeType, att.size);
    }
  }

  return { references, communityLocalIds, marketingSlotsToNormalize };
}

async function uploadAndVerifyS3(
  s3: ObjectStorageProvider,
  files: DiscoveredLocalFile[]
): Promise<{
  uploadedKeys: Set<string>;
  uploadedCount: number;
  verifiedCount: number;
  skippedAlreadyPresentCount: number;
  failures: Array<{ namespace: ObjectStorageNamespace; key: string; reason: string }>;
}> {
  await s3.checkHealth();
  const uploadedKeys = new Set<string>();
  const failures: Array<{ namespace: ObjectStorageNamespace; key: string; reason: string }> = [];
  let uploadedCount = 0;
  let verifiedCount = 0;
  let skippedAlreadyPresentCount = 0;

  for (const file of files) {
    try {
      const bytes = await readFile(file.absolutePath);
      const alreadyExists = await s3.exists(file.namespace, file.key);
      if (alreadyExists) {
        const remoteBytes = await s3.get(file.namespace, file.key);
        if (sha256Buffer(remoteBytes) === file.sha256) {
          skippedAlreadyPresentCount++;
          verifiedCount++;
          uploadedKeys.add(`${file.namespace}/${file.key}`);
          continue;
        }
      }
      await s3.put(file.namespace, file.key, bytes, {
        contentType: inferMimeType(file.key),
        overwrite: true
      });
      uploadedCount++;
      const verifiedBytes = await s3.get(file.namespace, file.key);
      if (sha256Buffer(verifiedBytes) !== file.sha256) {
        failures.push({ namespace: file.namespace, key: file.key, reason: "Checksum mismatch after upload." });
        continue;
      }
      verifiedCount++;
      uploadedKeys.add(`${file.namespace}/${file.key}`);
    } catch (error) {
      failures.push({
        namespace: file.namespace,
        key: file.key,
        reason: error instanceof Error ? error.message : "Upload verification failed."
      });
    }
  }

  return { uploadedKeys, uploadedCount, verifiedCount, skippedAlreadyPresentCount, failures };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.rollbackArg) {
    const manifestPath = path.resolve(args.rollbackArg);
    const manifest = parseMediaRollbackManifest(await readFile(manifestPath, "utf8"));
    const mongoUri = process.env.MONGODB_URI?.trim();
    if (!mongoUri) {
      throw new Error("Cannot run --rollback: MONGODB_URI is not configured.");
    }
    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 8000 });
    try {
      const outcome = await applyMediaRollback(manifest, {
        revertCommunityImagesToLocal: async (ids) => {
          const res = await CommunityImage.updateMany(
            { _id: { $in: ids } },
            { $set: { storageProvider: "local" } }
          );
          return res.modifiedCount;
        },
        restoreMarketingSlotPath: async (id, storagePath) => {
          const res = await RestaurantMarketingSlot.updateOne(
            { _id: id },
            { $set: { "media.storagePath": storagePath } }
          );
          return res.modifiedCount;
        }
      });
      console.log(JSON.stringify({ mode: "rollback", manifestPath, ...outcome }, null, 2));
    } finally {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    }
    return;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const { roots, files } = await scanLocalFiles();
  const fileIndex = new Map<string, DiscoveredLocalFile>(
    files.map((item) => [`${item.namespace}/${item.key}`, item])
  );

  let backupDir: string | null = null;
  if (args.backup) {
    const resolvedBackupDir = args.backupDirArg
      ? path.resolve(args.backupDirArg)
      : path.resolve(process.cwd(), "backups", `media-backup-${timestamp}`);
    backupDir = await createNonDestructiveBackup(files, resolvedBackupDir);
  }

  const mongoUri = process.env.MONGODB_URI?.trim();
  let databaseConnected = false;
  let databaseStatusNote: string | undefined;
  let references: DbMediaReference[] = [];
  let communityLocalIds: string[] = [];
  let marketingSlotsToNormalize: Array<{ id: string; previousStoragePath: string; normalizedKey: string }> = [];

  if (mongoUri) {
    try {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
      databaseConnected = true;
      const collected = await collectDatabaseReferences(fileIndex);
      references = collected.references;
      communityLocalIds = collected.communityLocalIds;
      marketingSlotsToNormalize = collected.marketingSlotsToNormalize;
    } catch (error) {
      if (args.migrate) {
        throw new Error(
          `Database connection failed during --migrate (${error instanceof Error ? error.name : "ConnectionError"}).`
        );
      }
      databaseStatusNote = `Database connection unavailable during audit (${error instanceof Error ? error.name : "ConnectionError"}); local file backup and checksum inventory completed.`;
    } finally {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    }
  } else {
    databaseStatusNote = "MONGODB_URI is not set; local file backup and checksum inventory completed without database reconciliation.";
  }

  const missing = references.filter((ref) => !ref.availableLocally);
  const matchedByNamespace: Record<string, number> = {};
  for (const ref of references) {
    if (ref.availableLocally) {
      matchedByNamespace[ref.namespace] = (matchedByNamespace[ref.namespace] ?? 0) + 1;
    }
  }

  const s3Configured = hasS3EnvironmentVariables(process.env);
  const report: MigrationReport = {
    generatedAt: new Date().toISOString(),
    mode: args.migrate ? "migrate" : args.backup ? "backup" : "dry-run",
    databaseConnected,
    ...(databaseStatusNote ? { databaseStatusNote } : {}),
    s3Configured,
    localScanRoots: roots,
    backupDir,
    localFileCount: files.length,
    localTotalBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
    localFiles: files.map((f) => ({
      namespace: f.namespace,
      key: f.key,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256
    })),
    databaseReferences: {
      totalChecked: references.length,
      matchedCount: references.length - missing.length,
      missingCount: missing.length,
      missing,
      matchedByNamespace
    }
  };

  if (args.migrate) {
    if (!s3Configured) {
      throw new Error("Cannot run --migrate: S3 object storage environment variables are not configured.");
    }
    const s3Provider = createS3ObjectStorageProvider(resolveS3Config(process.env));
    const uploadResult = await uploadAndVerifyS3(s3Provider, files);

    let communityUpdated = 0;
    let marketingUpdated = 0;
    let rollbackManifestPath: string | null = null;

    if (uploadResult.failures.length === 0 && mongoUri && uploadResult.verifiedCount === files.length) {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 8000 });
      try {
        const verifiedCommunityIds: string[] = [];
        const communityDocs = await CommunityImage.find({ _id: { $in: communityLocalIds } }).lean();
        for (const doc of communityDocs) {
          const mainOk = doc.storageKey ? uploadResult.uploadedKeys.has(`community-media/${doc.storageKey}`) : false;
          const thumbOk = !doc.thumbnailKey || uploadResult.uploadedKeys.has(`community-media/${doc.thumbnailKey}`);
          if (mainOk && thumbOk) verifiedCommunityIds.push(doc._id.toString());
        }

        const verifiedSlots = marketingSlotsToNormalize.filter((slot) =>
          uploadResult.uploadedKeys.has(`marketing-slots/${slot.normalizedKey}`)
        );

        const rollbackPayload = {
          createdAt: new Date().toISOString(),
          communityImageIdsRevertedToLocal: verifiedCommunityIds,
          marketingSlots: verifiedSlots.map((s) => ({
            id: s.id,
            restoreStoragePath: s.previousStoragePath
          }))
        };

        const reportDir = path.resolve(process.cwd(), "backups");
        await mkdir(reportDir, { recursive: true });
        rollbackManifestPath = path.join(reportDir, `rollback-manifest-${timestamp}.json`);
        await writeFile(rollbackManifestPath, JSON.stringify(rollbackPayload, null, 2), "utf8");

        if (verifiedCommunityIds.length > 0) {
          const res = await CommunityImage.updateMany(
            { _id: { $in: verifiedCommunityIds } },
            { $set: { storageProvider: "s3" } }
          );
          communityUpdated = res.modifiedCount;
        }

        for (const slot of verifiedSlots) {
          const res = await RestaurantMarketingSlot.updateOne(
            { _id: slot.id },
            { $set: { "media.storagePath": slot.normalizedKey } }
          );
          marketingUpdated += res.modifiedCount;
        }
      } finally {
        if (mongoose.connection.readyState !== 0) {
          await mongoose.disconnect();
        }
      }
    }

    report.migrationResults = {
      uploadedCount: uploadResult.uploadedCount,
      verifiedCount: uploadResult.verifiedCount,
      skippedAlreadyPresentCount: uploadResult.skippedAlreadyPresentCount,
      failedCount: uploadResult.failures.length,
      failures: uploadResult.failures,
      databaseRecordsUpdated: {
        communityImagesProviderUpdated: communityUpdated,
        marketingSlotsNormalized: marketingUpdated
      },
      rollbackManifestPath
    };
  }

  const reportDir = path.resolve(process.cwd(), "backups");
  await mkdir(reportDir, { recursive: true });
  const reportPath = args.reportArg
    ? path.resolve(args.reportArg)
    : path.join(reportDir, `media-migration-report-${timestamp}.json`);
  await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log(JSON.stringify({
    mode: report.mode,
    databaseConnected: report.databaseConnected,
    ...(report.databaseStatusNote ? { databaseStatusNote: report.databaseStatusNote } : {}),
    s3Configured: report.s3Configured,
    localFileCount: report.localFileCount,
    localTotalBytes: report.localTotalBytes,
    backupDir: report.backupDir,
    reportPath,
    databaseReferences: {
      totalChecked: report.databaseReferences.totalChecked,
      matchedCount: report.databaseReferences.matchedCount,
      missingCount: report.databaseReferences.missingCount
    },
    ...(report.migrationResults ? { migrationResults: report.migrationResults } : {})
  }, null, 2));
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error("Media storage migration tool failed:", error instanceof Error ? error.message : "Unknown error.");
    process.exitCode = 1;
  });
}
