// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Generated at build time by `opennextjs-cloudflare build`.
import openNextWorker from "./.open-next/worker.js";

interface WorkerEnv {
  AUTOMATION_CRON_SECRET?: string;
  [key: string]: unknown;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const worker = {
  fetch: openNextWorker.fetch,

  async scheduled(
    _controller: { scheduledTime: number; cron: string },
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<void> {
    const secret = env.AUTOMATION_CRON_SECRET?.trim();
    if (!secret) return;

    const trigger = async (path: string) => {
      const request = new Request(`https://cron.internal${path}`, {
        method: "GET",
        headers: { "x-cron-secret": secret },
      });
      const response = await openNextWorker.fetch(request, env, ctx);
      if (!response.ok) {
        console.error(`[scheduled] ${path} failed with ${response.status}`);
      }
    };

    await Promise.allSettled([
      trigger("/api/automations/cron"),
      trigger("/api/flows/cron"),
    ]);
  },
};

export default worker;
