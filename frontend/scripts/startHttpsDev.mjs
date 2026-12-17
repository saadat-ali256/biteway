import { existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const certDir = path.resolve(rootDir, "..", "certs");
const keyPath = process.env.HTTPS_KEY_PATH
  ? path.resolve(rootDir, process.env.HTTPS_KEY_PATH)
  : path.join(certDir, "biteway-lan-key.pem");
const certPath = process.env.HTTPS_CERT_PATH
  ? path.resolve(rootDir, process.env.HTTPS_CERT_PATH)
  : path.join(certDir, "biteway-lan.pem");
const caPath = process.env.HTTPS_CA_PATH
  ? path.resolve(rootDir, process.env.HTTPS_CA_PATH)
  : path.join(certDir, "biteway-rootCA.crt");

if (!existsSync(keyPath) || !existsSync(certPath)) {
  console.error("Missing HTTPS certificate files for Next.js:");
  console.error(`  Key : ${keyPath}`);
  console.error(`  Cert: ${certPath}`);
  console.error("Generate them first with mkcert before starting dev:https.");
  process.exit(1);
}

const apiUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.startsWith("https://")
  ? process.env.NEXT_PUBLIC_API_BASE_URL
  : "https://192.168.18.182:4000";

const nextCli = path.resolve(rootDir, "node_modules", "next", "dist", "bin", "next");
const args = [
  nextCli,
  "dev",
  "-H",
  process.env.HOST?.trim() || "0.0.0.0",
  "-p",
  process.env.PORT?.trim() || "3000",
  "--experimental-https",
  "--experimental-https-key",
  keyPath,
  "--experimental-https-cert",
  certPath,
  ...(existsSync(caPath) ? ["--experimental-https-ca", caPath] : [])
];

const child = spawn(process.execPath, args, {
  cwd: rootDir,
  stdio: "inherit",
  env: {
    ...process.env,
    BITEWAY_HTTPS: "true",
    NEXT_PUBLIC_API_BASE_URL: apiUrl,
    NEXT_PUBLIC_API_URL: apiUrl
  }
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
