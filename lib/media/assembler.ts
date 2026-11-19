import path from "path";
import { writeFile } from "fs/promises";
import { prisma } from "@/lib/db";
import { fetchSourceArticles } from "@/lib/media/articles";
import { collectBroll } from "@/lib/media/broll";
import { concatClips, cutClip, ensureDir, renderDir, runFfmpeg, stitchWithCaptions } from "@/lib/media/ffmpeg";
import { buildCommentary, packageCopy, scriptDuration, sliceSrt, toSrt, type ScriptBeat } from "@/lib/media/script";
import { renderThumbnail } from "@/lib/media/thumbnail";
import { renderTeaser, chooseHook, shortDescription, pinnedComment } from "@/lib/media/shorts";
import { synthesizeVoice } from "@/lib/media/voice";
import { buildXPackage, fetchViralPosts } from "@/lib/distribution/x-bot";
import { getConfig } from "@/lib/env";
import { publishMedia } from "@/lib/storage";

async function storeOutput(localPath: string): Promise<string> {
  try {
    return await publishMedia(localPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : "upload failed";
    console.error(`[warn] Kept ${localPath} on the volume. Object storage upload failed: ${message}`);
    return localPath;
  }
}

let activeJobId: string | null = null;

async function log(jobId: string, level: "info" | "warn" | "error", message: string) {
  console.log(`[${level}] ${message}`);
  await prisma.renderLog.create({ data: { jobId, level, message } });
}

async function progress(jobId: string, value: number, stage: string) {
  await prisma.renderJob.update({ where: { id: jobId }, data: { progress: value, stage } });
}

export async function enqueueRender(input: { channelId: string; keyword: string; script?: ScriptBeat[] }): Promise<string> {
  const job = await prisma.renderJob.create({
    data: {
      channelId: input.channelId,
      keyword: input.keyword,
      status: "queued",
      progress: 0,
      stage: "queued",
      script: input.script ? JSON.stringify(input.script) : null,
    },
  });
  await log(job.id, "info", `Queued a render for "${input.keyword}".`);
  return job.id;
}

export async function processNextJob(): Promise<string | null> {
  if (activeJobId) return null;
  const next = await prisma.renderJob.findFirst({ where: { status: "queued" }, orderBy: { createdAt: "asc" } });
  if (!next) return null;
  const claim = await prisma.renderJob.updateMany({
    where: { id: next.id, status: "queued" },
    data: { status: "running", stage: "starting", progress: 1 },
  });
  if (claim.count === 0) return null;
  activeJobId = next.id;
  try {
    await renderJob(next.id);
    return next.id;
  } finally {
    activeJobId = null;
  }
}

export async function renderJob(jobId: string): Promise<void> {
  const job = await prisma.renderJob.findUnique({ where: { id: jobId }, include: { channel: true } });
  if (!job) throw new Error("Render job not found.");
  const work = path.join(renderDir(), job.id);
  await ensureDir(work);
  try {
    await progress(jobId, 8, "script");
    const articles = await fetchSourceArticles(job.keyword);
    let drafted = buildCommentary(job.keyword, articles);
    if (job.script) {
      try {
        const parsed = JSON.parse(job.script) as ScriptBeat[];
        if (Array.isArray(parsed) && parsed[0]?.text) drafted = parsed;
      } catch {
        drafted = buildCommentary(job.keyword, articles);
      }
    }
    const planned = scriptDuration(drafted);
    await progress(jobId, 25, "voice");
    const voicePath = path.join(work, "voice.m4a");
    const voice = await synthesizeVoice(drafted, voicePath, planned);
    const beats = voice.beats;
    const srt = toSrt(beats);
    const srtPath = path.join(work, "captions.srt");
    await writeFile(srtPath, srt);
    const copy = packageCopy(job.keyword, beats);
    await prisma.renderJob.update({
      where: { id: jobId },
      data: { script: JSON.stringify(beats), srtPath, description: copy.description, tags: copy.tags.join(", ") },
    });
    await log(jobId, "info", `Script is ${beats.length} beats. Captions follow the ${voice.kind} audio (${Math.round(voice.duration)}s).`);
    await log(jobId, "info", voice.kind === "elevenlabs" ? "Voiceover came from ElevenLabs." : "No ElevenLabs key. The voice track is silent.");

    await progress(jobId, 45, "b-roll");
    const broll = await collectBroll(job.keyword, beats, work);
    await log(jobId, "info", `B-roll source: ${broll.source}.`);
    const sequence = sequenceClips(broll.files, beats, work);
    const joined = path.join(work, "joined.mp4");
    await concatClips(await sequence, joined, path.join(work, "concat.txt"));

    await progress(jobId, 70, "assemble");
    const videoPath = path.join(renderDir(), `${job.id}-long.mp4`);
    await stitchWithCaptions({ video: joined, audio: voicePath, srt: srtPath, output: videoPath, width: 1920, height: 1080 });
    await log(jobId, "info", "Stitched a 1920x1080 MP4 with burned-in captions.");

    await progress(jobId, 84, "short");
    const hook = await chooseHook(beats);
    const shortPath = path.join(renderDir(), `${job.id}-short.mp4`);
    const shortBase = path.join(work, "short-base.mp4");
    const shortAudio = path.join(work, "short-audio.m4a");
    const shortSrt = path.join(work, "short.srt");
    await cutClip({ source: joined, output: shortBase, start: hook.start, duration: 45, width: 1080, height: 1920 });
    await runFfmpeg(["-ss", String(hook.start), "-t", "45", "-i", voicePath, "-c:a", "aac", shortAudio]);
    await writeFile(shortSrt, sliceSrt(beats, hook.start, 45));
    await stitchWithCaptions({
      video: shortBase,
      audio: shortAudio,
      srt: shortSrt,
      output: shortPath,
      width: 1080,
      height: 1920,
      style: "FontSize=16,MarginV=90,MarginL=50,MarginR=50,WrapStyle=0",
    });
    const teaserPath = path.join(renderDir(), `${job.id}-teaser.mp4`);
    await renderTeaser(videoPath, teaserPath);
    const rumbleUrl = `https://rumble.com/search/video?q=${encodeURIComponent(job.keyword)}`;
    const description = shortDescription(job.keyword, hook.label);
    const comment = pinnedComment(job.keyword, rumbleUrl);
    await log(jobId, "info", `Short starts at ${hook.start}s via ${hook.via}. Teaser is the first 60 seconds.`);

    await progress(jobId, 94, "drafts");
    const posts = await fetchViralPosts(job.keyword, getConfig().xBearer);
    const pack = buildXPackage({ keyword: job.keyword, rumbleUrl, posts });
    const publishedTeaser = await storeOutput(teaserPath);
    await prisma.xDraft.create({
      data: {
        channelId: job.channelId,
        keyword: job.keyword,
        teaserPath: publishedTeaser,
        threadHook: pack.threadHook,
        replies: JSON.stringify(pack.replies),
        rumbleUrl,
        sourcePosts: JSON.stringify(posts),
      },
    });

    await prisma.renderJob.update({
      where: { id: jobId },
      data: {
        status: "completed",
        progress: 100,
        stage: "completed",
        voicePath,
        videoPath: await storeOutput(videoPath),
        shortPath: await storeOutput(shortPath),
        teaserPath: publishedTeaser,
        shortDescription: description,
        pinnedComment: comment,
        hookLabel: hook.label,
        error: null,
      },
    });
    const thumbPath = path.join(renderDir(), `${job.id}-thumb.jpg`);
    const thumb = await renderThumbnail(beats[0]?.text ?? job.keyword, thumbPath);
    await prisma.renderJob.update({ where: { id: jobId }, data: { thumbnailPath: await storeOutput(thumbPath) } });
    await log(jobId, "info", thumb === "openai" ? "Thumbnail came from the image model." : "Thumbnail is a text card. Add OPENAI_API_KEY for a generated image.");
    await log(jobId, "info", "Render completed. X copy is a draft and was not posted.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Render failed.";
    await log(jobId, "error", message);
    await prisma.renderJob.update({
      where: { id: jobId },
      data: { status: "failed", stage: "failed", error: message.slice(0, 1000) },
    });
  }
}

async function sequenceClips(files: string[], beats: ScriptBeat[], directory: string): Promise<string[]> {
  const output: string[] = [];
  for (let index = 0; index < beats.length; index += 1) {
    const source = files[index % files.length];
    const beatPath = path.join(directory, `beat-${index}.mp4`);
    await runFfmpeg([
      "-stream_loop",
      "-1",
      "-i",
      source,
      "-t",
      String(beats[index].seconds),
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      beatPath,
    ]);
    output.push(beatPath);
  }
  return output;
}
