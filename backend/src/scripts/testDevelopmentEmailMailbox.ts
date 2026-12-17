import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import {
  clearDevelopmentEmails,
  captureDevelopmentEmail,
  getDevelopmentEmails,
  isDevelopmentEmailMailboxEnabled
} from "../services/developmentEmailMailbox";
import { assertEmailDeliveryConfigured, sendOtpEmail } from "../services/emailService";
import developmentEmailMailboxRoutes from "../routes/developmentEmailMailboxRoutes";
import { errorHandler } from "../middleware/errorHandler";

async function run(): Promise<void> {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousMailboxFlag = process.env.BITEWAY_DEV_EMAIL_MAILBOX;
  const smtpEnvironmentKeys = [
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_SECURE",
    "SMTP_FROM",
    "SMTP_USER",
    "SMTP_PASSWORD"
  ] as const;
  const previousSmtpValues = smtpEnvironmentKeys.map((key) => [key, process.env[key]] as const);
  const originalNow = Date.now;
  let server: ReturnType<express.Express["listen"]> | undefined;

  try {
    process.env.NODE_ENV = "development";
    process.env.BITEWAY_DEV_EMAIL_MAILBOX = "true";
    for (const key of smtpEnvironmentKeys) delete process.env[key];
    clearDevelopmentEmails();
    assert.equal(isDevelopmentEmailMailboxEnabled(), true);
    assert.doesNotThrow(assertEmailDeliveryConfigured);

    await sendOtpEmail({
      email: "mailbox-test@example.test",
      name: "Mailbox Test",
      code: "482913",
      purpose: "verification"
    });

    const app = express();
    app.use("/api/dev/mailbox", developmentEmailMailboxRoutes);
    app.use(errorHandler);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });

    const address = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/dev/mailbox?email=mailbox-test%40example.test`);
    const result = await response.json() as {
      success: boolean;
      data: { emails: Array<{ recipient: string; text: string }> };
    };
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.success, true);
    assert.equal(result.data.emails.length, 1);
    assert.equal(result.data.emails[0].recipient, "mailbox-test@example.test");
    assert.match(result.data.emails[0].text, /482913/);

    const invalidEmailResponse = await fetch(`http://127.0.0.1:${address.port}/api/dev/mailbox?email=invalid`);
    const invalidEmailResult = await invalidEmailResponse.json() as { error: { code: string } };
    assert.equal(invalidEmailResponse.status, 400);
    assert.equal(invalidEmailResult.error.code, "VALIDATION_ERROR");

    captureDevelopmentEmail({ recipient: "other@example.test", subject: "Other", text: "not for mailbox test" });
    assert.equal(getDevelopmentEmails("mailbox-test@example.test").length, 1);
    assert.equal(getDevelopmentEmails("other@example.test").length, 1);

    let now = Date.now();
    Date.now = () => now;
    clearDevelopmentEmails();
    captureDevelopmentEmail({ recipient: "expires@example.test", subject: "Expires", text: "temporary" });
    now += 10 * 60 * 1000;
    assert.equal(getDevelopmentEmails("expires@example.test").length, 0);

    clearDevelopmentEmails();
    for (let index = 0; index < 101; index += 1) {
      captureDevelopmentEmail({
        recipient: "bounded@example.test",
        subject: `Message ${index}`,
        text: String(index)
      });
    }
    const boundedMessages = getDevelopmentEmails("bounded@example.test");
    assert.equal(boundedMessages.length, 100);
    assert.equal(boundedMessages[0].text, "1");
    assert.equal(boundedMessages[99].text, "100");

    process.env.SMTP_HOST = "smtp.gmail.com";
    assert.equal(isDevelopmentEmailMailboxEnabled(), false);
    assert.throws(assertEmailDeliveryConfigured, (error: unknown) =>
      error instanceof Error && error.message === "Email delivery is not configured. Contact the administrator."
    );

    process.env.SMTP_PORT = "465";
    process.env.SMTP_SECURE = "true";
    process.env.SMTP_FROM = "mailbox-test@example.test";
    process.env.SMTP_USER = "mailbox-test@example.test";
    process.env.SMTP_PASSWORD = "synthetic-test-app-password";
    assert.equal(isDevelopmentEmailMailboxEnabled(), false);
    assert.doesNotThrow(assertEmailDeliveryConfigured);

    for (const key of smtpEnvironmentKeys) delete process.env[key];
    process.env.NODE_ENV = "production";
    assert.equal(isDevelopmentEmailMailboxEnabled(), false);
    assert.throws(assertEmailDeliveryConfigured, (error: unknown) =>
      error instanceof Error && error.message === "Email delivery is not configured. Contact the administrator."
    );
    process.env.SMTP_HOST = "smtp.example.test";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_SECURE = "false";
    process.env.SMTP_FROM = "mailbox-test@example.test";
    assert.doesNotThrow(assertEmailDeliveryConfigured);
    process.env.SMTP_PORT = "25";
    assert.throws(assertEmailDeliveryConfigured, (error: unknown) =>
      error instanceof Error && error.message === "Email delivery is not configured. Contact the administrator."
    );
    console.log("Email delivery checks passed: development mailbox capture, recipient isolation, response caching and validation, expiry, bounded storage, SMTP preference, partial SMTP rejection, and production SMTP requirement.");
  } finally {
    Date.now = originalNow;
    clearDevelopmentEmails();
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => error ? reject(error) : resolve());
      });
    }
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousMailboxFlag === undefined) delete process.env.BITEWAY_DEV_EMAIL_MAILBOX;
    else process.env.BITEWAY_DEV_EMAIL_MAILBOX = previousMailboxFlag;
    for (const [key, value] of previousSmtpValues) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

run().catch((error: unknown) => {
  console.error("Development email mailbox checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
