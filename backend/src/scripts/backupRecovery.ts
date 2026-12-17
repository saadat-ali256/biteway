import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { chmod, lstat, mkdtemp, mkdir, readFile, realpath, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import dotenv from "dotenv";
import {
  createPrivateDocumentBackup,
  restorePrivateDocuments,
  verifyPrivateDocumentBackup,
  type PrivateDocumentManifest
} from "../utils/privateDocumentBackup";
import { resolvePrivateDocumentStorageRoot } from "../utils/privateDocumentStorage";
import { sendOperationalAlert } from "../services/alerting";
import { logger } from "../utils/logger";

dotenv.config();

interface CollectionCount {
  name: string;
  count: number;
}

export interface BackupManifest {
  formatVersion: 1;
  backupId: string;
  backupStartedAt: string;
  createdAt: string;
  sourceDatabase: string;
  databaseArchive: {
    file: "database.archive.gz";
    size: number;
    sha256: string;
  };
  collectionCounts: CollectionCount[];
  privateDocuments: PrivateDocumentManifest;
}

const DATABASE_NAME_PATTERN = /^[A-Za-z0-9_-]{1,63}$/;
const RESTORE_DATABASE_PATTERN = /^food_delivery_restore_[a-f0-9]{12,32}$/;
const MANIFEST_FILE = "manifest.json";
const DATABASE_ARCHIVE_FILE = "database.archive.gz";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireDatabaseName(value: string | undefined, field: string): string {
  if (!value || !DATABASE_NAME_PATTERN.test(value)) {
    throw new Error(`${field} must be a MongoDB database name using letters, numbers, underscores, or hyphens.`);
  }
  return value;
}

function requireAbsoluteDirectory(value: string, field: string): string {
  if (!path.isAbsolute(value)) throw new Error(`${field} must be an absolute path.`);
  return path.resolve(value);
}

function pathsOverlap(first: string, second: string): boolean {
  const firstPath = path.resolve(first);
  const secondPath = path.resolve(second);
  const firstRelative = path.relative(firstPath, secondPath);
  const secondRelative = path.relative(secondPath, firstPath);
  const within = (relative: string) => relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
  return within(firstRelative) || within(secondRelative);
}

async function assertExternalPath(candidate: string, description: string): Promise<void> {
  const projectRootCandidate = path.resolve(process.cwd(), "..");
  const projectRoot = await realpath(projectRootCandidate).catch(() => projectRootCandidate);
  if (pathsOverlap(candidate, projectRoot)) {
    throw new Error(`${description} must be outside the application repository.`);
  }
  const frontendCandidates = [
    path.resolve(process.cwd(), "frontend"),
    path.resolve(process.cwd(), "..", "frontend")
  ];
  for (const frontendCandidate of frontendCandidates) {
    const frontendRoot = await realpath(frontendCandidate).catch(() => undefined);
    if (frontendRoot && pathsOverlap(candidate, frontendRoot)) {
      throw new Error(`${description} cannot overlap frontend assets.`);
    }
  }
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function runTool(tool: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, { stdio: "ignore", windowsHide: true });
    child.once("error", () => reject(new Error(`${tool} is unavailable or could not be started.`)));
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${tool} exited unsuccessfully (exit code ${String(code)}).`));
    });
  });
}

export async function assertMongoToolAvailable(tool: string): Promise<void> {
  if (!/^[A-Za-z0-9._-]+$/.test(tool)) throw new Error("Invalid MongoDB tool name.");
  try {
    await runTool(tool, ["--version"]);
  } catch {
    throw new Error(`${tool} is required but was not found or could not run. Install the official MongoDB Database Tools and add them to PATH.`);
  }
}

async function withTemporaryMongoConfig<T>(uri: string, action: (configPath: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "food-delivery-mongo-tools-"));
  try {
    await chmod(directory, 0o700);
    const configPath = path.join(directory, "connection.yaml");
    await writeFile(configPath, `uri: ${JSON.stringify(uri)}\n`, { flag: "wx", mode: 0o600 });
    return await action(configPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function getCollectionCounts(uri: string, databaseName: string): Promise<CollectionCount[]> {
  let connection: mongoose.Connection | undefined;
  try {
    connection = await mongoose.createConnection(uri, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 10000
    }).asPromise();
    if (!connection.db) throw new Error("Database handle was not created.");
    const collections = await connection.db.listCollections({}, { nameOnly: true }).toArray();
    const counts: CollectionCount[] = [];
    for (const collection of collections.filter((item) => !item.name.startsWith("system.")).sort((a, b) => a.name.localeCompare(b.name))) {
      const count = await connection.db.collection(collection.name).countDocuments({});
      counts.push({ name: collection.name, count });
    }
    return counts;
  } catch {
    throw new Error("Unable to safely inspect MongoDB collection counts.");
  } finally {
    if (connection) await connection.close().catch(() => undefined);
  }
}

async function verifyRestoredDatabase(
  uri: string,
  targetDatabase: string,
  expectedCounts: CollectionCount[]
): Promise<void> {
  const actualCounts = await getCollectionCounts(uri, targetDatabase);
  if (JSON.stringify(actualCounts) !== JSON.stringify(expectedCounts)) {
    throw new Error("Restored MongoDB collection counts do not match the backup manifest.");
  }

  let connection: mongoose.Connection | undefined;
  try {
    connection = await mongoose.createConnection(uri, {
      dbName: targetDatabase,
      serverSelectionTimeoutMS: 10000
    }).asPromise();
    if (!connection.db) throw new Error("Database handle was not created.");
    for (const collection of expectedCounts) {
      if (collection.count > 0) {
        const representative = await connection.db.collection(collection.name).findOne({}, { projection: { _id: 1 } });
        if (!representative) throw new Error("Restored collection is missing representative data.");
      }
    }
  } catch {
    throw new Error("Restored MongoDB representative-data verification failed.");
  } finally {
    if (connection) await connection.close().catch(() => undefined);
  }
}

async function assertRestoreDatabaseIsEmpty(uri: string, databaseName: string): Promise<void> {
  let connection: mongoose.Connection | undefined;
  try {
    connection = await mongoose.createConnection(uri, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 10000
    }).asPromise();
    if (!connection.db) throw new Error("Database handle was not created.");
    const collections = await connection.db.listCollections({}, { nameOnly: true }).toArray();
    if (collections.length > 0) throw new Error("Target database already contains collections.");
  } catch (error) {
    if (error instanceof Error && error.message === "Target database already contains collections.") throw error;
    throw new Error("Unable to verify that the restore target database is empty.");
  } finally {
    if (connection) await connection.close().catch(() => undefined);
  }
}

function validateManifest(value: unknown): BackupManifest {
  if (!isRecord(value)) throw new Error("Backup manifest is invalid.");
  const archive = value.databaseArchive;
  if (
    value.formatVersion !== 1 ||
    typeof value.backupId !== "string" ||
    !/^food-delivery-\d{8}T\d{6}Z-[a-f0-9]{16}$/.test(value.backupId) ||
    typeof value.backupStartedAt !== "string" ||
    Number.isNaN(Date.parse(value.backupStartedAt)) ||
    typeof value.createdAt !== "string" ||
    Number.isNaN(Date.parse(value.createdAt)) ||
    typeof value.sourceDatabase !== "string" ||
    !DATABASE_NAME_PATTERN.test(value.sourceDatabase) ||
    !isRecord(archive) ||
    archive.file !== DATABASE_ARCHIVE_FILE ||
    !Number.isSafeInteger(archive.size) ||
    (archive.size as number) < 1 ||
    typeof archive.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(archive.sha256) ||
    !Array.isArray(value.collectionCounts) ||
    !isRecord(value.privateDocuments)
  ) {
    throw new Error("Backup manifest is invalid.");
  }

  const collectionCounts: CollectionCount[] = [];
  const collectionNames = new Set<string>();
  for (const item of value.collectionCounts) {
    if (
      !isRecord(item) ||
      typeof item.name !== "string" ||
      item.name.length === 0 ||
      !Number.isSafeInteger(item.count) ||
      (item.count as number) < 0 ||
      collectionNames.has(item.name)
    ) {
      throw new Error("Backup manifest collection counts are invalid.");
    }
    collectionNames.add(item.name);
    collectionCounts.push({ name: item.name, count: item.count as number });
  }

  const documents = value.privateDocuments as unknown as PrivateDocumentManifest;
  return {
    formatVersion: 1,
    backupId: value.backupId,
    backupStartedAt: value.backupStartedAt,
    createdAt: value.createdAt,
    sourceDatabase: value.sourceDatabase,
    databaseArchive: {
      file: DATABASE_ARCHIVE_FILE,
      size: archive.size as number,
      sha256: archive.sha256
    },
    collectionCounts,
    privateDocuments: documents
  };
}

async function readManifest(bundleRoot: string): Promise<BackupManifest> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path.join(bundleRoot, MANIFEST_FILE), "utf8"));
  } catch {
    throw new Error("Backup manifest is missing or invalid JSON.");
  }
  return validateManifest(value);
}

export async function verifyRecoveryBundle(bundleRoot: string, manifest: BackupManifest): Promise<void> {
  const bundleMetadata = await lstat(bundleRoot);
  if (!bundleMetadata.isDirectory() || bundleMetadata.isSymbolicLink()) {
    throw new Error("Backup bundle must be a real directory.");
  }
  const entries = await readdir(bundleRoot, { withFileTypes: true });
  const expectedEntries = new Set([DATABASE_ARCHIVE_FILE, MANIFEST_FILE, "documents"]);
  if (
    entries.length !== expectedEntries.size ||
    entries.some((entry) => !expectedEntries.has(entry.name) || entry.isSymbolicLink())
  ) {
    throw new Error("Backup bundle contains missing or unexpected entries.");
  }
  const archivePath = path.join(bundleRoot, DATABASE_ARCHIVE_FILE);
  const archiveMetadata = await lstat(archivePath).catch(() => undefined);
  if (
    !archiveMetadata ||
    !archiveMetadata.isFile() ||
    archiveMetadata.isSymbolicLink() ||
    archiveMetadata.size !== manifest.databaseArchive.size ||
    await hashFile(archivePath) !== manifest.databaseArchive.sha256
  ) {
    throw new Error("MongoDB archive is missing or failed integrity verification.");
  }
  await verifyPrivateDocumentBackup(bundleRoot, manifest.privateDocuments);
}

async function backup(parentArgument: string, uri: string, databaseName: string, encryptionConfirmed: boolean): Promise<void> {
  const parentPath = requireAbsoluteDirectory(parentArgument, "Backup destination parent");
  const parentMetadata = await lstat(parentPath).catch(() => undefined);
  if (!parentMetadata?.isDirectory() || parentMetadata.isSymbolicLink()) {
    throw new Error("Backup destination parent must already exist as a real directory.");
  }
  const parent = await realpath(parentPath);
  const sourceRoot = await realpath(resolvePrivateDocumentStorageRoot());
  await assertExternalPath(parent, "Backup destination");
  const backupId = `food-delivery-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-${randomBytes(8).toString("hex")}`;
  const bundleRoot = path.join(parent, backupId);
  if (pathsOverlap(sourceRoot, bundleRoot)) throw new Error("Backup destination cannot overlap private document storage.");

  if (process.env.NODE_ENV === "production" && !encryptionConfirmed) {
    throw new Error("Production backup requires --confirm-encrypted-destination after verifying destination encryption.");
  }
  await assertMongoToolAvailable("mongodump");
  const archivePath = path.join(bundleRoot, DATABASE_ARCHIVE_FILE);
  let createdBundle = false;
  const startedAt = new Date();
  try {
    await mkdir(bundleRoot, { recursive: false, mode: 0o700 });
    createdBundle = true;
    await chmod(bundleRoot, 0o700);
    const beforeCounts = await getCollectionCounts(uri, databaseName);
    await withTemporaryMongoConfig(uri, async (configPath) => {
      await runTool("mongodump", [
        "--config", configPath,
        "--db", databaseName,
        "--archive", archivePath,
        "--gzip"
      ]);
    });
    const afterCounts = await getCollectionCounts(uri, databaseName);
    if (JSON.stringify(beforeCounts) !== JSON.stringify(afterCounts)) {
      throw new Error("Database collection counts changed during backup; pause writes and retry.");
    }
    const archiveMetadata = await stat(archivePath);
    if (archiveMetadata.size < 1) throw new Error("MongoDB archive is empty.");
    await chmod(archivePath, 0o600);
    const privateDocuments = await createPrivateDocumentBackup(sourceRoot, bundleRoot);
    const manifest: BackupManifest = {
      formatVersion: 1,
      backupId,
      backupStartedAt: startedAt.toISOString(),
      createdAt: new Date().toISOString(),
      sourceDatabase: databaseName,
      databaseArchive: {
        file: DATABASE_ARCHIVE_FILE,
        size: archiveMetadata.size,
        sha256: await hashFile(archivePath)
      },
      collectionCounts: afterCounts,
      privateDocuments
    };
    await writeFile(path.join(bundleRoot, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600
    });
    await verifyRecoveryBundle(bundleRoot, manifest);
    logger.info("backup.verified", {
      backupId,
      collectionCount: afterCounts.length,
      documentCount: privateDocuments.fileCount
    });
  } catch (error) {
    if (createdBundle) await rm(bundleRoot, { recursive: true, force: true });
    throw error;
  }
}

async function verify(bundleArgument: string): Promise<void> {
  const bundleRoot = await realpath(requireAbsoluteDirectory(bundleArgument, "Backup bundle"));
  const manifest = await readManifest(bundleRoot);
  await verifyRecoveryBundle(bundleRoot, manifest);
  logger.info("backup.integrity_verified", {
    backupId: manifest.backupId,
    collectionCount: manifest.collectionCounts.length,
    documentCount: manifest.privateDocuments.fileCount
  });
}

async function restore(
  bundleArgument: string,
  targetDatabaseArgument: string,
  documentsTargetArgument: string,
  confirmation: string,
  uri: string
): Promise<void> {
  const bundleRoot = await realpath(requireAbsoluteDirectory(bundleArgument, "Backup bundle"));
  const manifest = await readManifest(bundleRoot);
  await verifyRecoveryBundle(bundleRoot, manifest);

  const targetDatabase = requireDatabaseName(targetDatabaseArgument, "Restore database");
  if (!RESTORE_DATABASE_PATTERN.test(targetDatabase)) {
    throw new Error("Restore database must use the disposable food_delivery_restore_<12-32 hex characters> naming format.");
  }
  if (confirmation !== targetDatabase) throw new Error("--confirm-target must exactly match the new restore database name.");
  if (targetDatabase.toLowerCase() === manifest.sourceDatabase.toLowerCase()) {
    throw new Error("Restore target must never be the backup's source database.");
  }

  const documentsTargetPath = requireAbsoluteDirectory(documentsTargetArgument, "Document restore target");
  const documentsTargetParent = await realpath(path.dirname(documentsTargetPath));
  const documentsTarget = path.join(documentsTargetParent, path.basename(documentsTargetPath));
  const configuredStorageRoot = await realpath(resolvePrivateDocumentStorageRoot());
  await assertExternalPath(documentsTarget, "Document restore target");
  if (pathsOverlap(bundleRoot, documentsTarget) || pathsOverlap(configuredStorageRoot, documentsTarget)) {
    throw new Error("Document restore target must be separate from the backup and configured private storage root.");
  }

  await assertMongoToolAvailable("mongorestore");
  await assertRestoreDatabaseIsEmpty(uri, targetDatabase);
  await restorePrivateDocuments(bundleRoot, manifest.privateDocuments, documentsTarget, configuredStorageRoot);
  try {
    await withTemporaryMongoConfig(uri, async (configPath) => {
      await runTool("mongorestore", [
        "--config", configPath,
        "--archive", path.join(bundleRoot, DATABASE_ARCHIVE_FILE),
        "--gzip",
        "--nsInclude", `${manifest.sourceDatabase}.*`,
        "--nsFrom", `${manifest.sourceDatabase}.*`,
        "--nsTo", `${targetDatabase}.*`
      ]);
    });
    await verifyRestoredDatabase(uri, targetDatabase, manifest.collectionCounts);
  } catch (error) {
    await rm(documentsTarget, { recursive: true, force: true });
    throw new Error(`${error instanceof Error ? error.message : "MongoDB restore failed"} The explicitly confirmed target database may be incomplete; do not use it until verified.`);
  }
  logger.info("backup.restore_verified", {
    database: targetDatabase,
    collectionCount: manifest.collectionCounts.length,
    documentCount: manifest.privateDocuments.fileCount
  });
}

function parseArguments(args: string[]): { positional: string[]; options: Map<string, string | true> } {
  const options = new Map<string, string | true>();
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith("--")) {
      positional.push(argument);
      continue;
    }
    const key = argument.slice(2);
    if (!["confirm-target", "confirm-encrypted-destination"].includes(key) || options.has(key)) {
      throw new Error("Unknown or duplicate command option.");
    }
    if (key === "confirm-encrypted-destination") {
      options.set(key, true);
    } else {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("--confirm-target requires a database name.");
      options.set(key, value);
      index += 1;
    }
  }
  return { positional, options };
}

async function main(args: string[]): Promise<void> {
  const [command, ...rest] = args;
  if (command === "backup") {
    const { positional, options } = parseArguments(rest);
    if (positional.length !== 1 || options.has("confirm-target") || options.size > 1) {
      throw new Error("Usage: backup <absolute-backup-parent> [--confirm-encrypted-destination]");
    }
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI must be configured through the environment.");
    const databaseName = requireDatabaseName(process.env.BACKUP_DATABASE, "BACKUP_DATABASE");
    await backup(positional[0], uri, databaseName, options.get("confirm-encrypted-destination") === true);
    return;
  }
  if (command === "verify") {
    const { positional, options } = parseArguments(rest);
    if (positional.length !== 1 || options.size > 0) throw new Error("Usage: verify <absolute-backup-bundle>");
    await verify(positional[0]);
    return;
  }
  if (command === "restore") {
    const { positional, options } = parseArguments(rest);
    if (
      positional.length !== 3 ||
      typeof options.get("confirm-target") !== "string" ||
      options.size !== 1
    ) {
      throw new Error("Usage: restore <absolute-backup-bundle> <new-restore-database> <absolute-document-target> --confirm-target <same-database-name>");
    }
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI must be configured through the environment.");
    await restore(positional[0], positional[1], positional[2], options.get("confirm-target") as string, uri);
    return;
  }
  throw new Error("Command must be backup, verify, or restore.");
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    logger.error("backup.command_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : "Backup or recovery command failed."
    });
    sendOperationalAlert({ category: "backup", event: "backup_or_recovery_failed", severity: "critical" });
    process.exitCode = 1;
  });
}
