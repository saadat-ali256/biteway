import fs from "node:fs";
import type { Server } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import { assertProductionEnvironment, PORT, resolveTlsConfig } from "./config/env";
import app from "./app";
import { connectDatabase, disconnectDatabase } from "./config/database";
import { processExpiredAssignments, processPendingAssignments } from "./services/assignmentOfferService";
import { closeNotificationSocket, createNotificationSocket } from "./services/notificationSocket";
import { createAssignmentPoller, createShutdownHandler, markApplicationReady } from "./services/serverLifecycle";
import { initializePrivateDocumentStorage } from "./utils/privateDocumentStorage";
import { sendOperationalAlert } from "./services/alerting";
import { logger } from "./utils/logger";

let server: Server | HttpsServer | undefined;
let assignmentPoller: ReturnType<typeof createAssignmentPoller> | undefined;

function listen(tls = resolveTlsConfig()): Promise<Server | HttpsServer> {
  return new Promise((resolve, reject) => {
    const host = process.env.HOST?.trim() || "0.0.0.0";
    const candidate: Server | HttpsServer = tls.enabled
      ? createHttpsServer(
          {
            key: fs.readFileSync(tls.keyPath),
            cert: fs.readFileSync(tls.certPath),
            ...(tls.caPath ? { ca: fs.readFileSync(tls.caPath) } : {})
          },
          app
        )
      : app.listen(PORT, host);
    const onError = (error: Error) => {
      candidate.removeListener("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      candidate.removeListener("error", onError);
      resolve(candidate);
    };

    candidate.once("error", onError);
    candidate.once("listening", onListening);
    if (tls.enabled) {
      candidate.listen(PORT, host);
    }
  });
}

const shutdown = createShutdownHandler([
  {
    name: "assignment poller",
    run: async () => {
      await assignmentPoller?.stop();
      assignmentPoller = undefined;
      logger.info("shutdown.assignment_poller_stopped");
    }
  },
  {
    name: "HTTP and Socket.IO",
    run: async () => {
      let httpClose: Promise<void> | undefined;
      if (server?.listening) {
        httpClose = new Promise<void>((resolve, reject) => {
          server!.close((error) => error ? reject(error) : resolve());
        });
      }
      await closeNotificationSocket();
      await httpClose;
      logger.info("shutdown.http_and_socket_closed");
    }
  },
  {
    name: "MongoDB",
    run: disconnectDatabase
  }
], {
  timeoutMs: 15000,
  onStart: (signal) => {
    logger.info("shutdown.started", { signal });
    sendOperationalAlert({ category: "shutdown", event: "application_shutdown_started", severity: "warning" });
  },
  onFailure: (message, error) => {
    logger.error("shutdown.step_failed", {
      message,
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    sendOperationalAlert({ category: "shutdown", event: "application_shutdown_failed", severity: "critical" });
    process.exitCode = 1;
  },
  onForcedExit: () => {
    logger.error("shutdown.forced_exit");
    process.exit(1);
  }
});

async function startServer(): Promise<void> {
  if (server) throw new Error("API server has already been started.");

  assertProductionEnvironment();
  await initializePrivateDocumentStorage();
  await connectDatabase();

  const tls = resolveTlsConfig();
  server = await listen(tls);
  server.on("error", (error) => {
    logger.error("http.server_error", { errorName: error.name });
    void shutdown("HTTP server error");
  });
  createNotificationSocket(server);
  assignmentPoller = createAssignmentPoller(
    async () => {
      await processExpiredAssignments();
      await processPendingAssignments();
    },
    (error) => {
      logger.error("assignment.polling_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
      sendOperationalAlert({ category: "api", event: "assignment_polling_failed", severity: "critical" });
    }
  );
  markApplicationReady();
  logger.info("http.server_started", { port: PORT, protocol: tls.enabled ? "https" : "http" });

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startServer().catch(async (error: unknown) => {
  logger.error("server.startup_failed", {
    errorName: error instanceof Error ? error.name : "UnknownError",
    message: error instanceof Error ? error.message : "Server startup failed."
  });
  sendOperationalAlert({ category: "api", event: "server_startup_failed", severity: "critical" });
  await shutdown("startup failure");
  process.exitCode = 1;
});
