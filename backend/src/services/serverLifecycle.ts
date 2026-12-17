export interface AssignmentPoller {
  tick(): Promise<void>;
  stop(): Promise<void>;
}

export function createAssignmentPoller(
  task: () => Promise<unknown>,
  onError: (error: unknown) => void,
  intervalMs = 5000
): AssignmentPoller {
  let stopped = false;
  let running: Promise<void> | undefined;
  const tick = () => {
    if (stopped || running) return running ?? Promise.resolve();
    const operation = Promise.resolve()
      .then(task)
      .then(() => undefined)
      .catch((error: unknown) => {
        onError(error);
      })
      .finally(() => {
        if (running === operation) running = undefined;
      });
    running = operation;
    return operation;
  };
  const timer = setInterval(() => {
    void tick();
  }, intervalMs);

  return {
    tick,
    async stop() {
      if (!stopped) {
        stopped = true;
        clearInterval(timer);
      }
      if (running) await running;
    }
  };
}

export type ShutdownStep = {
  name: string;
  run: () => Promise<void>;
};

export interface ShutdownOptions {
  timeoutMs: number;
  onStart: (signal: string) => void;
  onFailure: (message: string, error: unknown) => void;
  onForcedExit: () => void;
}

let shuttingDown = false;

export function isApplicationShuttingDown(): boolean {
  return shuttingDown;
}

export function markApplicationReady(): void {
  shuttingDown = false;
}

export function createShutdownHandler(
  steps: ShutdownStep[],
  options: ShutdownOptions
): (signal: string) => Promise<void> {
  let shutdownPromise: Promise<void> | undefined;

  return (signal: string) => {
    if (shutdownPromise) return shutdownPromise;

    shuttingDown = true;
    shutdownPromise = new Promise<void>((resolve) => {
      let completed = false;
      const timeout = setTimeout(() => {
        if (completed) return;
        completed = true;
        options.onFailure("Shutdown exceeded its time limit.", new Error("Shutdown timed out."));
        options.onForcedExit();
        resolve();
      }, options.timeoutMs);

      void (async () => {
        for (const step of steps) {
          try {
            await step.run();
          } catch (error) {
            if (!completed) {
              completed = true;
              clearTimeout(timeout);
              options.onFailure(`Shutdown step failed: ${step.name}.`, error);
              options.onForcedExit();
            }
            resolve();
            return;
          }
          if (completed) return;
        }

        if (!completed) {
          completed = true;
          clearTimeout(timeout);
          resolve();
        }
      })();
      options.onStart(signal);
    });

    return shutdownPromise;
  };
}
