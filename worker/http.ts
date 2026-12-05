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
import { contentTypeFor, openStoredObject, publishMedia, rendersDir, videoAssetsDir } from "@/lib/storage";
import { writeFile } from "fs/promises";
import { addVideoAsset, getVideoProject, upsertVideoJob } from "@/lib/video/store";
import { fullCapabilities } from "@/lib/risk/capabilities";
import { streamRiskMedia } from "@/lib/risk/media";
import { kickRiskQueue } from "@/lib/risk/worker-jobs";
import {
  runAvatarSyncStep,
  runFullPreparationPipeline,
  runRenderStep,
  runStoryboardStep,
  runVoiceAndTimestampsStep,
} from "@/lib/video/worker-jobs";

const MAX_BODY = 60_000_000;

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
  const roots = Array.from(new Set([path.resolve(videoAssetsDir()), path.resolve(renderDir()), path.resolve(process.cwd(), "public", "video-demo")]));
  for (const root of roots) {
    const file = path.resolve(root, name);
    if (file.startsWith(`${root}${path.sep}`) && existsSync(file)) {
      const info = await stat(file);
      response.writeHead(200, {
        "Content-Type": contentTypeFor(name),
        "Content-Length": info.size,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=60",
      });
      createReadStream(file).pipe(response);
      return;
    }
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
  if (request.method === "POST" && pathname === "/v1/video/upload") {
    const body = await readJson(request);
    const projectId = String(body.projectId ?? "").trim();
    const type = String(body.type ?? "background") as "background" | "avatar";
    const fileName = mediaBasename(String(body.fileName ?? ""));
    const dataBase64 = String(body.dataBase64 ?? "");
    const label = String(body.label ?? "").trim();
    const mimeType = typeof body.mimeType === "string" ? body.mimeType : null;
    if (!projectId || !fileName || !dataBase64) {
      sendJson(response, 400, { error: "projectId, fileName, and dataBase64 are required." });
      return;
    }
    await ensureDir(videoAssetsDir());
    const storedName = `${Date.now()}-${fileName}`;
    const dest = path.join(videoAssetsDir(), storedName);
    const buffer = Buffer.from(dataBase64, "base64");
    await writeFile(dest, buffer);
    const asset = await addVideoAsset({
      projectId,
      type,
      path: dest,
      label: label || fileName,
      mimeType,
      sizeBytes: buffer.byteLength,
    });
    sendJson(response, 201, { asset });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/video/storyboard") {
    const body = await readJson(request);
    const projectId = String(body.projectId ?? "").trim();
    if (!projectId) {
      sendJson(response, 400, { error: "projectId is required." });
      return;
    }
    const runAll = Boolean(body.runPipeline);
    const project = runAll
      ? await runFullPreparationPipeline({
          projectId,
          script: typeof body.script === "string" ? body.script : undefined,
          instruction: typeof body.instruction === "string" ? body.instruction : undefined,
          chromaKeyColor: typeof body.chromaKeyColor === "string" ? body.chromaKeyColor : undefined,
        })
      : await runStoryboardStep({
          projectId,
          script: typeof body.script === "string" ? body.script : undefined,
          instruction: typeof body.instruction === "string" ? body.instruction : undefined,
        });
    sendJson(response, 200, { project });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/video/voice") {
    const body = await readJson(request);
    const projectId = String(body.projectId ?? "").trim();
    if (!projectId) {
      sendJson(response, 400, { error: "projectId is required." });
      return;
    }
    const project = await runVoiceAndTimestampsStep({
      projectId,
      voice: typeof body.voice === "string" ? body.voice : undefined,
    });
    sendJson(response, 200, { project });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/video/avatar") {
    const body = await readJson(request);
    const projectId = String(body.projectId ?? "").trim();
    if (!projectId) {
      sendJson(response, 400, { error: "projectId is required." });
      return;
    }
    const project = await runAvatarSyncStep({
      projectId,
      chromaKeyColor: typeof body.chromaKeyColor === "string" ? body.chromaKeyColor : undefined,
    });
    sendJson(response, 200, { project });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/video/render") {
    const body = await readJson(request);
    const projectId = String(body.projectId ?? "").trim();
    if (!projectId) {
      sendJson(response, 400, { error: "projectId is required." });
      return;
    }
    if (body.sync === true) {
      const project = await runRenderStep({ projectId });
      sendJson(response, 200, { project });
      return;
    }
    await upsertVideoJob({
      projectId,
      step: "render",
      status: "running",
      progress: 3,
      error: null,
      note: "Queued 1080p MP4 render on worker...",
    });
    void runRenderStep({ projectId }).catch((err) => {
      console.error("[error] Worker video render failed:", err);
    });
    const project = await getVideoProject(projectId);
    sendJson(response, 202, { queued: true, project });
    return;
  }
  if (request.method === "POST" && pathname === "/v1/risk/kick") {
    kickRiskQueue();
    sendJson(response, 202, { ok: true });
    return;
  }
  if (request.method === "GET" && pathname === "/v1/risk/capabilities") {
    sendJson(response, 200, await fullCapabilities());
    return;
  }
  const riskMedia = /^\/v1\/risk\/scans\/([A-Za-z0-9_-]+)\/(media|thumbnail)$/.exec(pathname);
  if (request.method === "GET" && riskMedia) {
    const res = await streamRiskMedia(riskMedia[1], riskMedia[2] as "media" | "thumbnail", request.headers.range ?? null);
    response.writeHead(res.status, res.headers);
    if (res.body) {
      res.body.pipe(response);
      return;
    }
    response.end(res.message ?? "");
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
