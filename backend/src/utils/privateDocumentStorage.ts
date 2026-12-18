import path from "node:path";
import { logger } from "./logger";
import {
  createLocalObjectStorageProvider,
  getObjectStorageProvider,
  ObjectStorageError,
  resolveLocalStorageRoot,
  resolveStorageConfig,
  type ObjectStorageProvider,
  type ObjectStorageProviderName
} from "./objectStorage";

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

function mapObjectStorageError(error: unknown, fallbackMessage = "Private document storage is unavailable."): PrivateDocumentStorageError {
  if (error instanceof PrivateDocumentStorageError) return error;
  if (error instanceof ObjectStorageError) {
    if (error.code === "STORAGE_CONFIGURATION_ERROR") {
      return new PrivateDocumentStorageError("STORAGE_CONFIGURATION_ERROR", error.message);
    }
    if (error.code === "OBJECT_NOT_FOUND" || error.code === "INVALID_KEY") {
      return new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
    }
    return new PrivateDocumentStorageError("STORAGE_UNAVAILABLE", fallbackMessage);
  }
  return new PrivateDocumentStorageError("STORAGE_UNAVAILABLE", fallbackMessage);
}

export function resolvePrivateDocumentStorageRoot(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd()
): string {
  try {
    return resolveLocalStorageRoot(env, workingDirectory);
  } catch (error) {
    throw mapObjectStorageError(error, "Private document storage is unavailable.");
  }
}

export function safePrivateDocumentKey(namespace: PrivateDocumentNamespace, key: string): string {
  const validKey = namespace === "platform-assets"
    ? /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|pdf|mp4|webm)$/i.test(key)
    : /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|pdf)$/i.test(key);
  if (!validKey) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  return key;
}

function wrapObjectStorageProvider(provider: ObjectStorageProvider): PrivateDocumentStorage {
  return {
    async put(namespace, key, data) {
      const valid = safePrivateDocumentKey(namespace, key);
      try {
        await provider.put(namespace, valid, data, { overwrite: false });
      } catch (error) {
        throw mapObjectStorageError(error);
      }
    },
    async get(namespace, key) {
      const valid = safePrivateDocumentKey(namespace, key);
      try {
        return await provider.get(namespace, valid);
      } catch (error) {
        throw mapObjectStorageError(error);
      }
    },
    async delete(namespace, key) {
      const valid = safePrivateDocumentKey(namespace, key);
      try {
        return await provider.delete(namespace, valid);
      } catch (error) {
        throw mapObjectStorageError(error);
      }
    },
    async exists(namespace, key) {
      const valid = safePrivateDocumentKey(namespace, key);
      try {
        return await provider.exists(namespace, valid);
      } catch (error) {
        throw mapObjectStorageError(error);
      }
    }
  };
}

export function createLocalPrivateDocumentStorage(root: string): PrivateDocumentStorage {
  if (!path.isAbsolute(root)) {
    throw new PrivateDocumentStorageError("STORAGE_CONFIGURATION_ERROR", "Private document storage root must be absolute.");
  }
  return wrapObjectStorageProvider(createLocalObjectStorageProvider(root));
}

export function getPrivateDocumentStorage(): PrivateDocumentStorage {
  try {
    return wrapObjectStorageProvider(getObjectStorageProvider());
  } catch (error) {
    throw mapObjectStorageError(error);
  }
}

export async function initializePrivateDocumentStorage(): Promise<void> {
  try {
    const config = resolveStorageConfig();
    const provider = getObjectStorageProvider();
    await provider.checkHealth();
    logger.info("storage.initialized", {
      provider: config.provider,
      durable: config.provider === "s3" || Boolean(process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim())
    });
  } catch (error) {
    throw mapObjectStorageError(error);
  }
}

export async function checkPrivateDocumentStorageAvailability(): Promise<ObjectStorageProviderName> {
  try {
    const provider = getObjectStorageProvider();
    await provider.checkHealth();
    return provider.providerName;
  } catch (error) {
    throw mapObjectStorageError(error);
  }
}
