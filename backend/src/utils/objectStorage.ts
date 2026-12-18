import { createHash, createHmac } from "node:crypto";
import { access, chmod, lstat, mkdir, readdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { logger } from "./logger";

export type ObjectStorageNamespace =
  | "restaurant-documents"
  | "rider-documents"
  | "platform-assets"
  | "menu-images"
  | "community-media"
  | "chat-attachments"
  | "marketing-slots";

export type ObjectStorageProviderName = "local" | "s3";

export type ObjectStorageErrorCode =
  | "STORAGE_CONFIGURATION_ERROR"
  | "STORAGE_UNAVAILABLE"
  | "OBJECT_NOT_FOUND"
  | "INVALID_KEY";

export class ObjectStorageError extends Error {
  constructor(
    public readonly code: ObjectStorageErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ObjectStorageError";
  }
}

export interface PutObjectOptions {
  contentType?: string;
  overwrite?: boolean;
}

export interface ObjectStorageProvider {
  readonly providerName: ObjectStorageProviderName;
  put(namespace: ObjectStorageNamespace, key: string, data: Buffer, options?: PutObjectOptions): Promise<void>;
  get(namespace: ObjectStorageNamespace, key: string): Promise<Buffer>;
  delete(namespace: ObjectStorageNamespace, key: string): Promise<boolean>;
  exists(namespace: ObjectStorageNamespace, key: string): Promise<boolean>;
  list(namespace: ObjectStorageNamespace): Promise<string[]>;
  checkHealth(): Promise<void>;
}

export interface S3StorageConfig {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  keyPrefix: string;
  forcePathStyle: boolean;
}

export interface ResolvedStorageConfig {
  provider: ObjectStorageProviderName;
  signature: string;
  localRoot?: string;
  s3?: S3StorageConfig;
}

const SAFE_KEY_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

export function assertSafeObjectKey(key: string): string {
  if (
    typeof key !== "string" ||
    key.includes("..") ||
    key.includes("/") ||
    key.includes("\\") ||
    key.includes("\0") ||
    !SAFE_KEY_REGEX.test(key)
  ) {
    throw new ObjectStorageError("INVALID_KEY", "Invalid storage object key.");
  }
  return key;
}

export function hasS3EnvironmentVariables(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.S3_BUCKET?.trim() ||
    env.S3_BUCKET_NAME?.trim() ||
    env.AWS_S3_BUCKET_NAME?.trim() ||
    env.AWS_BUCKET?.trim() ||
    env.BUCKET?.trim() ||
    env.S3_ENDPOINT?.trim() ||
    env.AWS_ENDPOINT_URL_S3?.trim() ||
    env.AWS_ENDPOINT_URL?.trim() ||
    env.BUCKET_ENDPOINT?.trim()
  );
}

function resolveForcePathStyle(env: NodeJS.ProcessEnv, endpointUrl: URL): boolean {
  const explicit = env.S3_FORCE_PATH_STYLE?.trim().toLowerCase();
  if (explicit === "true") return true;
  if (explicit === "false") return false;

  const urlStyle = env.AWS_S3_URL_STYLE?.trim().toLowerCase();
  if (urlStyle === "path") return true;
  if (urlStyle === "virtual") return false;

  const host = endpointUrl.hostname.toLowerCase();
  const isIpOrLocal =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const hasBasePath = endpointUrl.pathname.replace(/\/+$/, "").length > 0;
  return isIpOrLocal || hasBasePath;
}

