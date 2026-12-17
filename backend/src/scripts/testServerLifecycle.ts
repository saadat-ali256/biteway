import assert from "node:assert/strict";
import {
  createAssignmentPoller,
  createShutdownHandler,
  type ShutdownStep
} from "../services/serverLifecycle";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

async function testPollerStopsAndDrainsActiveWork(): Promise<void> {
  let runs = 0;
  let release!: () => void;
  const inFlight = new Promise<void>((resolve) => {
    release = resolve;
  });
  const poller = createAssignmentPoller(async () => {
    runs += 1;
    await inFlight;
  }, (error) => { throw error; }, 60_000);

  const currentRun = poller.tick();
  await Promise.resolve();
  const duplicateRun = poller.tick();
  assert.equal(runs, 1, "The poller started overlapping work.");

  let stopped = false;
  const stopping = poller.stop().then(() => { stopped = true; });
  await Promise.resolve();
  assert.equal(stopped, false, "Stopping did not wait for in-progress work.");
  const afterStop = poller.tick();
  assert.equal(runs, 1, "The poller started new work after stopping.");

  release();
  await Promise.all([currentRun, duplicateRun, afterStop, stopping]);
  assert.equal(stopped, true);
}

async function testShutdownOrderingAndIdempotence(): Promise<void> {
  const events: string[] = [];
  const inFlight = deferred();
  const steps: ShutdownStep[] = [
    { name: "poller", run: async () => { events.push("poller-stop-start"); await inFlight.promise; events.push("poller-stop-end"); } },
    { name: "http and socket", run: async () => { events.push("http-socket-close"); } },
    { name: "database", run: async () => { events.push("database-disconnect"); } }
  ];
  const signals: string[] = [];
  let forcedExits = 0;
  const shutdown = createShutdownHandler(steps, {
    timeoutMs: 1000,
    onStart: (signal) => signals.push(signal),
    onFailure: (message, error) => { throw new Error(`${message} ${String(error)}`); },
    onForcedExit: () => { forcedExits += 1; }
  });

  const first = shutdown("SIGTERM");
  const repeated = shutdown("SIGINT");
  assert.strictEqual(first, repeated, "Repeated shutdown did not share the same operation.");
  await Promise.resolve();
  assert.deepEqual(events, ["poller-stop-start"]);
  inFlight.resolve();
  await first;

  assert.deepEqual(events, ["poller-stop-start", "poller-stop-end", "http-socket-close", "database-disconnect"]);
  assert.deepEqual(signals, ["SIGTERM"]);
  assert.equal(forcedExits, 0);
}

async function testShutdownFailureAbortsDependentSteps(): Promise<void> {
  const events: string[] = [];
  let failureCount = 0;
  let forcedExits = 0;
  const shutdown = createShutdownHandler([
    { name: "poller", run: async () => { events.push("poller"); throw new Error("poller failed"); } },
    { name: "database", run: async () => { events.push("database"); } }
  ], {
    timeoutMs: 1000,
    onStart: () => undefined,
    onFailure: () => { failureCount += 1; },
    onForcedExit: () => { forcedExits += 1; }
  });

  await shutdown("SIGTERM");
  assert.deepEqual(events, ["poller"]);
  assert.equal(failureCount, 1);
  assert.equal(forcedExits, 1);
}

async function testShutdownTimeoutDoesNotDisconnectDatabase(): Promise<void> {
  const events: string[] = [];
  const inFlight = deferred();
  let forcedExits = 0;
  const shutdown = createShutdownHandler([
    { name: "poller", run: async () => { events.push("poller-stop"); await inFlight.promise; } },
    { name: "database", run: async () => { events.push("database-disconnect"); } }
  ], {
    timeoutMs: 20,
    onStart: () => undefined,
    onFailure: () => undefined,
    onForcedExit: () => { forcedExits += 1; }
  });

  await shutdown("SIGTERM");
  assert.deepEqual(events, ["poller-stop"]);
  assert.equal(forcedExits, 1);
  inFlight.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["poller-stop"], "Timed-out shutdown continued to database disconnection.");
}

async function run(): Promise<void> {
  await testPollerStopsAndDrainsActiveWork();
  await testShutdownOrderingAndIdempotence();
  await testShutdownFailureAbortsDependentSteps();
  await testShutdownTimeoutDoesNotDisconnectDatabase();
  console.log("Server lifecycle checks passed: poller drain/stop, no overlapping or post-stop work, ordered/idempotent shutdown, failure handling, and bounded timeout.");
}

run().catch((error: unknown) => {
  console.error("Server lifecycle checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
