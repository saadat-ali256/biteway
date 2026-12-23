import assert from "node:assert/strict";
import { isAllowedCorsOrigin, resolveClerkConfig, resolveStripeConfig } from "../config/env";
import { receiveStripeWebhook } from "../controllers/stripePaymentController";
import { getStripeClient } from "../services/stripePaymentService";
import { authenticate } from "../middleware/authenticate";

async function testStripeConfigCases(): Promise<void> {
  // 1. Both empty: safely disabled
  const disabled = resolveStripeConfig({ STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "" });
  assert.deepEqual(disabled, { enabled: false, secretKey: "", webhookSecret: "" });

  const whitespaceDisabled = resolveStripeConfig({ STRIPE_SECRET_KEY: "   ", STRIPE_WEBHOOK_SECRET: "  " });
  assert.deepEqual(whitespaceDisabled, { enabled: false, secretKey: "", webhookSecret: "" });

  // 2. Only one configured: clear error
  assert.throws(
    () => resolveStripeConfig({ STRIPE_SECRET_KEY: "sk_test_local", STRIPE_WEBHOOK_SECRET: "" }),
    /STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET/
  );
  assert.throws(
    () => resolveStripeConfig({ STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "whsec_local" }),
    /STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET/
  );

  // 3. Both configured: enabled
  const enabled = resolveStripeConfig({
    STRIPE_SECRET_KEY: " sk_test_local ",
    STRIPE_WEBHOOK_SECRET: " whsec_local "
  });
  assert.deepEqual(enabled, {
    enabled: true,
    secretKey: "sk_test_local",
    webhookSecret: "whsec_local"
  });

  // 3b. Mixed Stripe test/live keys rejected
  assert.throws(
    () => resolveStripeConfig({
      STRIPE_SECRET_KEY: "sk_test_local",
      STRIPE_WEBHOOK_SECRET: "whsec_local",
      STRIPE_PUBLISHABLE_KEY: "pk_live_local"
    }),
    /mix test and live modes/
  );
  assert.throws(
    () => resolveStripeConfig({
      STRIPE_SECRET_KEY: "sk_live_local",
      STRIPE_WEBHOOK_SECRET: "whsec_local",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_local"
    }),
    /mix test and live modes/
  );

  // 4. Runtime behavior when Stripe is disabled
  const prevSecret = process.env.STRIPE_SECRET_KEY;
  const prevWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  try {
    process.env.STRIPE_SECRET_KEY = "";
    process.env.STRIPE_WEBHOOK_SECRET = "";
    assert.throws(() => getStripeClient(), (err: unknown) => {
      return typeof err === "object" && err !== null && "status" in err && (err as { status: number }).status === 503;
    });

    let statusCode = 0;
    let payload: unknown = null;
    await receiveStripeWebhook(
      { headers: {}, body: Buffer.from("{}") } as any,
      {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: unknown) {
          payload = body;
          return this;
        }
      } as any
    );
    assert.equal(statusCode, 503);
    assert.equal((payload as { success?: boolean }).success, false);
  } finally {
    process.env.STRIPE_SECRET_KEY = prevSecret;
    process.env.STRIPE_WEBHOOK_SECRET = prevWebhook;
  }
}

async function testClerkConfigCases(): Promise<void> {
  // 1. Both empty: safely disabled
  assert.deepEqual(resolveClerkConfig({}), {
    enabled: false,
    secretKey: "",
    publishableKey: ""
  });

  // 2. Only one configured: clear error
  assert.throws(
    () => resolveClerkConfig({ CLERK_SECRET_KEY: "sk_test_clerk" }),
    /CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY/
  );
  assert.throws(
    () => resolveClerkConfig({ CLERK_PUBLISHABLE_KEY: "pk_test_clerk" }),
    /CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY/
  );
  assert.throws(
    () => resolveClerkConfig({ NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_clerk" }),
    /CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY/
  );

  // 3. Both configured via CLERK_PUBLISHABLE_KEY or NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
  assert.deepEqual(
    resolveClerkConfig({
      CLERK_SECRET_KEY: " sk_test_clerk ",
      CLERK_PUBLISHABLE_KEY: " pk_test_direct "
    }),
    { enabled: true, secretKey: "sk_test_clerk", publishableKey: "pk_test_direct" }
  );
  assert.deepEqual(
    resolveClerkConfig({
      CLERK_SECRET_KEY: "sk_test_clerk",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_next"
    }),
    { enabled: true, secretKey: "sk_test_clerk", publishableKey: "pk_test_next" }
  );
  assert.deepEqual(
    resolveClerkConfig({
      CLERK_SECRET_KEY: "sk_test_clerk",
      CLERK_PUBLISHABLE_KEY: "pk_test_direct",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_next"
    }),
    { enabled: true, secretKey: "sk_test_clerk", publishableKey: "pk_test_direct" }
  );

  // 4. authenticate returns 401 cleanly when Clerk is disabled and no cookie is sent
  const prevSecret = process.env.CLERK_SECRET_KEY;
  const prevPub = process.env.CLERK_PUBLISHABLE_KEY;
  const prevNextPub = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  try {
    process.env.CLERK_SECRET_KEY = "";
    process.env.CLERK_PUBLISHABLE_KEY = "";
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "";
    let forwardedError: unknown;
    await authenticate(
      { headers: {} } as any,
      {} as any,
      (err?: unknown) => { forwardedError = err; }
    );
    assert.equal((forwardedError as { status?: number })?.status, 401);
  } finally {
    process.env.CLERK_SECRET_KEY = prevSecret;
    process.env.CLERK_PUBLISHABLE_KEY = prevPub;
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = prevNextPub;
  }
}

async function testCorsOrigins(): Promise<void> {
  assert.equal(isAllowedCorsOrigin(undefined), true);
  assert.equal(isAllowedCorsOrigin("http://localhost:3000"), true);
  assert.equal(isAllowedCorsOrigin("http://127.0.0.1:3000"), true);
  assert.equal(isAllowedCorsOrigin("http://172.28.64.1:3000"), true);
  assert.equal(isAllowedCorsOrigin("*"), false);
  assert.equal(isAllowedCorsOrigin("https://evil.example"), false);
}

async function run(): Promise<void> {
  await testStripeConfigCases();
  await testClerkConfigCases();
  await testCorsOrigins();
  console.log("Startup configuration checks passed: Stripe, Clerk, and CORS origin rules verified.");
}

run().catch((error: unknown) => {
  console.error("Startup configuration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
