import { access, chmod, lstat, mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export type PrivateDocumentNamespace = "restaurant-documents" | "rider-documents" | "platform-assets";
export type PrivateDocumentStorageErrorCode = "STORAGE_CONFIGURATION_ERROR" | "STORAGE_UNAVAILABLE" | "DOCUMENT_UNAVAILABLE";

export class PrivateDocumentStorageError extends Error {
  constructor(
    public readonly code: PrivateDocumentStorageErrorCode,
    message: string
  ) {
    super(message);
    this.name = "PrivateDocumentStorageError";
  }
}

export interface PrivateDocumentStorage {
  put(namespace: PrivateDocumentNamespace, key: string, data: Buffer): Promise<void>;
  get(namespace: PrivateDocumentNamespace, key: string): Promise<Buffer>;
  delete(namespace: PrivateDocumentNamespace, key: string): Promise<boolean>;
  exists(namespace: PrivateDocumentNamespace, key: string): Promise<boolean>;
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

export function resolvePrivateDocumentStorageRoot(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd()
): string {
  const configuredRoot = env.PRIVATE_DOCUMENT_STORAGE_ROOT?.trim();
  if (env.NODE_ENV === "production" && !configuredRoot) {
    throw new PrivateDocumentStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "PRIVATE_DOCUMENT_STORAGE_ROOT must be configured as an absolute persistent storage path in production."
    );
  }
  if (configuredRoot && !path.isAbsolute(configuredRoot)) {
    throw new PrivateDocumentStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "PRIVATE_DOCUMENT_STORAGE_ROOT must be an absolute path."
    );
  }

  const root = path.resolve(configuredRoot ?? path.join(workingDirectory, "private"));
  const frontendRoots = [
    path.resolve(workingDirectory, "frontend"),
    path.resolve(workingDirectory, "..", "frontend")
  ];
  if (frontendRoots.some((frontendRoot) => isInside(frontendRoot, root))) {
    throw new PrivateDocumentStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Private document storage cannot be inside frontend assets."
    );
  }
  return root;
}

function safeKey(namespace: PrivateDocumentNamespace, key: string): string {
  const validKey = namespace === "platform-assets"
    ? /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|pdf|mp4|webm)$/i.test(key)
    : /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|pdf)$/i.test(key);
  if (!validKey) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  return key;
}

function storageFailure(): PrivateDocumentStorageError {
  return new PrivateDocumentStorageError("STORAGE_UNAVAILABLE", "Private document storage is unavailable.");
}

export function createLocalPrivateDocumentStorage(root: string): PrivateDocumentStorage {
  if (!path.isAbsolute(root)) {
    throw new PrivateDocumentStorageError("STORAGE_CONFIGURATION_ERROR", "Private document storage root must be absolute.");
  }

  const documentPath = (namespace: PrivateDocumentNamespace, key: string) =>
    path.join(root, namespace, safeKey(namespace, key));

  async function ensureNamespace(namespace: PrivateDocumentNamespace): Promise<string> {
    const directory = path.join(root, namespace);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw storageFailure();
    return directory;
  }

  return {
    async put(namespace, key, data) {
      const target = documentPath(namespace, key);
      try {
        await ensureNamespace(namespace);
        await writeFile(target, data, { flag: "wx", mode: 0o600 });
      } catch {
        throw storageFailure();
      }
    },
    async get(namespace, key) {
      const target = documentPath(namespace, key);
      try {
        const metadata = await lstat(target);
        if (!metadata.isFile() || metadata.isSymbolicLink()) throw storageFailure();
        return await readFile(target);
      } catch (error) {
        if (error instanceof PrivateDocumentStorageError) throw error;
        if (isMissingFile(error)) {
          throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
        }
        throw storageFailure();
      }
    },
    async delete(namespace, key) {
      const target = documentPath(namespace, key);
      try {
        const parent = await lstat(path.dirname(target));
        if (!parent.isDirectory() || parent.isSymbolicLink()) throw storageFailure();
        await unlink(target);
        return true;
      } catch (error) {
        if (isMissingFile(error)) return false;
        throw storageFailure();
      }
    },
    async exists(namespace, key) {
      const target = documentPath(namespace, key);
      try {
        const parent = await lstat(path.dirname(target));
        if (!parent.isDirectory() || parent.isSymbolicLink()) throw storageFailure();
        const metadata = await lstat(target);
        return metadata.isFile() && !metadata.isSymbolicLink();
      } catch (error) {
        if (isMissingFile(error)) return false;
        if (error instanceof PrivateDocumentStorageError) throw error;
        throw storageFailure();
      }
    }
  };
}

let activeRoot: string | undefined;
let activeStorage: PrivateDocumentStorage | undefined;

export function getPrivateDocumentStorage(): PrivateDocumentStorage {
  const root = resolvePrivateDocumentStorageRoot();
  if (root !== activeRoot || !activeStorage) {
    activeRoot = root;
    activeStorage = createLocalPrivateDocumentStorage(root);
  }
  return activeStorage;
}

export async function initializePrivateDocumentStorage(): Promise<void> {
  const root = resolvePrivateDocumentStorageRoot();
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
    await chmod(root, 0o700);
    const metadata = await lstat(root);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw storageFailure();
    await access(root, constants.R_OK | constants.W_OK);
    const actualRoot = await realpath(root);
    const frontendRoots = [
      path.resolve(process.cwd(), "frontend"),
      path.resolve(process.cwd(), "..", "frontend")
    ];
    for (const frontendRoot of frontendRoots) {
      try {
        if (isInside(await realpath(frontendRoot), actualRoot)) {
          throw new PrivateDocumentStorageError("STORAGE_CONFIGURATION_ERROR", "Private document storage cannot be inside frontend assets.");
        }
      } catch (error) {
        if (error instanceof PrivateDocumentStorageError) throw error;
        if (!isMissingFile(error)) throw error;
      }
    }
  } catch (error) {
    if (error instanceof PrivateDocumentStorageError) throw error;
    throw storageFailure();
  }
  activeRoot = root;
  activeStorage = createLocalPrivateDocumentStorage(root);
}

export async function checkPrivateDocumentStorageAvailability(): Promise<void> {
  const root = resolvePrivateDocumentStorageRoot();
  const metadata = await lstat(root);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw storageFailure();
  await access(root, constants.R_OK | constants.W_OK);
}
