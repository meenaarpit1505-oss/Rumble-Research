import { createReadStream, existsSync } from "fs";
import { stat } from "fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import path from "path";
import { prisma } from "@/lib/db";
import { runDoctor } from "@/lib/doctor";
import { enqueueRender, processNextJob } from "@/lib/media/assembler";
import { mediaBasename } from "@/lib/media-urls";
import { beatsFromPlainText } from "@/lib/media/script";
import { renderThumbnail } from "@/lib/media/thumbnail";
import { ensureDir, renderDir } from "@/lib/media/ffmpeg";
import { passwordsMatch } from "@/lib/password";
import { checkTrackedVideos } from "@/lib/optimization/ab-rotator";
import { enqueuePipeline } from "@/lib/pipeline/control";
import {
  scanAllCompetitorsOnWorker,
  scanCompetitorChannelOnWorker,
  scanSingleKeywordOnWorker,
  scanVideoUrlOnWorker,
  syncMyChannelOnWorker,
} from "@/lib/scrapers/channel-scanner";
import { contentTypeFor, openStoredObject, publishMedia, rendersDir } from "@/lib/storage";

const MAX_BODY = 1_000_000;

function tokenOk(request: IncomingMessage): boolean {
  const expected = (process.env.WORKER_API_TOKEN ?? "").trim();
  if (!expected) return false;
  const header = request.headers.authorization ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const alternate = String(request.headers["x-worker-token"] ?? "").trim();
  const presented = bearer || alternate;
  return passwordsMatch(presented, expected);
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload) });
  response.end(payload);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

async function statusPayload() {
  const [run, queued, running] = await Promise.all([
    prisma.pipelineRun.findFirst({ orderBy: { createdAt: "desc" } }),
    prisma.renderJob.count({ where: { status: "queued" } }),
    prisma.renderJob.count({ where: { status: "running" } }),
  ]);
  return {
    ok: true,
    rendersDir: rendersDir(),
    storage: process.env.S3_BUCKET ? "s3" : "volume",
    pipeline: run ? { id: run.id, status: run.status, trigger: run.trigger, createdAt: run.createdAt } : null,
    renders: { queued, running },
  };
}

