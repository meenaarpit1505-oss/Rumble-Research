export class RemotionWorkerOnlyError extends Error {
  constructor() {
    super("Remotion bundling and rendering run on the worker service, never in Vercel functions.");
    this.name = "RemotionWorkerOnlyError";
  }
}

export async function bundle() {
  throw new RemotionWorkerOnlyError();
}

export async function selectComposition() {
  throw new RemotionWorkerOnlyError();
}

export async function renderMedia() {
  throw new RemotionWorkerOnlyError();
}
