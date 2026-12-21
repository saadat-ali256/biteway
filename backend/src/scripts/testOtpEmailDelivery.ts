import assert from "node:assert/strict";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { User } from "../models/User";
import {
  assertEmailDeliveryConfigured,
  sendOtpEmail,
  setResendFetchOverride
} from "../services/emailService";
import { login, register, resendOtp, verifyEmail } from "../services/authService";
import { AuthError } from "../utils/authErrors";

async function run(): Promise<void> {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    BITEWAY_DEV_EMAIL_MAILBOX: process.env.BITEWAY_DEV_EMAIL_MAILBOX
  };
  const testEmail = `otp_resend_test_${Date.now()}@example.test`;
  const testPassword = "TestPassword#1234";

  try {
    process.env.NODE_ENV = "production";
    process.env.BITEWAY_DEV_EMAIL_MAILBOX = "false";

    process.env.RESEND_API_KEY = "";
    setResendFetchOverride(async () => new Response("", { status: 200 }));
    assert.throws(
      () => assertEmailDeliveryConfigured(),
      (error: unknown) => error instanceof AuthError && error.status === 503
    );

    process.env.RESEND_API_KEY = "invalid-key";
    assert.throws(
      () => assertEmailDeliveryConfigured(),
      (error: unknown) => error instanceof AuthError && error.status === 503
    );

    process.env.RESEND_API_KEY = "re_test_mock_key";
    let requestBody: Record<string, unknown> | null = null;
    setResendFetchOverride(async (_input, init) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "mock-email-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    });
    assert.doesNotThrow(assertEmailDeliveryConfigured);
    await sendOtpEmail({ email: "recipient@example.test", name: "OTP Tester", code: "123456", purpose: "verification" });
    const sentRequest = requestBody as unknown as Record<string, unknown>;
    assert.equal(sentRequest.from, "BiteWay <no-reply@globaljob11.com>");
    assert.deepEqual(sentRequest.to, ["recipient@example.test"]);
    assert.equal(sentRequest.subject, "Verify your BiteWay email");

    setResendFetchOverride(async () => new Response(
      JSON.stringify({ name: "validation_error", message: "mock failure" }),
      { status: 422, headers: { "Content-Type": "application/json" } }
    ));
    await assert.rejects(
      () => sendOtpEmail({ email: "recipient@example.test", name: "OTP Tester", code: "123456", purpose: "password-reset" }),
      (error: unknown) => error instanceof AuthError && error.status === 503
    );

    setResendFetchOverride(async () => {
      throw new DOMException("mock timeout", "TimeoutError");
    });
    await assert.rejects(
      () => sendOtpEmail({ email: "recipient@example.test", name: "OTP Tester", code: "123456", purpose: "password-reset" }),
      (error: unknown) => error instanceof AuthError && error.status === 503
    );

    await connectDatabase();
    await User.deleteMany({ email: testEmail });

    setResendFetchOverride(async () => {
      throw new DOMException("mock API failure", "Error");
    });
    await assert.rejects(
      () => register({ name: "OTP Tester", email: testEmail, phone: "+923001234567", password: testPassword }),
      (error: unknown) => error instanceof AuthError && error.status === 503
    );
    assert.equal(await User.exists({ email: testEmail }), null, "Failed registration must roll back unverified user");

    let capturedCode = "";
    setResendFetchOverride(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { text?: string };
      const match = body.text?.match(/code is (\d{6})/);
      if (match) capturedCode = match[1];
      return new Response(JSON.stringify({ id: "mock-email-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    });

    const regResult = await register({ name: "OTP Tester", email: testEmail, phone: "+923001234567", password: testPassword });
    assert.equal(regResult.email, testEmail);
    assert.match(capturedCode, /^\d{6}$/);

    await assert.rejects(
      () => resendOtp({ email: testEmail }, "verification"),
      (error: unknown) => error instanceof AuthError && error.status === 429 && error.code === "RATE_LIMITED"
    );

    const verifiedUser = await verifyEmail({ email: testEmail, otp: capturedCode });
    assert.equal(verifiedUser.emailVerified, true);

    const loggedIn = await login({ identifier: testEmail, kind: "email", password: testPassword, rememberMe: false });
    assert.equal(loggedIn.email, testEmail);

    await assert.rejects(
      () => register({ name: "OTP Tester", email: testEmail, phone: "+923001234567", password: testPassword }),
      (error: unknown) => error instanceof AuthError && error.status === 409 && error.code === "DUPLICATE_KEY"
    );
    const stillVerified = await User.findOne({ email: testEmail });
    assert.equal(stillVerified?.emailVerified, true, "Duplicate registration must never delete verified user");

    await User.deleteMany({ email: testEmail });
    console.log("PASS: Resend delivery tests and DB-backed OTP authentication tests succeeded.");
  } finally {
    if (mongoose.connection.readyState === 1) {
      await User.deleteMany({ email: testEmail }).catch(() => {});
      await disconnectDatabase().catch(() => {});
    }
    setResendFetchOverride(null);
    if (previous.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.NODE_ENV;
    if (previous.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous.RESEND_API_KEY;
    if (previous.BITEWAY_DEV_EMAIL_MAILBOX === undefined) delete process.env.BITEWAY_DEV_EMAIL_MAILBOX;
    else process.env.BITEWAY_DEV_EMAIL_MAILBOX = previous.BITEWAY_DEV_EMAIL_MAILBOX;
  }
}

run().catch((error) => {
  console.error("FAIL:", error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
