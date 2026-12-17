import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, copyFile, lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export interface PrivateDocumentFileEntry {
  path: string;
  size: number;
  sha256: string;
}

export interface PrivateDocumentManifest {
  directory: "documents";
  fileCount: number;
  totalBytes: number;
  directories: string[];
  files: PrivateDocumentFileEntry[];
}

interface DocumentTree {
  directories: string[];
  files: string[];
}

function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function safeRelativePath(value: string): string[] {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.includes("\\") ||
    value.includes("\0") ||
    path.posix.isAbsolute(value) ||
    /^[A-Za-z]:/.test(value)
  ) {
    throw new Error("Backup manifest contains an unsafe relative path.");
  }
  const segments = value.split("/");
  if (segments.some((segment) =>
    segment === "" ||
    segment === "." ||
    segment === ".." ||
    /[<>:"|?*\x00-\x1f]/.test(segment) ||
    /[ .]$/.test(segment) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)
  )) {
    throw new Error("Backup manifest contains an unsafe relative path.");
  }
  return segments;
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

async function walkTree(root: string): Promise<DocumentTree> {
  const rootMetadata = await lstat(root);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error("Private document backup root must be a real directory.");
  }

  const directories: string[] = [];
  const files: string[] = [];

  async function visit(directory: string, relativeDirectory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const absolutePath = path.join(directory, entry.name);
      const metadata = await lstat(absolutePath);
      if (metadata.isSymbolicLink()) throw new Error("Private document backups do not support symbolic links.");
      if (metadata.isDirectory()) {
        directories.push(relativePath);
        await visit(absolutePath, relativePath);
      } else if (metadata.isFile()) {
        files.push(relativePath);
      } else {
        throw new Error("Private document backup contains an unsupported filesystem entry.");
      }
    }
  }

  await visit(root, "");
  directories.sort();
  files.sort();
  return { directories, files };
}

function validateManifest(manifest: PrivateDocumentManifest): void {
  if (
    !manifest ||
    manifest.directory !== "documents" ||
    !Number.isSafeInteger(manifest.fileCount) ||
    manifest.fileCount < 0 ||
    !Number.isSafeInteger(manifest.totalBytes) ||
    manifest.totalBytes < 0 ||
    !Array.isArray(manifest.directories) ||
    !Array.isArray(manifest.files) ||
    manifest.fileCount !== manifest.files.length
  ) {
    throw new Error("Private document backup manifest is invalid.");
  }

  const directoryPaths = new Set<string>();
  for (const directory of manifest.directories) {
    safeRelativePath(directory);
    if (directoryPaths.has(directory) || directoryPaths.has(directory.toLowerCase())) {
      throw new Error("Private document backup manifest contains duplicate paths.");
    }
    directoryPaths.add(directory);
    directoryPaths.add(directory.toLowerCase());
  }

  const filePaths = new Set<string>();
  let totalBytes = 0;
  for (const file of manifest.files) {
    if (!file || typeof file !== "object") throw new Error("Private document backup manifest contains invalid file metadata.");
    safeRelativePath(file.path);
    if (
      filePaths.has(file.path) ||
      filePaths.has(file.path.toLowerCase()) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0 ||
      !/^[a-f0-9]{64}$/.test(file.sha256)
    ) {
      throw new Error("Private document backup manifest contains invalid file metadata.");
    }
    filePaths.add(file.path);
    filePaths.add(file.path.toLowerCase());
    totalBytes += file.size;
    if (!Number.isSafeInteger(totalBytes)) throw new Error("Private document backup manifest size is invalid.");
  }
  if (totalBytes !== manifest.totalBytes) throw new Error("Private document backup manifest size does not match its files.");

  for (const filePath of filePaths) {
    if (directoryPaths.has(filePath) || directoryPaths.has(filePath.toLowerCase())) {
      throw new Error("Private document backup manifest path is both a file and directory.");
    }
  }
  for (const entryPath of [...manifest.directories, ...manifest.files.map((file) => file.path)]) {
    const segments = entryPath.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      if (!directoryPaths.has(segments.slice(0, index).join("/"))) {
        throw new Error("Private document backup manifest is missing a parent directory.");
      }
    }
  }
}

function resolveManifestPath(root: string, relativePath: string): string {
  const resolvedRoot = path.resolve(root);
  const resolvedPath = path.resolve(resolvedRoot, ...safeRelativePath(relativePath));
  if (!isWithin(resolvedRoot, resolvedPath) || resolvedRoot === resolvedPath) {
    throw new Error("Backup manifest path escapes its document directory.");
  }
  return resolvedPath;
}

