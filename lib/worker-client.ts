export class WorkerUnavailable extends Error {
  constructor(message = "Set WORKER_URL and WORKER_API_TOKEN. Scraping and rendering run on the worker, not in the dashboard.") {
    super(message);
    this.name = "WorkerUnavailable";
  }
}

export function workerBase(): string {
  return (process.env.WORKER_URL ?? "").trim().replace(/\/$/, "");
}

export function workerConfigured(): boolean {
  return Boolean(workerBase() && (process.env.WORKER_API_TOKEN ?? "").trim());
}

export async function callWorker(pathname: string, init?: { method?: string; body?: unknown }): Promise<Response> {
  const base = workerBase();
  const token = (process.env.WORKER_API_TOKEN ?? "").trim();
  if (!base || !token) throw new WorkerUnavailable();
  return fetch(`${base}${pathname}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
}