async function streamFile(response: ServerResponse, name: string) {
  const root = path.resolve(renderDir());
  const file = path.resolve(root, name);
  if (file.startsWith(`${root}${path.sep}`) && existsSync(file)) {
    const info = await stat(file);
    response.writeHead(200, { "Content-Type": contentTypeFor(name), "Content-Length": info.size, "Cache-Control": "private, max-age=60" });
    createReadStream(file).pipe(response);
    return;
  }
  const remote = await openStoredObject(name);
  if (!remote) {
    sendJson(response, 404, { error: "That file is not on the worker volume or in object storage." });
    return;
  }
  response.writeHead(200, {
    "Content-Type": remote.contentType,
    ...(remote.size ? { "Content-Length": remote.size } : {}),
    "Cache-Control": "private, max-age=60",
  });
  remote.stream.pipe(response);
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url || "/", "http://worker.local");
  const pathname = url.pathname;
  if (request.method === "GET" && pathname === "/health") {
    sendJson(response, 200, { ok: true });
    return;
  }
  if (!tokenOk(request)) {
    sendJson(response, 401, { error: "Worker token required." });
    return;
  }
  if (request.method === "GET" && pathname === "/v1/status") {
    sendJson(response, 200, await statusPayload());
    return;
  }
  if (request.method === "GET" && pathname === "/v1/doctor") {
    sendJson(response, 200, { checks: await runDoctor() });
    return;
  }
  if (request.method === "GET" && pathname.startsWith("/v1/files/")) {
    const name = mediaBasename(decodeURIComponent(pathname.slice("/v1/files/".length)));
    if (!name) {
      sendJson(response, 400, { error: "File name is not allowed." });
      return;
    }
    await streamFile(response, name);
    return;
  }
  if (request.method === "POST" && pathname === "/v1/ab/check") {
    sendJson(response, 200, await checkTrackedVideos());
    return;
  }
  if (request.method === "POST" && pathname === "/v1/pipeline/run") {
    const result = await enqueuePipeline("manual");
    sendJson(response, result.started ? 202 : 409, result);
    return;
  }
  if (request.method === "POST" && pathname === "/v1/renders") {
    const body = await readJson(request);
    const keyword = String(body.keyword ?? "").trim();
    const channelId = String(body.channelId ?? "").trim();
    if (!keyword || !channelId) {
      sendJson(response, 400, { error: "keyword and channelId are required." });
      return;
    }
    const jobId = await enqueueRender({ channelId, keyword });
    if (body.process !== false) void processNextJob();
    sendJson(response, 202, { jobId });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/package") {
    const body = await readJson(request);
    const action = String(body.action ?? "");
    const keyword = String(body.keyword ?? "").trim() || "today";
    if (action === "thumbnail") {
      await ensureDir(renderDir());
      const file = path.join(renderDir(), `thumb-${Date.now()}.jpg`);
      const kind = await renderThumbnail(String(body.title || keyword), file);
      const stored = await publishMedia(file).catch(() => file);
      const name = mediaBasename(stored) || path.basename(file);
      sendJson(response, 200, { kind, name, url: /^https?:\/\//i.test(stored) ? stored : null });
      return;
    }
    if (action === "render") {
      const channelId = String(body.channelId ?? "").trim();
      if (!channelId) {
        sendJson(response, 400, { error: "Create a channel before rendering." });
        return;
      }
      const beats = beatsFromPlainText(String(body.script ?? ""), keyword);
      const jobId = await enqueueRender({ channelId, keyword, script: beats });
      void processNextJob();
      sendJson(response, 202, { jobId });
      return;
    }
    sendJson(response, 400, { error: "Unknown worker action." });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/keywords/scan") {
    const body = await readJson(request);
    const keyword = String(body.keyword ?? "").trim();
    if (!keyword) {
      sendJson(response, 400, { error: "keyword is required." });
      return;
    }
    const result = await scanSingleKeywordOnWorker(keyword, {
      velocity: typeof body.velocity === "number" ? body.velocity : undefined,
      categoryHint: typeof body.categoryHint === "string" ? body.categoryHint : undefined,
    });
    sendJson(response, 200, result);
    return;
  }
  if (request.method === "POST" && pathname === "/v1/video/inspect") {
    const body = await readJson(request);
    const videoUrl = String(body.url ?? "").trim();
    if (!videoUrl) {
      sendJson(response, 400, { error: "url is required." });
      return;
    }
    const result = await scanVideoUrlOnWorker(videoUrl);
    sendJson(response, 200, result);
    return;
  }
  if (request.method === "POST" && pathname === "/v1/competitors/scan") {
    const body = await readJson(request);
    const competitorId = String(body.competitorId ?? "").trim();
    if (competitorId) {
      const result = await scanCompetitorChannelOnWorker(competitorId);
      sendJson(response, 200, result);
      return;
    }
    const result = await scanAllCompetitorsOnWorker();
    sendJson(response, 200, result);
    return;
  }
  if (request.method === "POST" && pathname === "/v1/my-channel/sync") {
    const body = await readJson(request);
    const channelUrl = typeof body.channelUrl === "string" ? body.channelUrl.trim() : undefined;
    const tryStudioSession = Boolean(body.tryStudioSession);
    const result = await syncMyChannelOnWorker(channelUrl, { tryStudioSession });
    sendJson(response, 200, result);
    return;
  }
  sendJson(response, 404, { error: "Not found." });
}

export function startWorkerHttp() {
  const port = Number(process.env.PORT || process.env.WORKER_PORT || 8080);
  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      const message = error instanceof Error ? error.message : "Worker request failed.";
      if (!response.headersSent) sendJson(response, 500, { error: message });
      else response.end();
    });
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`[info] Worker API listening on ${port}.`);
  });
  return server;
}
