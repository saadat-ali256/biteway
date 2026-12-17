import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { User } from "../models/User";
import { assertEmailDeliveryConfigured, sendOtpEmail } from "../services/emailService";
import { login, register, resendOtp, verifyEmail } from "../services/authService";
import { AuthError } from "../utils/authErrors";

async function run(): Promise<void> {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_FROM: process.env.SMTP_FROM,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    BITEWAY_DEV_EMAIL_MAILBOX: process.env.BITEWAY_DEV_EMAIL_MAILBOX
  };

  const originalCreateTransport = nodemailer.createTransport;
  const testEmail = `otp_fix_test_${Date.now()}@example.com`;
  const testPassword = "TestPassword#1234";

  try {
    process.env.BITEWAY_DEV_EMAIL_MAILBOX = "false";
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_FROM = "BiteWay <sender@example.com>";
    process.env.SMTP_USER = "sender@example.com";
    process.env.SMTP_PASSWORD = "test-app-password";

    // 1. Production port 587 STARTTLS allowed; port 25 !secure rejected; port 465 secure preserved
    process.env.NODE_ENV = "production";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_SECURE = "false";
    assert.doesNotThrow(assertEmailDeliveryConfigured);

    process.env.SMTP_PORT = "465";
    process.env.SMTP_SECURE = "true";
    assert.doesNotThrow(assertEmailDeliveryConfigured);

    process.env.SMTP_PORT = "25";
    process.env.SMTP_SECURE = "false";
    assert.throws(assertEmailDeliveryConfigured, (err: unknown) => err instanceof AuthError && err.status === 503);

    // Restore port 587 STARTTLS for mocked transport tests
    process.env.SMTP_PORT = "587";
    process.env.SMTP_SECURE = "false";

    let capturedTransportOptions = {} as Record<string, unknown>;
    let sendMailBehavior: () => Promise<unknown> = async () => ({
      messageId: "<ok@test>",
      accepted: [testEmail],
      rejected: [],
      response: "250 2.0.0 OK"
    });

    (nodemailer as unknown as { createTransport: unknown }).createTransport = (opts: Record<string, unknown>) => {
      capturedTransportOptions = opts;
      return {
        sendMail: () => sendMailBehavior()
      };
    };

    // 2. Verify STARTTLS options + successful handoff
    await sendOtpEmail({ email: testEmail, name: "OTP Tester", code: "123456", purpose: "verification" });
    assert.equal(capturedTransportOptions?.port, 587);
    assert.equal(capturedTransportOptions?.secure, false);
    assert.equal(capturedTransportOptions?.requireTLS, true);
    assert.deepEqual(capturedTransportOptions?.tls, { rejectUnauthorized: true });

    // 3. SMTP authentication failure -> 503 EMAIL_DELIVERY_UNAVAILABLE
    sendMailBehavior = async () => {
      const err = new Error("Invalid login") as Error & { code?: string; responseCode?: number };
      err.code = "EAUTH";
      err.responseCode = 535;
      throw err;
    };
    await assert.rejects(
      () => sendOtpEmail({ email: testEmail, name: "OTP Tester", code: "123456", purpose: "verification" }),
      (err: unknown) => err instanceof AuthError && err.status === 503 && err.code === "EMAIL_DELIVERY_UNAVAILABLE"
    );

    // 4. Rejected recipient -> 503 EMAIL_DELIVERY_UNAVAILABLE
    sendMailBehavior = async () => ({
      messageId: "<rej@test>",
      accepted: [],
      rejected: [testEmail],
      response: "550 5.1.1 User unknown"
    });
    await assert.rejects(
      () => sendOtpEmail({ email: testEmail, name: "OTP Tester", code: "123456", purpose: "verification" }),
      (err: unknown) => err instanceof AuthError && err.status === 503 && err.code === "EMAIL_DELIVERY_UNAVAILABLE"
    );

    // 5. Empty accepted list -> 503 EMAIL_DELIVERY_UNAVAILABLE
    sendMailBehavior = async () => ({
      messageId: "<empty@test>",
      accepted: [],
      rejected: [],
      response: "250 OK"
    });
    await assert.rejects(
      () => sendOtpEmail({ email: testEmail, name: "OTP Tester", code: "123456", purpose: "verification" }),
      (err: unknown) => err instanceof AuthError && err.status === 503 && err.code === "EMAIL_DELIVERY_UNAVAILABLE"
    );

    // DB-backed registration rollback, retry, duplicate, resend cooldown, verify & login
    await connectDatabase();
    await User.deleteMany({ email: testEmail });

    // 6. Failed OTP dispatch rolls back newly created unverified user
    sendMailBehavior = async () => {
      throw Object.assign(new Error("SMTP down"), { code: "ECONNECTION" });
    };
    await assert.rejects(
      () => register({ name: "OTP Tester", email: testEmail, phone: "+923001234567", password: testPassword }),
      (err: unknown) => err instanceof AuthError && err.status === 503
    );
    const afterFailedReg = await User.exists({ email: testEmail });
    assert.equal(afterFailedReg, null, "Failed registration must roll back unverified user");

    // 7. Retry registration succeeds once SMTP recovers
    let capturedCode = "";
    (nodemailer as unknown as { createTransport: unknown }).createTransport = () => ({
      sendMail: async (mail: { text?: string }) => {
        const match = mail.text?.match(/code is (\d{6})/);
        if (match) capturedCode = match[1];
        return { messageId: "<retry-ok@test>", accepted: [testEmail], rejected: [], response: "250 OK" };
      }
    });

    const regResult = await register({ name: "OTP Tester", email: testEmail, phone: "+923001234567", password: testPassword });
    assert.equal(regResult.email, testEmail);
    assert.match(capturedCode, /^\d{6}$/);

    // 8. OTP resend cooldown returns honest 429 RATE_LIMITED
    await assert.rejects(
      () => resendOtp({ email: testEmail }, "verification"),
      (err: unknown) => err instanceof AuthError && err.status === 429 && err.code === "RATE_LIMITED"
    );

    // 9. Verify email + login + duplicate registration preserves verified user
    const verifiedUser = await verifyEmail({ email: testEmail, otp: capturedCode });
    assert.equal(verifiedUser.emailVerified, true);

    const loggedIn = await login({ identifier: testEmail, kind: "email", password: testPassword, rememberMe: false });
    assert.equal(loggedIn.email, testEmail);

    await assert.rejects(
      () => register({ name: "OTP Tester", email: testEmail, phone: "+923001234567", password: testPassword }),
      (err: unknown) => err instanceof AuthError && err.status === 409 && err.code === "DUPLICATE_KEY"
    );
    const stillVerified = await User.findOne({ email: testEmail });
    assert.equal(stillVerified?.emailVerified, true, "Duplicate registration must never delete verified user");

    await User.deleteMany({ email: testEmail });
    console.log("PASS: All OTP email delivery, STARTTLS, rollback, resend cooldown, and verification tests succeeded.");
  } finally {
    (nodemailer as unknown as { createTransport: unknown }).createTransport = originalCreateTransport;
    await disconnectDatabase().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