export async function createPrivateDocumentBackup(
  sourceRoot: string,
  backupRoot: string
): Promise<PrivateDocumentManifest> {
  if (!path.isAbsolute(sourceRoot) || !path.isAbsolute(backupRoot)) {
    throw new Error("Private document backup source and destination must be separate absolute paths.");
  }
  const source = await realpath(sourceRoot);
  const targetRoot = await realpath(backupRoot);
  const targetMetadata = await lstat(targetRoot);
  if (
    !targetMetadata.isDirectory() ||
    targetMetadata.isSymbolicLink() ||
    isWithin(source, targetRoot) ||
    isWithin(targetRoot, source)
  ) {
    throw new Error("Private document backup source and destination must be separate real directories.");
  }

  const sourceTree = await walkTree(source);
  const documentsRoot = path.join(targetRoot, "documents");
  await mkdir(documentsRoot, { recursive: false, mode: 0o700 });
  await chmod(documentsRoot, 0o700);
  const files: PrivateDocumentFileEntry[] = [];
  let totalBytes = 0;

  for (const relativeDirectory of sourceTree.directories) {
    const targetDirectory = resolveManifestPath(documentsRoot, relativeDirectory);
    await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
    await chmod(targetDirectory, 0o700);
  }

  for (const relativeFile of sourceTree.files) {
    const sourceFile = resolveManifestPath(source, relativeFile);
    const targetFile = resolveManifestPath(documentsRoot, relativeFile);
    await mkdir(path.dirname(targetFile), { recursive: true, mode: 0o700 });
    await copyFile(sourceFile, targetFile);
    await chmod(targetFile, 0o600);
    const metadata = await lstat(targetFile);
    const size = metadata.size;
    totalBytes += size;
    if (!Number.isSafeInteger(totalBytes)) throw new Error("Private document backup size exceeds supported limits.");
    files.push({ path: relativeFile, size, sha256: await hashFile(targetFile) });
  }

  const manifest: PrivateDocumentManifest = {
    directory: "documents",
    fileCount: files.length,
    totalBytes,
    directories: sourceTree.directories,
    files
  };
  validateManifest(manifest);
  return manifest;
}

async function verifyTree(root: string, manifest: PrivateDocumentManifest): Promise<void> {
  validateManifest(manifest);
  const tree = await walkTree(root);
  const expectedFiles = new Set(manifest.files.map((file) => file.path));
  const expectedDirectories = new Set(manifest.directories);
  if (
    tree.files.length !== expectedFiles.size ||
    tree.directories.length !== expectedDirectories.size ||
    tree.files.some((file) => !expectedFiles.has(file)) ||
    tree.directories.some((directory) => !expectedDirectories.has(directory))
  ) {
    throw new Error("Private document backup contents do not match the manifest.");
  }

  for (const file of manifest.files) {
    const filePath = resolveManifestPath(root, file.path);
    const metadata = await lstat(filePath);
    if (!metadata.isFile() || metadata.size !== file.size || await hashFile(filePath) !== file.sha256) {
      throw new Error("Private document backup checksum or size verification failed.");
    }
  }
}

export async function verifyPrivateDocumentBackup(
  backupRoot: string,
  manifest: PrivateDocumentManifest
): Promise<void> {
  const root = await realpath(backupRoot);
  const rootMetadata = await lstat(root);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error("Private document backup bundle must be a real directory.");
  }
  await verifyTree(path.join(root, "documents"), manifest);
}

export async function restorePrivateDocuments(
  backupRoot: string,
  manifest: PrivateDocumentManifest,
  targetRoot: string,
  protectedRoot?: string
): Promise<void> {
  if (!path.isAbsolute(backupRoot) || !path.isAbsolute(targetRoot)) {
    throw new Error("Document backup and restore paths must be absolute.");
  }
  const backup = await realpath(backupRoot);
  const targetParent = await realpath(path.dirname(path.resolve(targetRoot)));
  const target = path.join(targetParent, path.basename(path.resolve(targetRoot)));
  if (isWithin(backup, target) || isWithin(target, backup)) {
    throw new Error("Document restore target must be separate from the backup.");
  }
  if (protectedRoot) {
    const protectedPath = await realpath(protectedRoot);
    if (isWithin(protectedPath, target) || isWithin(target, protectedPath)) {
      throw new Error("Document restore target cannot overlap the configured private storage root.");
    }
  }
  await verifyPrivateDocumentBackup(backup, manifest);

  let created = false;
  try {
    await mkdir(target, { recursive: false, mode: 0o700 });
    created = true;
    await chmod(target, 0o700);
    for (const directory of manifest.directories) {
      const targetDirectory = resolveManifestPath(target, directory);
      await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
      await chmod(targetDirectory, 0o700);
    }
    for (const file of manifest.files) {
      const sourceFile = resolveManifestPath(path.join(backup, "documents"), file.path);
      const targetFile = resolveManifestPath(target, file.path);
      await mkdir(path.dirname(targetFile), { recursive: true, mode: 0o700 });
      await copyFile(sourceFile, targetFile, constants.COPYFILE_EXCL);
      await chmod(targetFile, 0o600);
    }
    await verifyTree(target, manifest);
  } catch (error) {
    if (created) await rm(target, { recursive: true, force: true });
    throw error;
  }
}
