export class WorkerOnlyError extends Error {
  constructor() {
    super("Playwright runs on the worker service. The dashboard only talks to it over WORKER_URL.");
    this.name = "WorkerOnlyError";
  }
}

export const chromium = {
  launch() {
    throw new WorkerOnlyError();
  },
  executablePath() {
    throw new WorkerOnlyError();
  },
};

const playwrightStub = { chromium };

export default playwrightStub;
