process.env.NODE_ENV = "development";
process.env.BITEWAY_DEV_EMAIL_MAILBOX = "true";

void import("../server").catch((error: unknown) => {
  console.error("Development server failed to load:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
