import path from "node:path";

process.env.NODE_ENV = "development";
process.env.BITEWAY_DEV_EMAIL_MAILBOX = "true";
process.env.HTTPS_ENABLED = "true";
process.env.COOKIE_SECURE = "true";

if (!process.env.HTTPS_KEY_PATH) {
  process.env.HTTPS_KEY_PATH = path.resolve(process.cwd(), "..", "certs", "biteway-lan-key.pem");
}
if (!process.env.HTTPS_CERT_PATH) {
  process.env.HTTPS_CERT_PATH = path.resolve(process.cwd(), "..", "certs", "biteway-lan.pem");
}
if (!process.env.HTTPS_CA_PATH) {
  process.env.HTTPS_CA_PATH = path.resolve(process.cwd(), "..", "certs", "biteway-rootCA.crt");
}

void import("../server").catch((error: unknown) => {
  console.error("HTTPS development server failed to load:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
