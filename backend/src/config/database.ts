import mongoose from "mongoose";
import { isApplicationShuttingDown } from "../services/serverLifecycle";
import { sendOperationalAlert } from "../services/alerting";
import { logger } from "../utils/logger";

let connectionMonitoringRegistered = false;

function registerConnectionMonitoring(): void {
  if (connectionMonitoringRegistered) return;
  connectionMonitoringRegistered = true;
  mongoose.connection.on("disconnected", () => {
    if (isApplicationShuttingDown()) return;
    logger.error("database.connection_lost");
    sendOperationalAlert({ category: "database", event: "database_connection_lost", severity: "critical" });
  });
  mongoose.connection.on("reconnected", () => logger.info("database.reconnected"));
  mongoose.connection.on("error", (error: unknown) => {
    if (isApplicationShuttingDown()) return;
    logger.error("database.connection_error", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    sendOperationalAlert({ category: "database", event: "database_connection_error", severity: "critical" });
  });
}

export async function connectDatabase(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing in backend/.env");
  registerConnectionMonitoring();
  logger.info("database.connecting");
  try {
    await mongoose.connect(uri, {
      maxPoolSize: 25,
      minPoolSize: 4,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000
    });
    logger.info("database.connected");
  } catch (error) {
    logger.error("database.connection_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : "Database connection failed."
    });
    throw error;
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) return;
  await mongoose.disconnect();
  logger.info("database.disconnected");
}
