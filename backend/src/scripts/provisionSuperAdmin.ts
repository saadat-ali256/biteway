import dotenv from "dotenv";
import mongoose from "mongoose";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { User } from "../models/User";
import { validateEmail, validateStrongPassword } from "../validation/authValidation";
import { hashPassword } from "../utils/password";

dotenv.config();

function isLocalDatabase(): boolean {
  const host = mongoose.connection.host.toLowerCase();
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
}

async function askLine(prompt: string): Promise<string> {
  const readline = createInterface({ input: stdin, output: stdout });
  try {
    return await readline.question(prompt);
  } finally {
    readline.close();
  }
}

async function askHidden(prompt: string): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Set SUPER_ADMIN_PASSWORD in the protected process environment when running non-interactively.");
  }

  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");

  return new Promise<string>((resolve, reject) => {
    let value = "";
    const finish = (error?: Error) => {
      stdin.setRawMode(false);
      stdin.removeListener("data", onData);
      stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (key: string) => {
      if (key === "\u0003") {
        finish(new Error("Provisioning cancelled."));
      } else if (key === "\r" || key === "\n") {
        finish();
      } else if (key === "\u007f" || key === "\b") {
        value = value.slice(0, -1);
      } else if (key >= " " && key !== "\u007f") {
        value += key;
      }
    };
    stdin.on("data", onData);
  });
}

async function readCredentials(emailArg?: string) {
  const emailValue = process.env.SUPER_ADMIN_EMAIL ?? emailArg ?? await askLine("Super Admin email: ");
  const email = validateEmail({ email: emailValue }).email;
  let password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) {
    password = await askHidden("Password (input hidden): ");
    const confirmation = await askHidden("Confirm password: ");
    if (password !== confirmation) throw new Error("Password confirmation did not match.");
  }
  validateStrongPassword(password);
  delete process.env.SUPER_ADMIN_PASSWORD;
  return { email, password };
}

async function requireConfirmation(variable: string, expected: string, prompt: string): Promise<void> {
  const confirmation = process.env[variable] ?? await askLine(prompt);
  if (confirmation !== expected) throw new Error("Confirmation did not match; no account changes were made.");
  delete process.env[variable];
}

async function provision(): Promise<void> {
  const args = process.argv.slice(2);
  const resetIndex = args.indexOf("--reset-existing");
  const resetEmailArg = resetIndex >= 0 ? args[resetIndex + 1] : undefined;
  if (resetIndex >= 0 && (!resetEmailArg || resetEmailArg.startsWith("--"))) {
    throw new Error("Use --reset-existing <current-super-admin-email> for the explicit recovery procedure.");
  }
  const productionConfirmed = args.includes("--confirm-production");
  if (process.env.NODE_ENV === "production" && !productionConfirmed) {
    throw new Error("Production provisioning requires the explicit --confirm-production flag.");
  }

  await connectDatabase();
  if (process.env.NODE_ENV !== "production" && !isLocalDatabase()) {
    throw new Error("Provisioning refused: non-production provisioning is restricted to local MongoDB.");
  }

  const admins = await User.find({ role: "SUPER_ADMIN" }).select("_id email status emailVerified").lean();
  if (resetIndex < 0 && admins.length > 0) {
    throw new Error("A Super Admin already exists. Use the documented explicit recovery procedure if access must be restored.");
  }
  if (resetIndex >= 0 && (admins.length !== 1 || admins[0].email !== resetEmailArg?.trim().toLowerCase())) {
    throw new Error("Recovery requires exactly one existing Super Admin and an exact email match.");
  }

  const { email, password } = await readCredentials(resetEmailArg);
  if (resetIndex >= 0 && email !== resetEmailArg?.trim().toLowerCase()) {
    throw new Error("Recovery cannot change the existing Super Admin email.");
  }
  const existingUser = await User.findOne({ email }).select("role").lean();
  if (resetIndex < 0 && existingUser) {
    throw new Error("That email already belongs to an account; no account changes were made.");
  }
  if (resetIndex >= 0 && (!admins[0].status || admins[0].status !== "ACTIVE" || admins[0].emailVerified !== true)) {
    throw new Error("Recovery is limited to an active, verified administrator; manual database review is required.");
  }

  if (resetIndex >= 0) {
    await requireConfirmation(
      "SUPER_ADMIN_RESET_CONFIRM",
      `RESET:${email}`,
      `Type RESET:${email} to reset this administrator password and invalidate existing sessions: `
    );
  }

  const passwordHash = await hashPassword(password);
  if (resetIndex >= 0) {
    const result = await User.updateOne(
      { _id: admins[0]._id, role: "SUPER_ADMIN", email },
      { $set: { passwordHash }, $inc: { tokenVersion: 1 } }
    );
    if (result.modifiedCount !== 1) throw new Error("Administrator recovery did not update exactly one account.");
    console.log("Super Admin credentials reset; existing sessions were invalidated.");
    return;
  }

  await requireConfirmation(
    "SUPER_ADMIN_CONFIRM_EMAIL",
    `VERIFY:${email}`,
    `Type VERIFY:${email} to attest this address is controlled by the authorized administrator: `
  );
  await User.create({
    name: process.env.SUPER_ADMIN_NAME?.trim() || "Super Admin",
    email,
    passwordHash,
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    emailVerified: true,
    tokenVersion: 0
  });
  console.log("Super Admin provisioned. Keep the entered credentials private.");
}

provision()
  .catch((error: unknown) => {
    console.error("Super Admin provisioning failed:", error instanceof Error ? error.message : "Unknown error.");
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await disconnectDatabase();
  });