export function resolveS3Config(env: NodeJS.ProcessEnv = process.env): S3StorageConfig {
  const bucket = (
    env.S3_BUCKET?.trim() ||
    env.S3_BUCKET_NAME?.trim() ||
    env.AWS_S3_BUCKET_NAME?.trim() ||
    env.AWS_BUCKET?.trim() ||
    env.BUCKET?.trim() ||
    ""
  );
  const endpointRaw = (
    env.S3_ENDPOINT?.trim() ||
    env.AWS_ENDPOINT_URL_S3?.trim() ||
    env.AWS_ENDPOINT_URL?.trim() ||
    env.BUCKET_ENDPOINT?.trim() ||
    env.ENDPOINT?.trim() ||
    ""
  );
  const region = (
    env.S3_REGION?.trim() ||
    env.AWS_REGION?.trim() ||
    env.AWS_DEFAULT_REGION?.trim() ||
    env.REGION?.trim() ||
    "auto"
  );
  const accessKeyId = (
    env.S3_ACCESS_KEY_ID?.trim() ||
    env.AWS_ACCESS_KEY_ID?.trim() ||
    env.ACCESS_KEY_ID?.trim() ||
    ""
  );
  const secretAccessKey = (
    env.S3_SECRET_ACCESS_KEY?.trim() ||
    env.AWS_SECRET_ACCESS_KEY?.trim() ||
    env.SECRET_ACCESS_KEY?.trim() ||
    ""
  );
  const keyPrefix = (env.S3_KEY_PREFIX?.trim() ?? "").replace(/^\/+|\/+$/g, "");

  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Object storage bucket name is missing or invalid."
    );
  }
  if (!endpointRaw) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Object storage S3 endpoint URL is missing."
    );
  }

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpointRaw);
  } catch {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Object storage S3 endpoint URL is invalid."
    );
  }

  if (env.NODE_ENV === "production" && endpointUrl.protocol !== "https:") {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Object storage S3 endpoint must use HTTPS in production."
    );
  }
  if (endpointUrl.protocol !== "https:" && endpointUrl.protocol !== "http:") {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Object storage S3 endpoint must use HTTP or HTTPS."
    );
  }
  if (!accessKeyId || !secretAccessKey) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Object storage access credentials are missing."
    );
  }

  const normalizedEndpoint = endpointUrl.origin + endpointUrl.pathname.replace(/\/+$/, "");
  return {
    bucket,
    endpoint: normalizedEndpoint,
    region,
    accessKeyId,
    secretAccessKey,
    keyPrefix,
    forcePathStyle: resolveForcePathStyle(env, endpointUrl)
  };
}

export function resolveLocalStorageRoot(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd(),
  explicitRoot?: string
): string {
  const configuredRoot = explicitRoot?.trim() || env.PRIVATE_DOCUMENT_STORAGE_ROOT?.trim();
  if (env.NODE_ENV === "production" && !configuredRoot) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Persistent storage configuration is missing: configure S3 object storage or an absolute PRIVATE_DOCUMENT_STORAGE_ROOT in production."
    );
  }
  if (configuredRoot && !path.isAbsolute(configuredRoot)) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Local storage root must be an absolute path."
    );
  }

  const root = path.resolve(configuredRoot ?? path.join(workingDirectory, "private"));
  const frontendRoots = [
    path.resolve(workingDirectory, "frontend"),
    path.resolve(workingDirectory, "..", "frontend")
  ];
  if (frontendRoots.some((frontendRoot) => isInside(frontendRoot, root))) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Media and document storage cannot be placed inside frontend assets."
    );
  }
  return root;
}

export function resolveStorageConfig(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd(),
  options?: { preferredProvider?: string; localRootOverride?: string }
): ResolvedStorageConfig {
  const rawProvider = (
    options?.preferredProvider?.trim() ||
    env.STORAGE_PROVIDER?.trim() ||
    env.OBJECT_STORAGE_PROVIDER?.trim() ||
    ""
  ).toLowerCase();

  let provider: ObjectStorageProviderName;
  if (!rawProvider || rawProvider === "auto") {
    provider = hasS3EnvironmentVariables(env) ? "s3" : "local";
  } else if (rawProvider === "s3" || rawProvider === "railway" || rawProvider === "bucket" || rawProvider === "r2") {
    provider = "s3";
  } else if (rawProvider === "local" || rawProvider === "fs" || rawProvider === "disk") {
    provider = "local";
  } else {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Unsupported STORAGE_PROVIDER setting."
    );
  }

  if (provider === "s3") {
    const s3 = resolveS3Config(env);
    return {
      provider: "s3",
      s3,
      signature: `s3|${s3.endpoint}|${s3.bucket}|${s3.region}|${s3.keyPrefix}|${s3.forcePathStyle}|${sha256Hex(s3.accessKeyId).slice(0, 8)}|${sha256Hex(s3.secretAccessKey).slice(0, 8)}`
    };
  }

  const localRoot = resolveLocalStorageRoot(env, workingDirectory, options?.localRootOverride);
  const runningOnRailwayProd =
    env.NODE_ENV === "production" &&
    Boolean(
      env.RAILWAY_ENVIRONMENT?.trim() ||
      env.RAILWAY_ENVIRONMENT_NAME?.trim() ||
      env.RAILWAY_SERVICE_ID?.trim() ||
      env.RAILWAY_PROJECT_ID?.trim()
    );
  const explicitLocalRequested = rawProvider === "local" || rawProvider === "fs" || rawProvider === "disk";
  const volumeMount = env.RAILWAY_VOLUME_MOUNT_PATH?.trim();
  const hasDurableVolume = Boolean(
    volumeMount && path.isAbsolute(volumeMount) && isInside(path.resolve(volumeMount), localRoot)
  );
  if (runningOnRailwayProd && !explicitLocalRequested && !hasDurableVolume) {
    throw new ObjectStorageError(
      "STORAGE_CONFIGURATION_ERROR",
      "Production media storage on Railway requires S3/Railway Bucket environment variables or a persistent RAILWAY_VOLUME_MOUNT_PATH."
    );
  }
  return {
    provider: "local",
    localRoot,
    signature: `local|${localRoot}`
  };
}

