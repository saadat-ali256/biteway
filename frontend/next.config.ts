import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  allowedDevOrigins: [
    "192.168.18.182",
    "192.168.*.*",
    "172.*.*.*",
    "10.*.*.*",
    "192.168.1.6",
    "172.31.144.1",
    "localhost",
    "127.0.0.1"
  ],
  experimental: {
    optimizePackageImports: ["lucide-react", "@stripe/react-stripe-js", "socket.io-client"]
  },
  distDir: process.env.NODE_ENV === "development"
    ? process.env.BITEWAY_HTTPS === "true"
      ? ".next-https"
      : process.env.PHASE325_TEST_RUN === "1"
        ? ".next-phase325"
        : ".next-dev"
    : ".next"
};

export default nextConfig;
