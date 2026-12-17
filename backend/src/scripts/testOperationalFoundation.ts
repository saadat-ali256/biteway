import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import app from "../app";
import { observeRepeatedFailure, setAlertProviderForTests } from "../services/alerting";
import type { OperationalAlert } from "../services/alerting";
import { routeTemplate } from "../middleware/requestLogging";
import { sanitizeLogFields } from "../utils/logger";

async function run(): Promise<void> {
  const sanitized = sanitizeLogFields({
    requestId: "safe-id\nfor-log",
    password: "must-not-appear",
    note: "mongodb://test:private-value@127.0.0.1/test password=also-private",
    message: "Failed to read C:\\project food\\private documents\\rider file.pdf."
  });
  const serialized = JSON.stringify(sanitized);
  assert(!serialized.includes("must-not-appear"), "Sensitive log fields were not removed.");
  assert(!serialized.includes("private-value") && !serialized.includes("also-private"), "Sensitive log values were not redacted.");
  assert(!serialized.includes("private documents") && !serialized.includes("rider file.pdf"), "Windows paths containing spaces were not redacted.");
  assert.equal(sanitized.requestId, "safe-id for-log", "Log text was not normalized.");
  assert.equal(
    routeTemplate("/api/admin/customers/651000000000000000000012/documents/id-123?token=hidden", "/:customerId/documents/:documentId"),
    "/api/admin/customers/:customerId/documents/:documentId",
    "Request logs did not preserve the route template or hide path/query identifiers."
  );

  const alerts: OperationalAlert[] = [];
  setAlertProviderForTests((alert) => {
    alerts.push(alert);
  });
  observeRepeatedFailure("test:api", {
    category: "api",
    event: "repeated_server_errors",
    severity: "critical",
    route: "/test"
  }, 3);
  observeRepeatedFailure("test:api", {
    category: "api",
    event: "repeated_server_errors",
    severity: "critical",
    route: "/test"
  }, 3);
  assert.equal(alerts.length, 0, "An alert fired before the configured threshold.");
  observeRepeatedFailure("test:api", {
    category: "api",
    event: "repeated_server_errors",
    severity: "critical",
    route: "/test"
  }, 3);
  observeRepeatedFailure("test:api", {
    category: "api",
    event: "repeated_server_errors",
    severity: "critical",
    route: "/test"
  }, 3);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(alerts.length, 1, "Repeated failures did not produce exactly one threshold alert.");
  assert.equal(alerts[0].event, "repeated_server_errors");
  setAlertProviderForTests();

  let server: Server | undefined;
  try {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const requestId = "8d2cf305-73ef-4efb-96f6-a6b42f559099";
    const health = await fetch(`${baseUrl}/api/health`, {
      headers: { "X-Request-ID": requestId, Origin: "http://localhost:3000" }
    });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("x-request-id"), requestId, "A valid correlation ID was not propagated.");
    assert.equal(health.headers.get("access-control-allow-origin"), "http://localhost:3000");
    assert.equal(health.headers.get("x-content-type-options"), "nosniff");
    assert.equal(health.headers.get("cross-origin-resource-policy"), "same-site");
    assert.equal(health.headers.get("x-powered-by"), null);
    assert.equal(health.headers.get("strict-transport-security"), null, "Development responses must not set HSTS.");

    const blockedOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://untrusted.example" }
    });
    assert.equal(blockedOrigin.headers.get("access-control-allow-origin"), null, "An untrusted origin was granted CORS access.");

    const live = await fetch(`${baseUrl}/api/health/live`);
    assert.equal(live.status, 200);
    const ready = await fetch(`${baseUrl}/api/health/ready`);
    assert.equal(ready.status, 503, "Readiness must fail while MongoDB is disconnected.");

    const missing = await fetch(`${baseUrl}/api/not-a-route`);
    assert.equal(missing.status, 404);
    const missingBody = await missing.json() as { success?: boolean; error?: { code?: string } };
    assert.equal(missingBody.success, false);
    assert.equal(missingBody.error?.code, "NOT_FOUND");
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => error ? reject(error) : resolve());
      });
    }
  }

  console.log("Operational foundation checks passed: log redaction, threshold alerts, request IDs, security headers, CORS, liveness/readiness, and JSON 404.");
}

run().catch((error: unknown) => {
  console.error("Operational foundation checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