export function createLocalObjectStorageProvider(root: string): ObjectStorageProvider {
  if (!path.isAbsolute(root)) {
    throw new ObjectStorageError("STORAGE_CONFIGURATION_ERROR", "Local storage root must be absolute.");
  }

  const targetPath = (namespace: ObjectStorageNamespace, key: string) =>
    path.join(root, namespace, assertSafeObjectKey(key));

  async function ensureNamespace(namespace: ObjectStorageNamespace): Promise<string> {
    const directory = path.join(root, namespace);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700).catch(() => undefined);
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Local object storage directory is invalid.");
    }
    return directory;
  }

  return {
    providerName: "local",
    async put(namespace, key, data, options) {
      const target = targetPath(namespace, key);
      try {
        await ensureNamespace(namespace);
        const flag = options?.overwrite ? "w" : "wx";
        await writeFile(target, data, { flag, mode: 0o600 });
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to store file in local storage.");
      }
    },
    async get(namespace, key) {
      const target = targetPath(namespace, key);
      try {
        const metadata = await lstat(target);
        if (!metadata.isFile() || metadata.isSymbolicLink()) {
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Stored object is invalid.");
        }
        return await readFile(target);
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        if (isMissingFile(err)) {
          throw new ObjectStorageError("OBJECT_NOT_FOUND", "The requested object is unavailable.");
        }
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to read file from local storage.");
      }
    },
    async delete(namespace, key) {
      const target = targetPath(namespace, key);
      try {
        const parent = await lstat(path.dirname(target));
        if (!parent.isDirectory() || parent.isSymbolicLink()) {
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Local storage parent directory is invalid.");
        }
        await unlink(target);
        return true;
      } catch (err) {
        if (isMissingFile(err)) return false;
        if (err instanceof ObjectStorageError) throw err;
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to delete file from local storage.");
      }
    },
    async exists(namespace, key) {
      const target = targetPath(namespace, key);
      try {
        const parent = await lstat(path.dirname(target));
        if (!parent.isDirectory() || parent.isSymbolicLink()) {
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Local storage parent directory is invalid.");
        }
        const metadata = await lstat(target);
        return metadata.isFile() && !metadata.isSymbolicLink();
      } catch (err) {
        if (isMissingFile(err)) return false;
        if (err instanceof ObjectStorageError) throw err;
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to inspect file in local storage.");
      }
    },
    async list(namespace) {
      const directory = path.join(root, namespace);
      try {
        const entries = await readdir(directory);
        return entries.filter((entry) => SAFE_KEY_REGEX.test(entry)).sort();
      } catch (err) {
        if (isMissingFile(err)) return [];
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to list files in local storage.");
      }
    },
    async checkHealth() {
      try {
        await mkdir(root, { recursive: true, mode: 0o700 });
        await chmod(root, 0o700).catch(() => undefined);
        const metadata = await lstat(root);
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Local storage root is invalid.");
        }
        await access(root, constants.R_OK | constants.W_OK);
        const actualRoot = await realpath(root);
        const frontendRoots = [
          path.resolve(process.cwd(), "frontend"),
          path.resolve(process.cwd(), "..", "frontend")
        ];
        for (const frontendRoot of frontendRoots) {
          try {
            if (isInside(await realpath(frontendRoot), actualRoot)) {
              throw new ObjectStorageError("STORAGE_CONFIGURATION_ERROR", "Media storage cannot be inside frontend assets.");
            }
          } catch (err) {
            if (err instanceof ObjectStorageError) throw err;
            if (!isMissingFile(err)) throw err;
          }
        }
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Local object storage is unavailable.");
      }
    }
  };
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3Path(objectKey: string): string {
  if (!objectKey) return "/";
  return `/${objectKey.split("/").filter(Boolean).map(encodeRfc3986).join("/")}`;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'");
}

