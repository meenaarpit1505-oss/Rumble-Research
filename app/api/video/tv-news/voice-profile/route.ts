import { createHash } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { cleanNarration, createElevenVoiceFromSample, estimateVoiceCost, readVoiceProfile, synthesizeNarration, voiceDir, writeVoiceProfile, type VoiceEngine } from "@/lib/tv-news/voice-provider";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const profile = await readVoiceProfile();
  return NextResponse.json({
    profile: { ...profile, samplePath: profile.samplePath ? path.basename(profile.samplePath) : null },
    estimate: estimateVoiceCost(profile.provider, 1000),
  });
}

export async function POST(request: Request) {
  const form = await request.formData();
  const action = String(form.get("action") || "save");
  if (action === "sample") {
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Upload an MP3 or WAV sample." }, { status: 400 });
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = path.extname(file.name).toLowerCase() === ".mp3" ? ".mp3" : ".wav";
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const dest = path.join(voiceDir(), `sample-${hash}${ext}`);
    await mkdir(voiceDir(), { recursive: true });
    await writeFile(dest, bytes);
    const cleaned = path.join(voiceDir(), `sample-${hash}-clean.wav`);
    const result = await cleanNarration(dest, cleaned);
    const profile = await writeVoiceProfile({ samplePath: result.path });
    return NextResponse.json({ profile, note: result.notice });
  }
  if (action === "preview") {
    const text = String(form.get("text") || "Good evening. This is a Heartland Report voice check.");
    const provider = String(form.get("provider") || "") as VoiceEngine;
    if (provider) await writeVoiceProfile({ provider });
    const dest = path.join(voiceDir(), "preview.wav");
    const spoken = await synthesizeNarration({ text, dest, fps: 30, requested: provider || undefined });
    return NextResponse.json({
      note: spoken.notice,
      engine: spoken.engine,
      file: spoken.path ? path.basename(spoken.path) : null,
      estimate: estimateVoiceCost(spoken.engine, text.length),
    });
  }
  if (action === "eleven") {
    const profile = await readVoiceProfile();
    if (!profile.samplePath) return NextResponse.json({ error: "Upload a sample first." }, { status: 400 });
    const created = await createElevenVoiceFromSample(profile.samplePath, "Heartland anchor");
    if (created.voiceId) await writeVoiceProfile({ elevenVoiceId: created.voiceId, provider: "elevenlabs" });
    return NextResponse.json({ note: created.notice, voiceId: created.voiceId });
  }
  const provider = String(form.get("provider") || "") as VoiceEngine;
  const rate = Number(form.get("rate") || "1");
  const emphasis = Number(form.get("emphasis") || "0.4");
  const profile = await writeVoiceProfile({
    ...(provider ? { provider } : {}),
    rate: Number.isFinite(rate) ? rate : 1,
    emphasis: Number.isFinite(emphasis) ? emphasis : 0.4,
  });
  return NextResponse.json({ profile, estimate: estimateVoiceCost(profile.provider, 1000) });
}