function parseListObjectsXml(xml: string): { keys: string[]; isTruncated: boolean; nextToken?: string } {
  const keys: string[] = [];
  const keyMatches = xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g);
  for (const match of keyMatches) {
    keys.push(decodeXmlEntities(match[1]));
  }
  const truncatedMatch = /<IsTruncated>(true|false)<\/IsTruncated>/i.exec(xml);
  const isTruncated = truncatedMatch ? truncatedMatch[1].toLowerCase() === "true" : false;
  const nextTokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
  const nextToken = nextTokenMatch ? decodeXmlEntities(nextTokenMatch[1]) : undefined;
  return { keys, isTruncated, nextToken };
}

export function createS3ObjectStorageProvider(config: S3StorageConfig): ObjectStorageProvider {
  const baseEndpoint = new URL(config.endpoint);
  const basePath = baseEndpoint.pathname.replace(/\/+$/, "");

  function objectKeyFor(namespace: ObjectStorageNamespace, key?: string): string {
    const parts: string[] = [];
    if (config.keyPrefix) parts.push(config.keyPrefix);
    parts.push(namespace);
    if (key !== undefined) parts.push(assertSafeObjectKey(key));
    return parts.join("/");
  }

  function buildRequestUrl(objectKey: string, query?: Record<string, string>): URL {
    const url = new URL(baseEndpoint.toString());
    if (config.forcePathStyle) {
      url.hostname = baseEndpoint.hostname;
      url.pathname = `${basePath}/${encodeRfc3986(config.bucket)}${objectKey ? encodeS3Path(objectKey) : ""}` || "/";
    } else {
      url.hostname = `${config.bucket}.${baseEndpoint.hostname}`;
      url.pathname = `${basePath}${objectKey ? encodeS3Path(objectKey) : "/"}` || "/";
    }
    if (query) {
      const entries = Object.entries(query).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      url.search = entries
        .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
        .join("&");
    }
    return url;
  }

  async function signedS3Request(
    method: "GET" | "PUT" | "HEAD" | "DELETE",
    objectKey: string,
    options?: { body?: Buffer; contentType?: string; query?: Record<string, string> }
  ): Promise<Response> {
    const url = buildRequestUrl(objectKey, options?.query);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = options?.body ? sha256Hex(options.body) : EMPTY_SHA256;

    const canonicalQuery = options?.query
      ? Object.entries(options.query)
          .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => `${k}=${v}`)
          .join("&")
      : "";

    const headerMap: Record<string, string> = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate
    };
    if (options?.contentType) {
      headerMap["content-type"] = options.contentType;
    }

    const signedHeaderKeys = Object.keys(headerMap).sort();
    const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headerMap[k].trim()}\n`).join("");
    const signedHeaders = signedHeaderKeys.join(";");
    const canonicalUri = url.pathname || "/";
    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash
    ].join("\n");

    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest)
    ].join("\n");

    const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, config.region);
    const kService = hmacSha256(kRegion, "s3");
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const fetchHeaders: Record<string, string> = {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization
    };
    if (options?.contentType) {
      fetchHeaders["Content-Type"] = options.contentType;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      return await fetch(url.toString(), {
        method,
        headers: fetchHeaders,
        body: options?.body ? new Uint8Array(options.body) : undefined,
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    providerName: "s3",
    async put(namespace, key, data, options) {
      const objectKey = objectKeyFor(namespace, key);
      try {
        const res = await signedS3Request("PUT", objectKey, {
          body: data,
          contentType: options?.contentType ?? "application/octet-stream"
        });
        if (!res.ok) {
          logger.error("storage.s3_put_failed", { namespace, status: res.status });
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to store object in cloud storage.");
        }
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        logger.error("storage.s3_put_error", {
          namespace,
          errorName: err instanceof Error ? err.name : "UnknownError"
        });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage is unavailable.");
      }
    },
    async get(namespace, key) {
      const objectKey = objectKeyFor(namespace, key);
      try {
        const res = await signedS3Request("GET", objectKey);
        if (res.status === 404) {
          throw new ObjectStorageError("OBJECT_NOT_FOUND", "The requested object is unavailable.");
        }
        if (!res.ok) {
          logger.error("storage.s3_get_failed", { namespace, status: res.status });
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to read object from cloud storage.");
        }
        return Buffer.from(await res.arrayBuffer());
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        logger.error("storage.s3_get_error", {
          namespace,
          errorName: err instanceof Error ? err.name : "UnknownError"
        });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage is unavailable.");
      }
    },
    async delete(namespace, key) {
      const objectKey = objectKeyFor(namespace, key);
      try {
        const res = await signedS3Request("DELETE", objectKey);
        if (res.status === 404) return false;
        if (!res.ok && res.status !== 204) {
          logger.error("storage.s3_delete_failed", { namespace, status: res.status });
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to remove object from cloud storage.");
        }
        return true;
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        logger.error("storage.s3_delete_error", {
          namespace,
          errorName: err instanceof Error ? err.name : "UnknownError"
        });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage is unavailable.");
      }
    },
    async exists(namespace, key) {
      const objectKey = objectKeyFor(namespace, key);
      try {
        const res = await signedS3Request("HEAD", objectKey);
        if (res.status === 404) return false;
        if (res.ok) return true;
        logger.error("storage.s3_exists_failed", { namespace, status: res.status });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to check object in cloud storage.");
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        logger.error("storage.s3_exists_error", {
          namespace,
          errorName: err instanceof Error ? err.name : "UnknownError"
        });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage is unavailable.");
      }
    },
    async list(namespace) {
      const prefix = `${objectKeyFor(namespace)}/`;
      const results: string[] = [];
      let continuationToken: string | undefined;
      try {
        do {
          const query: Record<string, string> = {
            "list-type": "2",
            "max-keys": "1000",
            prefix
          };
          if (continuationToken) query["continuation-token"] = continuationToken;
          const res = await signedS3Request("GET", "", { query });
          if (!res.ok) {
            logger.error("storage.s3_list_failed", { namespace, status: res.status });
            throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Unable to list objects in cloud storage.");
          }
          const parsed = parseListObjectsXml(await res.text());
          for (const rawKey of parsed.keys) {
            if (!rawKey.startsWith(prefix)) continue;
            const fileName = rawKey.slice(prefix.length);
            if (SAFE_KEY_REGEX.test(fileName)) {
              results.push(fileName);
            }
          }
          continuationToken = parsed.isTruncated ? parsed.nextToken : undefined;
        } while (continuationToken);
        return results.sort();
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        logger.error("storage.s3_list_error", {
          namespace,
          errorName: err instanceof Error ? err.name : "UnknownError"
        });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage is unavailable.");
      }
    },
    async checkHealth() {
      try {
        const res = await signedS3Request("GET", "", {
          query: {
            "list-type": "2",
            "max-keys": "1"
          }
        });
        if (!res.ok) {
          logger.error("storage.s3_health_failed", { status: res.status });
          throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage bucket is unavailable.");
        }
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        logger.error("storage.s3_health_error", {
          errorName: err instanceof Error ? err.name : "UnknownError"
        });
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Cloud object storage bucket is unavailable.");
      }
    }
  };
}

const providerCache = new Map<string, ObjectStorageProvider>();

export function getObjectStorageProvider(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd(),
  options?: { preferredProvider?: string; localRootOverride?: string }
): ObjectStorageProvider {
  const resolved = resolveStorageConfig(env, workingDirectory, options);
  const existing = providerCache.get(resolved.signature);
  if (existing) return existing;

  const created = resolved.provider === "s3"
    ? createS3ObjectStorageProvider(resolved.s3!)
    : createLocalObjectStorageProvider(resolved.localRoot!);
  providerCache.set(resolved.signature, created);
  return created;
}

export function clearObjectStorageCache(): void {
  providerCache.clear();
}
